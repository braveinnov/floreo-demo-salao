import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { webkit } from 'playwright';
import { decodePagePhotos, directions, pages, ready, withBrowser } from './browser.js';

const [output, selected] = process.argv.slice(2);
const review = selected === 'revisao';
const responsive = selected === 'responsivo';
const refinement = selected === 'refinamento';
const terracotaCaptures = new Map([[375, 830], [768, 900], [1024, 920], [1440, 940]]);
const responsiveWidths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
const variants = review || responsive
  ? pages.filter((variant) => responsive
    ? variant.endsWith('-completo-aberta') || variant.endsWith('-minimo-fechada')
    : variant.endsWith('-minimo-aberta') || variant.endsWith('-completo-fechada'))
  : selected === 'completo' ? pages.filter((variant) => variant.includes('-completo-')) : pages;
if (!output) throw new Error('Informe um diretório para as capturas.');
await mkdir(output, { recursive: true });

const terracota = (variant) => variant.startsWith('terracota');
const agendaWindow = (variant) => variant.startsWith('terracota-completo');
const hasMobileBar = (variant, width) => width < (terracota(variant) ? 768 : 600);
const escovaLink = (page, variant) => page.getByRole('link', {
  name: terracota(variant) ? 'Ver horários de Escova' : 'Ver horários — Escova',
});

async function assertAboveBar(locator) {
  const clear = await locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    const barTop = document.querySelector('.salon-mobile-bar').getBoundingClientRect().top;
    return top >= 0 && bottom <= barTop;
  });
  assert(clear, 'O controle precisa estar inteiramente acima da barra fixa.');
}

async function capture(page, file, fullPage = false) {
  await page.screenshot({ path: resolve(output, file), fullPage, animations: 'disabled' });
  console.log(`CAPTURA ${file}`);
}

async function captureOverview(context, page, variant, width, mobile) {
  if (!mobile) {
    await decodePagePhotos(page);
    await capture(page, `${variant}-${width}.png`, true);
    return;
  }

  // Open at the final size so Chromium paints the fixed navigation in the initial layout.
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const heroMinHeight = await page.locator('.salon-hero').evaluate((hero) => getComputedStyle(hero).minHeight);
  const overview = await context.newPage();
  try {
    await overview.setViewportSize({ width, height });
    await overview.goto(page.url());
    // Preserve the first fold as laid out in the original phone viewport.
    await overview.locator('.salon-hero').evaluate((hero, minHeight) => {
      hero.style.minHeight = minHeight;
    }, heroMinHeight);
    await ready(overview, variant);
    await decodePagePhotos(overview);
    const bounds = await overview.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      barBottom: document.querySelector('.salon-mobile-bar').getBoundingClientRect().bottom,
    }));
    assert.equal(bounds.height, height);
    assert.equal(bounds.barBottom, height);
    await capture(overview, `${variant}-${width}.png`);
  } finally {
    await overview.close();
  }
}

