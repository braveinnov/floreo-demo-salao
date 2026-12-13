import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodePagePhotos, directions, pages, ready, withBrowser } from './browser.js';

const [output, selected] = process.argv.slice(2);
const review = selected === 'revisao';
const responsive = selected === 'responsivo';
const responsiveWidths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
const variants = review || responsive
  ? pages.filter((variant) => responsive
    ? variant.endsWith('-completo-aberta') || variant.endsWith('-minimo-fechada')
    : variant.endsWith('-minimo-aberta') || variant.endsWith('-completo-fechada'))
  : selected === 'completo' ? pages.filter((variant) => variant.includes('-completo-')) : pages;
if (!output) throw new Error('Informe um diretório para as capturas.');
await mkdir(output, { recursive: true });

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
    const brand = document.querySelector('.salon-topbar__brand');
    const navigation = document.querySelector('.salon-topbar__nav');
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      brandOverflow: brand.scrollWidth > brand.clientWidth,
      navigationBelowBrand: navigation.getBoundingClientRect().top >= brand.getBoundingClientRect().bottom,
    };
  });
  assert(result.scrollWidth <= result.clientWidth, `${variant}: ${result.scrollWidth} > ${result.clientWidth} a ${width} px`);
  if (width >= 600 && width <= 1024) {
    assert.equal(result.brandOverflow, false, 'O nome precisa caber inteiro no cabeçalho.');
    assert(result.navigationBelowBrand, 'A navegação precisa ficar abaixo do nome na faixa intermediária.');
  }

  const broken = await page.locator('.salon-button, .salon-service__action, .salon-booking__summary a, bui-button, button').evaluateAll((buttons) =>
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
      return new Set(rects.map((rect) => Math.round(rect.top))).size > 1 ||
        rects.some((rect) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
    }).map((button) => button.textContent.trim()));
  assert.deepEqual(broken, [], `${variant} a ${width} px: botão com quebra ou recorte`);
  console.log(`PASS responsivo ${width} px ${variant} • ${state} • ${result.scrollWidth} <= ${result.clientWidth} • botões em uma linha`);
}

await withBrowser(async (browser, baseURL) => {
  const sizes = responsive
    ? [...responsiveWidths, 600, 720].sort((a, b) => a - b).map((width) => [width, width < 720 ? 844 : 960])
    : selected ? [[390, 844]] : [[390, 844], [1280, 960], [360, 800]];
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
      await page.goto(baseURL);
      const destinations = await page.locator('.demo-index a').evaluateAll((links) =>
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
        assert.equal(layout.mobile, width < 720);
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
          await page.getByRole('link', { name: 'Ver horários — Escova' }).click();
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
  });
  try {
    const page = await context.newPage();
    for (const direction of directions) {
      await page.goto(`${baseURL}${direction}-completo-aberta.html`);
      await page.locator('.salon-mobile-bar a[href="#tpl-booking"]').tap();
      await assertAboveBar(page.getByRole('heading', { name: 'Serviços', exact: true }));
      assert.equal(await page.locator('#tpl-calendar').isHidden(), true);
      if (review) await capture(page, `${direction}-completo-aberta-antes-390.png`);

      const action = page.getByRole('link', { name: 'Ver horários — Escova' });
      const target = await action.getAttribute('href');
      await action.tap();
      await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).hash, target);
      assert.equal(await page.locator(target).textContent(), 'Escova');
      await assertAboveBar(page.getByRole('heading', { name: 'Agende seu horário', exact: true }));
      await capture(page, `${direction}-viewport-agenda-390.png`);

      await page.goto(`${baseURL}${direction}-minimo-aberta.html`);
      await ready(page, `${direction}-minimo-aberta`);
      assert.equal(await page.getByRole('link', { name: 'Ver horários' }).count(), 0);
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