async function verifyResponsive(page, width, variant, state) {
  const result = await page.evaluate(() => {
    const root = document.documentElement;
    const brand = document.querySelector('.salon-topbar__brand span');
    const navigation = document.querySelector('.salon-topbar__nav');
    const menu = document.querySelector('.salon-topbar__menu');
    const header = document.querySelector('.salon-topbar__inner');
    const cta = document.querySelector('.salon-topbar__cta');
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      brandOverflow: brand.scrollWidth > brand.clientWidth,
      desktopNav: navigation.getClientRects().length > 0,
      compactNav: menu.getClientRects().length > 0,
      headerHeight: header.getBoundingClientRect().height,
      ctaVisible: cta.getClientRects().length > 0,
      cover: !!document.querySelector('.salon-hero__cover'),
    };
  });
  assert(result.scrollWidth <= result.clientWidth, `${variant}: ${result.scrollWidth} > ${result.clientWidth} a ${width} px`);
  const enlarged = state === 'texto a 200%';
  const wideHeader = width >= 1024 && (!enlarged || width >= 1824);
  assert.equal(result.desktopNav, wideHeader);
  assert.equal(result.compactNav, !wideHeader);
  const overlaid = terracota(variant) && result.cover;
  assert.equal(result.ctaVisible, terracota(variant) ? !overlaid && width >= 768 : width >= 600);
  assert(result.headerHeight >= (overlaid ? 54 : wideHeader ? 68 : width >= 600 ? 64 : 56));
  if (!enlarged) assert.equal(result.brandOverflow, false, 'O nome precisa caber inteiro no cabeçalho.');

  const broken = await page.locator('.salon-button, .salon-service__action, .salon-booking__summary a, summary, bui-button, button').evaluateAll((buttons, enlarged) =>
    buttons.filter((button) => {
      if (!button.getClientRects().length || getComputedStyle(button).visibility === 'hidden') return false;
      const bounds = button.getBoundingClientRect();
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      const rects = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent.trim();
        if (!text || node.parentElement?.closest('[aria-hidden="true"]')) continue;
        const range = document.createRange();
        const start = node.textContent.indexOf(text);
        range.setStart(node, start);
        range.setEnd(node, start + text.length);
        rects.push(...range.getClientRects());
      }
      const allowLinkReflow = enlarged && button.matches('.salon-service__action[href="#demo"]');
      return (!allowLinkReflow && new Set(rects.map((rect) => Math.round(rect.top))).size > 1) ||
        rects.some((rect) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
    }).map((button) => button.textContent.trim()), enlarged);
  assert.deepEqual(broken, [], `${variant} a ${width} px: botão com quebra ou recorte`);
  console.log(`PASS responsivo ${width} px ${variant} • ${state} • ${result.scrollWidth} <= ${result.clientWidth} • botões em uma linha`);
}

await withBrowser(async (browser, baseURL) => {
  if (selected === 'terracota') return captureTerracota(browser, baseURL);
  if (refinement) return captureRefinement(browser, baseURL);
  const sizes = responsive
    ? [...responsiveWidths, 600, 720].sort((a, b) => a - b).map((width) => [width, width < 600 ? 844 : 960])
    : selected ? [[390, 844]] : [[390, 844], [1280, 960], [360, 800]];
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      await page.goto(baseURL);
      const destinations = await page.locator('.home-actions a').evaluateAll((links) =>
        links.map((link) => new URL(link.href).pathname.split('/').at(-1)));
      assert.deepEqual(destinations.sort(), pages.map((variant) => `${variant}.html`).sort());
      for (const variant of variants) {
        await page.goto(`${baseURL}${variant}.html`);
        await ready(page, variant);
        assert.equal(await page.locator('#demo').count(), 1);
        assert.equal(await page.locator('body > footer').count(), 1);
        const layout = await page.evaluate(() => {
          const bar = document.querySelector('.salon-mobile-bar');
          const actions = [...bar.querySelectorAll('a')].map((node) => {
            const { left, right, top } = node.getBoundingClientRect();
            return { label: node.textContent, left, right, top, fit: node.scrollWidth <= node.clientWidth };
          });
          return { pageWidth: document.documentElement.scrollWidth, mobile: getComputedStyle(bar).display !== 'none', actions };
        });
        assert.equal(layout.pageWidth, width, `${variant} has horizontal overflow at ${width}px`);
        assert.equal(layout.mobile, hasMobileBar(variant, width));
        if (layout.mobile) {
          const [first, second] = layout.actions;
          assert.equal(first.label, variant.endsWith('-aberta') ? 'Agendar horário' : 'Pedir horário');
          assert.equal(second.label, 'WhatsApp');
          assert(first.fit && second.fit && first.right < second.left && second.right <= width && first.top === second.top);
        }
        if (responsive) await verifyResponsive(page, width, variant, 'página inicial');
        if (responsive ? responsiveWidths.includes(width) : width !== 360) {
          await captureOverview(context, page, variant, width, layout.mobile);
        } else if (!responsive) {
          console.log(`PASS 360 px: ${variant}, os dois botões cabem na barra fixa`);
        }
        if (responsive && variant.endsWith('-aberta')) {
          await escovaLink(page, variant).click();
          await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
          await verifyResponsive(page, width, variant, 'agenda revelada');
        }
      }
    } finally {
      await context.close();
    }
  }

  if (responsive || selected === 'completo') return;
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    for (const direction of directions) {
      await page.goto(`${baseURL}${direction}-completo-aberta.html`);
      await page.locator('.salon-mobile-bar a[href="#tpl-booking"]').tap();
      await assertAboveBar(page.getByRole('heading', { name: 'Serviços', exact: true }));
      assert.equal(await page.locator('#tpl-calendar').isHidden(), true);
      if (review) await capture(page, `${direction}-completo-aberta-antes-390.png`);

      const action = escovaLink(page, direction);
      const target = await action.getAttribute('href');
      await action.tap();
      await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).hash, target);
      assert.equal(await page.locator(target).textContent(), 'Escova');
      const heading = page.getByRole('heading', { name: 'Agende seu horário', exact: true });
      if (!terracota(direction)) await assertAboveBar(heading);
      await capture(page, `${direction}-viewport-agenda-390.png`);

      await page.goto(`${baseURL}${direction}-minimo-aberta.html`);
      await ready(page, `${direction}-minimo-aberta`);
      assert.equal(await page.getByRole('link', { name: 'Ver horários' }).count(), terracota(direction) ? 1 : 0);
      assert.equal(await page.getByRole('link', { name: 'Trocar serviço' }).count(), 0);
      const choice = page.locator('.salon-booking__choice');
      await choice.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await assertAboveBar(choice);
      await capture(page, `${direction}-viewport-agenda-unica-390.png`);

      await page.goto(`${baseURL}${direction}-minimo-fechada.html`);
      const barAction = page.locator('.salon-mobile-bar a[href="#tpl-request"]');
      await barAction.tap();
      await assertAboveBar(page.getByRole('heading', { name: 'Peça seu horário', exact: true }));
      assert.equal(await barAction.evaluate((action) => getComputedStyle(action).webkitTapHighlightColor), 'rgba(0, 0, 0, 0)');
      await page.locator('input[name="day"]').focus();
      await page.keyboard.press('Tab');
      const period = page.locator('input[name="period"]');
      assert.equal(await period.evaluate((field) => document.activeElement === field), true);
      await assertAboveBar(period);
      await capture(page, `${direction}-viewport-campo-foco-390.png`);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      const submit = page.getByRole('button', { name: 'Enviar pedido' });
      assert.equal(await submit.evaluate((button) => document.activeElement === button), true);
      await assertAboveBar(submit);
      if (review) {
        await assertAboveBar(page.locator('#demo-form-service-help'));
        await capture(page, `${direction}-fechada-formulario-390.png`);
      }
      console.log(`PASS viewport 390 × 844: ${direction}, âncoras, agenda única, foco e envio acima da barra fixa`);
    }
  } finally {
    await context.close();
  }
});

if (selected === 'terracota') {
  await withBrowser((browser, baseURL) => captureGlassModes(browser, baseURL, 'chromium'));
  await withBrowser((browser, baseURL) => captureGlassModes(browser, baseURL, 'webkit'), webkit);
}

async function verifyLayout(page, variant, width) {
  const layout = await page.evaluate(() => {
    const metrics = (selector) => {
      const element = document.querySelector(selector);
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, height: box.height, columns: style.gridTemplateColumns.split(' ').length };
    };
    return {
      shell: metrics('.salon-main'),
      header: metrics('.salon-topbar__inner'),
      hero: metrics('.salon-hero'),
      identity: metrics('.salon-hero__content'),
      services: metrics('.salon-services'),
      location: metrics('.salon-location'),
      cover: document.querySelector('.salon-hero__cover') ? metrics('.salon-hero__media') : null,
      mobileBar: !!document.querySelector('.salon-mobile-bar').getClientRects().length,
      h2Size: parseFloat(getComputedStyle(document.querySelector('main h2')).fontSize),
    };
  });
  assert.equal(layout.mobileBar, hasMobileBar(variant, width));
  assert(Math.abs(layout.header.left - layout.shell.left) < .1);
  assert(layout.shell.right - layout.shell.left <= 1200);
  assert(Math.abs(layout.identity.left - layout.shell.left) < .1);
  const multiple = !variant.includes('-minimo-');
  const columns = terracota(variant) ? (width >= 768 ? 2 : 1) : (width < 600 ? 1 : width < 1024 ? 2 : 3);
  assert.equal(layout.services.columns, multiple ? columns : 1);
  assert.equal(layout.location.columns, width < (terracota(variant) ? 768 : 600) ? 1 : 2);
  if (width === 1024) assert(Math.abs(layout.h2Size - 33.92) < .03);
  if (layout.cover && variant.startsWith('terracota')) {
    assert.equal(layout.hero.left, 0);
    assert(layout.hero.height >= page.viewportSize().height - 1);
  } else if (layout.cover) {
    assert(layout.cover.right <= layout.shell.right + .5);
    if (width < 768) assert(Math.abs(layout.cover.left - layout.identity.left) < .1);
    else assert(layout.cover.left > layout.identity.left);
  }
}

async function captureBooking(page, variant, width) {
  const action = escovaLink(page, variant);
  const calendar = page.locator('#tpl-calendar');
  const single = variant.includes('-minimo-');
  if (single) {
    await calendar.waitFor();
    assert.equal(await page.getByRole('link', { name: /Ver horários|Trocar serviço/ }).count(), terracota(variant) ? 1 : 0);
    assert.equal(await page.locator('.salon-booking__choice').textContent(), 'Corte masculino');
  } else {
    assert(await calendar.isHidden());
    await action.click();
    const chosen = agendaWindow(variant) ? '#tpl-agenda-title' : '.salon-booking__choice:target';
    assert.equal(await page.locator(chosen).textContent(), 'Escova');
  }
  await calendar.locator('bui-radio').first().waitFor({ timeout: 15_000 });
  if (!agendaWindow(variant)) {
    await page.locator('.salon-booking__summary').evaluate((summary) => summary.scrollIntoView({ block: 'start' }));
  }
  await verifyResponsive(page, width, variant, single ? 'agenda direta' : 'agenda revelada');
  await capture(page, `${variant}-agenda-${width}.png`);
}

async function captureForm(page, variant, width) {
  assert.equal(await page.locator('.salon-services a').count(), 0);
  const entry = page.locator('#tpl-booking > a[href="#tpl-request"]');
  assert.equal(await entry.count(), 1);
  await entry.click();
  assert.equal(new URL(page.url()).hash, '#tpl-request');
  const form = page.locator('#demo-form');
  const help = page.locator('#demo-form-service-help');
  assert.equal(await help.textContent(), 'Escreva o serviço. Por exemplo: corte e escova.');
  const submit = page.getByRole('button', { name: 'Enviar pedido' });
  await form.locator('input[type="checkbox"]').focus();
  await page.keyboard.press('Tab');
  assert(await submit.evaluate((button) => document.activeElement === button));
  if (hasMobileBar(variant, width) && !agendaWindow(variant)) await assertAboveBar(submit);
  await verifyResponsive(page, width, variant, 'formulário, envio focado');
  const heading = page.getByRole('heading', { name: 'Peça seu horário' });
  await heading.evaluate((element) => element.scrollIntoView({ block: 'start' }));
  if (hasMobileBar(variant, width) && !agendaWindow(variant)) await assertAboveBar(submit);
  await capture(page, `${variant}-formulario-${width}.png`);
}

async function verifyKeyboard(page, baseURL, direction) {
  await page.goto(`${baseURL}${direction}-completo-aberta.html`);
  await ready(page, `${direction}-completo-aberta`);
  const summary = page.locator('.salon-topbar__menu summary');
  const menu = page.locator('.salon-topbar__menu');
  const menuLink = menu.getByRole('link', { name: 'Serviços', exact: true });
  await page.keyboard.press('Tab');
  assert(await page.locator('.salon-topbar__brand').evaluate((link) => document.activeElement === link));
  await page.keyboard.press('Tab');
  assert(await summary.evaluate((element) => document.activeElement === element));
  await page.keyboard.press('Space');
  assert.equal(await menu.getAttribute('open'), '');
  await page.keyboard.press('Enter');
  assert.equal(await menu.getAttribute('open'), null);
  await page.keyboard.press('Space');
  const openPanel = await menu.locator('nav').evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right, width: box.width };
  });
  assert(openPanel.left >= 0 && openPanel.right <= 375 && openPanel.width === 288);
  await capture(page, `${direction}-menu-teclado-375.png`);
  await page.keyboard.press('Tab');
  assert(await menuLink.evaluate((link) => document.activeElement === link));
  await page.keyboard.press('Enter');
  assert.equal(new URL(page.url()).hash, '#tpl-booking');
  assert.equal(await page.locator(':target').evaluate((section) => document.activeElement === section), true);
  const servicesTitle = page.getByRole('heading', { name: 'Serviços', exact: true });
  await assertAboveBar(servicesTitle);
  assert.equal(await servicesTitle.evaluate((title) => getComputedStyle(title).outlineWidth), '2px');
  assert(await page.locator('#tpl-calendar').isHidden());

  await page.keyboard.press('Tab');
  const keyboardAction = page.locator('.salon-service__action:focus-visible');
  assert.equal(await keyboardAction.count(), 1);
  const focus = await keyboardAction.evaluate((action) => {
    const ring = getComputedStyle(action, '::after');
    return [ring.outlineStyle, ring.outlineWidth, ring.outlineOffset];
  });
  assert.deepEqual(focus, ['solid', '2px', '3px']);
  await page.keyboard.press('Enter');
  if (terracota(direction)) await page.locator('#tpl-agenda-title:focus').waitFor();
  else assert.equal(await page.locator('.salon-booking__choice:target').count(), 1);
  await page.locator('#tpl-calendar').waitFor({ state: 'visible' });

  await page.goto(`${baseURL}${direction}-completo-aberta.html`);
  const card = page.locator('.salon-service').filter({ has: page.getByRole('heading', { name: 'Escova', exact: true }) });
  await card.click();
  const chosen = terracota(direction) ? '#tpl-agenda-title' : '.salon-booking__choice:target';
  assert.equal(await page.locator(chosen).textContent(), 'Escova');
  console.log(`PASS teclado e ponteiro ${direction} • Space/Enter abre e fecha Menu • âncora foca Serviços • cartão com anel e acionável pelo centro`);
}

async function verifyMotion(page, baseURL, direction) {
  const style = async (locator) => locator.evaluate((element) => {
    const { animationDuration, animationName, opacity, transform } = getComputedStyle(element);
    return { animationDuration, animationName, opacity, transform };
  });
  for (const mode of ['no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion: mode });
    await page.goto(`${baseURL}${direction}-completo-aberta.html`);
    await page.locator('summary').click();
    const menu = await style(page.locator('.salon-topbar__menu nav'));
    await page.locator('summary').click();
    await escovaLink(page, direction).click();
    const calendarPanel = page.locator('.salon-booking');
    await calendarPanel.waitFor({ state: 'visible' });
    const calendar = await style(calendarPanel);
    const scrollBehavior = await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);

    await page.goto(`${baseURL}${direction}-completo-fechada.html`);
    await page.locator('.salon-mobile-bar a[href="#tpl-request"]').click();
    const request = page.locator('#tpl-request');
    await request.waitFor({ state: 'visible' });
    if (terracota(direction)) assert.equal((await style(request)).animationDuration, mode === 'reduce' ? '0s' : '0.24s');
    const form = await style(page.locator('.demo-form'));
    if (mode === 'reduce') {
      for (const result of [menu, calendar, form]) {
        assert.deepEqual(result, { animationDuration: '0s', animationName: 'none', opacity: '1', transform: 'none' });
      }
      assert.equal(scrollBehavior, 'auto');
    } else {
      assert.equal(menu.animationDuration, '0.15s');
      assert.equal(calendar.animationDuration, terracota(direction) ? '0.24s' : '0.22s');
      assert.equal(form.animationDuration, terracota(direction) ? '0s' : '0.22s');
      assert.equal(scrollBehavior, 'smooth');
    }
    console.log(`PASS movimento ${direction} • ${mode} • menu ${menu.animationDuration} • agenda ${calendar.animationDuration} • formulário ${form.animationDuration} • rolagem ${scrollBehavior}`);
  }
}

async function captureTerracota(browser, baseURL) {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const captures = terracotaCaptures;
  try {
    for (const width of [320, 375, 599, 600, 767, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: captures.get(width) ?? 940 });
      for (const variant of pages.filter(terracota)) {
        await page.goto(`${baseURL}${variant}.html`);
        await ready(page, variant);
        await verifyResponsive(page, width, variant, 'primeira dobra e serviços');
        await verifyLayout(page, variant, width);
        const cover = variant.includes('-completo-');
        const label = variant.endsWith('-aberta') ? 'Agendar horário' : 'Pedir horário';
        const firstFold = page.locator('.salon-topbar, .salon-hero, .salon-mobile-bar');
        assert.equal(await firstFold.getByRole('link', { name: label, exact: true }).count(), 1);
        const locations = await firstFold.getByRole('link', { name: label, exact: true }).evaluate((link) =>
          [Boolean(link.closest('.salon-mobile-bar')), Boolean(link.closest('.salon-hero'))]);
        assert.deepEqual(locations, [hasMobileBar(variant, width), cover && width >= 768]);
        if (cover) await verifyHeroContrast(page, variant, width);
        else {
          const filters = await firstFold.locator('.salon-topbar__inner').evaluate((header) =>
            [header, document.querySelector('.salon-mobile-bar')].map((element) => getComputedStyle(element).backdropFilter));
          assert.deepEqual(filters, ['none', 'none']);
        }
        const cards = await page.locator('.salon-service, .salon-request .demo-form, .salon-location').evaluateAll(
          (elements) => elements.map((element) => {
            const style = getComputedStyle(element);
            return [style.borderTopColor, style.borderTopWidth, style.boxShadow];
          }),
        );
        assert(cards.length > 0);
        const expectedCard = cover
          ? ['rgba(255, 250, 242, 0.7)', '1px', 'rgba(255, 255, 255, 0.5) 0px 1px 0px 0px inset']
          : ['rgb(216, 199, 184)', '1px', 'rgb(255, 255, 255) 0px 1px 0px 0px inset'];
        for (const style of cards) assert.deepEqual(style, expectedCard);
        assert.equal(await page.locator('.salon-service__details').evaluateAll(details =>
          details.every(item => item.scrollWidth <= item.clientWidth + 1)), true);
        if (captures.has(width)) await capture(page, `${variant}-capa-${width}.png`);
        await page.getByRole('link', { name: 'Ver serviços', exact: true }).click();
        assert.equal(new URL(page.url()).hash, '#tpl-booking');
        if (captures.has(width) && variant === 'terracota-completo-aberta') {
          await capture(page, `${variant}-servicos-${width}.png`);
        }
        const visit = page.locator('#tpl-onde');
        assert.equal(await visit.locator('dl').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
        if (variant.endsWith('-fechada')) {
          const form = page.locator('#demo-form');
          if (agendaWindow(variant)) await page.locator('.salon-service-request').click();
          await form.waitFor({ state: 'visible' });
          const layout = await form.evaluate((element) => {
            const day = element.querySelector('[name="day"]').getBoundingClientRect();
            const period = element.querySelector('[name="period"]').getBoundingClientRect();
            const submit = element.querySelector('button').getBoundingClientRect();
            const inner = element.querySelector('.demo-form__fields').getBoundingClientRect();
            return { paired: day.right <= period.left && Math.abs(day.top - period.top) < 1,
              full: Math.abs(submit.width - inner.width) < 1 };
          });
          assert.equal(layout.paired, width >= 360);
          assert.equal(layout.full, width < 768);
          if (width === 375) {
            await form.locator('input[name="name"]').focus();
            assert.equal(await page.locator('.salon-mobile-bar').isHidden(), true);
            await form.locator('input[name="name"]').blur();
            assert.equal(await page.locator('.salon-mobile-bar').isVisible(), true);
            console.log(`PASS barra fixa recua durante edição do pedido: ${variant}`);
          }
        }
        if (captures.has(width)) {
          const viewport = page.viewportSize();
          const extra = variant.endsWith('-fechada') ? page.locator('#tpl-request') : visit;
          const height = (await extra.boundingBox()).height;
          await page.setViewportSize({ width, height: Math.max(viewport.height, Math.ceil(height + 100)) });
          await extra.screenshot({ path: resolve(output, `${variant}-${variant.endsWith('-fechada') ? 'pedido' : 'visita'}-${width}.png`),
            animations: 'disabled' });
          await page.setViewportSize(viewport);
        }
        if (width === 375 && variant === 'terracota-completo-aberta') {
          const interval = visit.locator('dd').first();
          await interval.evaluate(element => element.textContent = '9h às 12h e 14h às 18h');
          const bounds = await interval.evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const [line] = range.getClientRects();
            return { lines: range.getClientRects().length, fits: line.right <= element.closest('dl').getBoundingClientRect().right + 1 };
          });
          assert.deepEqual(bounds, { lines: 1, fits: true });
          await visit.screenshot({ path: resolve(output, 'terracota-visita-intervalo-teste-375.png'), animations: 'disabled' });
          console.log('PASS intervalo de teste a 375 px: 9h às 12h e 14h às 18h cabe em uma linha');
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function captureRefinement(browser, baseURL) {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  try {
    for (const width of [...new Set([...responsiveWidths, 599, 600, 1023])].sort((a, b) => a - b)) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 960 });
      for (const variant of pages) {
        await page.goto(`${baseURL}${variant}.html`);
        await ready(page, variant);
        assert.equal(await page.locator('#demo').count(), 1);
        assert.equal(await page.locator('body > footer').count(), 1);
        await verifyResponsive(page, width, variant, 'página inicial');
        await verifyLayout(page, variant, width);
        if (variant.startsWith('terracota-completo')) await verifyHeroContrast(page, variant, width);
        const firstMatrix = variant.endsWith('-completo-aberta') || variant.endsWith('-minimo-fechada');
        if ([375, 768, 1024, 1440].includes(width) || (firstMatrix && responsiveWidths.includes(width))) {
          await captureOverview(context, page, variant, width, hasMobileBar(variant, width));
        }
        if ([320, 599, 600, 1023, 1024, 1920].includes(width)) {
          await capture(page, `${variant}-viewport-${width}.png`);
        }
        if ([375, 768].includes(width)) {
          if (variant.endsWith('-aberta')) await captureBooking(page, variant, width);
          else await captureForm(page, variant, width);
        }
        if ([375, 1024, 1440].includes(width)) {
          // Resize the base text without changing the device viewport.
          await page.goto(`${baseURL}${variant}.html`);
          await ready(page, variant);
          await page.evaluate(() => {
            document.documentElement.style.fontSize = '200%';
          });
          assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '32px');
          await verifyResponsive(page, width, variant, 'texto a 200%');
        }
      }
    }
    for (const direction of directions) {
      await page.setViewportSize({ width: 375, height: 844 });
      await verifyKeyboard(page, baseURL, direction);
      await verifyMotion(page, baseURL, direction);
    }
  } finally {
    await context.close();
  }
}

async function captureGlassModes(browser, baseURL, engine) {
  for (const mode of engine === 'chromium' ? ['solid'] : ['glass', 'solid']) {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    try {
      if (mode === 'solid' && engine === 'chromium') {
        const session = await page.context().newCDPSession(page);
        await session.send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' },
            { name: 'prefers-reduced-transparency', value: 'reduce' }],
        });
      } else if (mode === 'solid') {
        // Playwright lacks a WebKit override for this preference. Force the actual rule to match.
        await page.route('**/layout-terracota.css', async (route) => {
          const response = await route.fetch();
          const css = await response.text();
          const preference = '@media (prefers-reduced-transparency: reduce)';
          assert(css.includes(preference));
          await route.fulfill({ response, body: css.replace(preference, '@media all') });
        });
      }

      for (const [width, height] of terracotaCaptures) {
        await page.setViewportSize({ width, height });
        for (const variant of pages.filter((variant) => variant.startsWith('terracota-completo'))) {
          await page.goto(`${baseURL}${variant}.html`);
          await ready(page, variant);
          if (mode === 'solid' && engine === 'chromium') {
            assert(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches));
          }
          await verifyHeroContrast(page, variant, width, engine, mode);
          if (variant.endsWith('-aberta')) await capture(page, `${engine}-terracota-${mode}-${width}.png`);
        }
      }
    } finally {
      await page.close();
    }
  }
}

async function verifyHeroContrast(page, variant, width, engine = 'chromium', mode = 'glass') {
  const hero = page.locator('.salon-hero');
  await hero.locator('img.salon-hero__cover').evaluate(photo => photo.decode());
  const { bounds, surfaces, ink, button } = await hero.evaluate((element) => {
    const content = element.querySelector('.salon-hero__content');
    const label = content.querySelector('h1');
    const action = content.querySelector('.salon-button--hero');
    const services = content.querySelector('.salon-hero__services');
    const panel = getComputedStyle(content, '::before');
    const style = getComputedStyle(content);
    const topbar = getComputedStyle(document.querySelector('.salon-topbar__inner'), '::before');
    const bar = document.querySelector('.salon-mobile-bar');
    const barStyle = bar.getClientRects().length ? getComputedStyle(bar) : null;
    const { left } = content.getBoundingClientRect();
    const padding = parseFloat(getComputedStyle(label).marginTop);
    const top = label.getBoundingClientRect().top - padding;
    const bottom = services.getBoundingClientRect().top - parseFloat(getComputedStyle(services).marginTop);
    const panelWidth = parseFloat(style.gridTemplateColumns);
    const properties = (surface) => [surface.backgroundColor, surface.backdropFilter || surface.webkitBackdropFilter];
    return {
      bounds: { left, top, right: left + panelWidth, bottom },
      surfaces: [panel, topbar, ...(barStyle ? [barStyle] : [])].map(properties),
      ink: [getComputedStyle(label).color, getComputedStyle(content.querySelector('.salon-city')).color],
      button: action.getClientRects().length ? [getComputedStyle(action).color, getComputedStyle(action).backgroundColor] : null,
    };
  });
  const solid = ['rgb(255, 250, 242)', 'none'];
  const [panel, ...navigation] = surfaces;
  assert.deepEqual(panel, mode === 'solid' ? solid : ['rgba(255, 250, 242, 0.58)', 'blur(18px)']);
  const expectedNavigation = mode === 'solid' ? solid : ['rgba(255, 250, 242, 0.68)', 'blur(18px)'];
  for (const surface of navigation) assert.deepEqual(surface, expectedNavigation);
  assert.deepEqual(ink, ['rgb(50, 35, 30)', 'rgb(50, 35, 30)']);

  const labels = hero.locator('h1, .salon-city, .salon-button--hero');
  const previous = await labels.evaluateAll((elements) => elements.map((element) => {
    const style = element.getAttribute('style');
    element.style.visibility = 'hidden';
    return style;
  }));
  let screenshot;
  try {
    screenshot = await page.screenshot({ animations: 'disabled', scale: 'css' });
  } finally {
    await labels.evaluateAll((elements, values) => elements.forEach((element, index) => {
      if (values[index] === null) element.removeAttribute('style');
      else element.setAttribute('style', values[index]);
    }), previous);
  }
  const { minimum, point, action } = await page.evaluate(async ({ png, bounds, ink, button }) => {
    const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const luminance = (rgb) => rgb.reduce((total, value, index) => {
      const srgb = value / 255;
      const linear = srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
      return total + linear * [.2126, .7152, .0722][index];
    }, 0);
    const colorLuminance = (color) => luminance(color.match(/\d+/g).map(Number));
    const ratio = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    const foreground = colorLuminance(ink[0]);
    // Match the design sweep by excluding the rounded border and its highlight.
    const x = Math.ceil(bounds.left + 10);
    const y = Math.ceil(bounds.top + 10);
    const w = Math.floor(bounds.right - 10) - x;
    const h = Math.floor(bounds.bottom - 10) - y;
    if (w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > image.width || y + h > image.height) {
      throw new Error(`Painel fora da captura: ${JSON.stringify({ x, y, w, h })}`);
    }
    const { data } = context.getImageData(x, y, w, h);
    let minimum = Infinity;
    let point;
    for (let index = 0; index < data.length; index += 4) {
      const background = luminance([data[index], data[index + 1], data[index + 2]]);
      const contrast = ratio(foreground, background);
      if (contrast < minimum) {
        minimum = contrast;
        point = [x + (index / 4) % w, y + Math.floor(index / 4 / w)];
      }
    }
    return { minimum, point, action: button ? ratio(...button.map(colorLuminance)) : null };
  }, { png: screenshot.toString('base64'), bounds, ink, button });
  assert(Number.isFinite(minimum) && minimum >= 4.5,
    `${engine} ${mode} ${variant} ${width} px: painel com contraste ${minimum.toFixed(2)}:1`);
  if (action !== null) assert(action >= 4.5, `Botão com contraste ${action.toFixed(2)}:1`);
  console.log(`PASS contraste ${engine} ${mode} ${variant} ${width} px • painel ${minimum.toFixed(2)}:1 em (${point.join(', ')})${action === null ? '' : ` • ação ${action.toFixed(2)}:1`}`);
}
