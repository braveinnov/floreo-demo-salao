import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { withBrowser } from './browser.js';

const engines = { chromium, firefox, webkit };
const sizes = [[375, 812], [1440, 900], [1920, 1080]];
const variants = ['terracota-completo-aberta.html', 'terracota-catalogo.html'];
const title = '#tpl-agenda-title';
const close = '#tpl-agenda button[popovertargetaction="hide"]';
const firstService = 'a[href="#tpl-service-1"]';
const serviceLink = (id) => `a[href="#tpl-service-${id}"]`;

async function instrument(page, disableFeatures) {
  await page.addInitScript((disable) => {
    const trace = { transitions: [], clicks: [], cardAnimations: [], bookingFades: [], css: [] };
    window.motionTrace = trace;
    document.addEventListener('animationstart', (event) => {
      if (/^(agenda-|terracota-)/.test(event.animationName)) trace.css.push(event.animationName);
    }, true);
    document.addEventListener('click', (event) => {
      const target = event.target.closest('#tpl-agenda-title, #tpl-agenda button[popovertargetaction="hide"]');
      if (!target) return;
      const transition = trace.transitions.at(-1);
      trace.clicks.push({
        target: target.localName, trusted: event.isTrusted,
        during: Boolean(transition?.ready && !transition.finished),
        elapsed: transition?.ready ? performance.now() - transition.startedAt : null,
      });
    }, true);
    if (disable) {
      Object.defineProperty(Document.prototype, 'startViewTransition', { value: undefined });
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (...args) => /^animation-(timeline|range)\b/.test(args[0]) ? false : supports(...args);
    }
    const start = Document.prototype.startViewTransition;
    if (start) {
      Document.prototype.startViewTransition = function (update) {
        const state = {
          ready: false, finished: false,
          alreadyOpen: document.querySelector('#tpl-agenda').matches(':popover-open'),
          sourceBackground: getComputedStyle(document.querySelector('.agenda-morph__source')).backgroundColor,
        };
        trace.transitions.push(state);
        const transition = start.call(this, update);
        transition.ready.then(() => {
          state.ready = true;
          state.startedAt = performance.now();
          state.durations = document.getAnimations().filter(({ effect }) => {
            const pseudo = effect?.pseudoElement ?? effect?.target?.pseudoType;
            return pseudo?.startsWith('::view-transition-') && pseudo.includes('agenda-cartao');
          }).map(({ effect }) => effect.getComputedTiming().endTime);
        }, () => { state.skipped = true; });
        transition.finished.then(() => { state.finished = true; }, () => { state.finished = true; });
        return transition;
      };
    }
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (this.matches('.salon-service')) trace.cardAnimations.push(options.duration);
      if (this.matches('.agenda-window__booking-surface')) {
        const intro = this.closest('.agenda-window').querySelector('.salon-booking__intro');
        trace.bookingFades.push({
          withinWidget: this.offsetParent?.matches('[data-brave-booking]'),
          clearOfIntro: this.getBoundingClientRect().top >= intro.getBoundingClientRect().bottom,
          introOpacity: getComputedStyle(intro).opacity,
        });
      }
      return animate.call(this, frames, options);
    };
  }, disableFeatures);
}

async function checkInitialViewport(page) {
  const initial = await page.evaluate(() => ({
    top: scrollY,
    dimmed: [...document.querySelectorAll('body *')].flatMap((element) => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.left >= innerWidth || rect.right <= 0 ||
          rect.bottom <= 0 || rect.top >= innerHeight) return [];
      const style = getComputedStyle(element);
      return style.visibility === 'visible' && Number(style.opacity) < 1
        ? [[element.localName, element.getAttribute('class'), style.opacity]] : [];
    }),
  }));
  assert.equal(initial.top, 0, 'A prova do viewport deve ocorrer antes de rolar');
  assert.deepEqual(initial.dimmed, [], 'Todo elemento visível começa com opacidade 1');
}

async function openAgenda(page) {
  await page.locator('#tpl-agenda[data-enhanced]').waitFor({ state: 'attached' });
  await page.locator(firstService).click();
  await page.locator('#tpl-agenda:popover-open ' + title).waitFor();
  assert.equal(new URL(page.url()).hash, '#tpl-service-1');
  assert(await page.locator(title).evaluate((heading) => heading === document.activeElement));
}

async function assertReturnedFocus(page, id = 1) {
  await page.waitForFunction((hash) => !location.hash && document.activeElement?.hash === hash, '#tpl-service-' + id);
}

async function clickHeaderDuringMorph(page, selector, id = 1) {
  const { before, durations, x, y, target, sampledAt, alreadyOpen, sourceBackground } = await page.evaluate(async (selector) => {
    const { transitions, clicks } = window.motionTrace;
    const transition = transitions.at(-1);
    const deadline = performance.now() + 1000;
    while (!transition?.ready) {
      if (performance.now() > deadline) throw new Error('O morph não ficou pronto para o clique');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // Leave time for the browser to deliver the real pointer events near 200 ms.
    const remaining = 185 - (performance.now() - transition.startedAt);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    const control = document.querySelector(selector);
    const rect = control.getBoundingClientRect();
    return {
      before: clicks.length, durations: transition.durations, target: control.localName,
      x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
      sampledAt: performance.now() - transition.startedAt,
      alreadyOpen: transition.alreadyOpen, sourceBackground: transition.sourceBackground,
    };
  }, selector);
  await page.mouse.click(x, y);
  assert(durations.length > 0 && durations.every((duration) => duration > 0 && duration <= 450),
    `A duração real do morph deve ficar de 1 a 450 ms, recebeu ${durations}`);
  assert.equal(sourceBackground === 'rgba(0, 0, 0, 0)', alreadyOpen,
    'A troca leva só o contorno para preservar a legibilidade das ações');
  const clicks = await page.evaluate((start) => window.motionTrace.clicks.slice(start), before);
  assert.deepEqual(clicks.map(({ target, trusted, during }) => ({ target, trusted, during })), [
    { target, trusted: true, during: true },
  ]);
  const morphDuration = Math.max(...durations);
  assert(clicks.every(({ elapsed }) => elapsed >= 100 && elapsed <= morphDuration),
    JSON.stringify({ sampledAt, morphDuration, clicks }));
  if (selector === close) {
    await assertReturnedFocus(page, id);
    await page.waitForFunction(() => !document.querySelector('.agenda-morph__surface'));
  }
}

async function tapService(page, id) {
  const link = page.locator(serviceLink(id));
  const point = await link.evaluate(async (anchor) => {
    // At 375 px only the strip above the open popover is available to the cards.
    // Firefox can continue scrolling after the first click, moving a different link under the pointer.
    let stableFrames = 0;
    for (let i = 0; i < 15; i++) {
      const { x, y, width, height } = anchor.getBoundingClientRect();
      const centerX = x + width / 2;
      const centerY = y + height / 2;
      const offset = centerY - 88;
      if (Math.abs(offset) > 1) {
        stableFrames = 0;
        window.scrollTo({ top: window.scrollY + offset, behavior: 'instant' });
      } else if (++stableFrames === 3) {
        const hit = document.elementFromPoint(centerX, centerY);
        if (!anchor.contains(hit)) throw new Error(`O cartão está encoberto por ${hit?.localName} a ${centerY}px`);
        return [centerX, centerY];
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    throw new Error('O cartão não estabilizou na faixa visível acima da agenda');
  });
  await page.mouse.click(...point);
}

async function checkSwitch(page, animated) {
  const panel = page.locator('#tpl-agenda');
  const heading = panel.locator(title);
  const status = panel.locator(':scope > [role="status"][aria-live="polite"][aria-atomic="true"]');
  const mounted = await status.elementHandle();
  const before = await page.evaluate(() => window.motionTrace.transitions.length);
  const previousFades = await page.evaluate(() => window.motionTrace.bookingFades.length);
  await tapService(page, 2);
  if (animated) await clickHeaderDuringMorph(page, title);
  if (!animated) {
    const immediate = await panel.evaluate((dialog) => ({
      title: dialog.querySelector('h2[id]').textContent,
      selected: document.querySelector('[data-agenda-selected] a')?.hash,
      moving: dialog.getAnimations({ subtree: true }).some(({ effect }) =>
        effect.getKeyframes().some(({ opacity, translate }) => opacity !== undefined || translate !== undefined)),
      color: getComputedStyle(dialog.querySelector('.agenda-window__header')).backgroundColor,
    }));
    assert.deepEqual(immediate, { title: 'Escova', selected: '#tpl-service-2', moving: false, color: 'rgb(239, 217, 229)' });
  }
  await page.waitForFunction(() => document.querySelector('#tpl-agenda-title').textContent === 'Escova');
  assert.equal(await status.textContent(), 'Serviço trocado para Escova');
  const fades = await page.evaluate((index) => window.motionTrace.bookingFades.slice(index), previousFades);
  assert.deepEqual(fades, animated ? [{ withinWidget: true, clearOfIntro: true, introOpacity: '1' }] : []);
  if (animated) {
    assert(await page.evaluate((count) => window.motionTrace.transitions[count].alreadyOpen, before));
    // A second switch lets the real pointer click Fechar on its own morph.
    await tapService(page, 1);
    await clickHeaderDuringMorph(page, close);
    await openAgenda(page);
  } else {
    assert.equal(await page.evaluate(() => window.motionTrace.transitions.length), before);
  }

  const beforeBurst = await page.evaluate(() => window.motionTrace.transitions.length);
  await tapService(page, animated ? 2 : 1);
  await tapService(page, 3);
  await tapService(page, 5);
  await page.waitForFunction(() => document.querySelector('#tpl-agenda-title').textContent === 'Design de sobrancelha');
  assert.equal(new URL(page.url()).hash, '#tpl-service-5');
  assert.deepEqual(await page.locator('[data-agenda-selected] a').evaluateAll((links) => links.map((link) => link.hash)),
    ['#tpl-service-5']);
  assert.equal(await heading.textContent(), 'Design de sobrancelha');
  assert.equal(await status.textContent(), 'Serviço trocado para Design de sobrancelha');
  assert(await mounted.evaluate((node) => node.isConnected));
  const widget = panel.locator('brave-booking');
  assert.equal(await widget.count(), 1);
  assert.match(await widget.locator('header small').textContent(), /30 minutos/);
  if (animated) {
    await page.waitForFunction(() => window.motionTrace.transitions.at(-1)?.ready);
    const burst = await page.evaluate((index) => window.motionTrace.transitions.slice(index), beforeBurst);
    assert.equal(burst.length, 3);
    assert(burst.every(({ alreadyOpen }) => alreadyOpen));
    assert(burst.slice(0, 2).some(({ skipped, finished }) => skipped || finished));
  }
  assert(await panel.evaluate((dialog) => dialog.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await assertReturnedFocus(page, 5);
}

async function checkScrollIn(page) {
  const supported = await page.evaluate(() => CSS.supports('animation-timeline: view()') &&
    CSS.supports('animation-range: entry 0% entry 40%'));
  if (!supported) {
    assert.equal(await page.locator('.terracota-scroll-in').count(), 0);
    return;
  }
  const card = page.locator('.salon-service.terracota-scroll-in').first();
  await card.evaluate((element) => {
    const translate = Number.parseFloat(getComputedStyle(element).translate.split(' ')[1]) || 0;
    window.scrollBy({ top: element.getBoundingClientRect().top - translate - innerHeight + 10, behavior: 'instant' });
  });
  await page.waitForFunction((element) => {
    const { animationTimeline, opacity } = getComputedStyle(element);
    return animationTimeline !== 'auto' && Number(opacity) >= .839 && Number(opacity) < 1;
  }, await card.elementHandle());
  await card.scrollIntoViewIfNeeded();
}

async function checkSearch(page, reducedMotion) {
  const search = page.getByRole('searchbox', { name: 'Buscar serviço' });
  const visible = page.locator('.salon-services > li:not([hidden])');
  await search.click();
  // Start a reorder, then type again before it can finish.
  await page.keyboard.insertText('a');
  if (reducedMotion) {
    assert.deepEqual(await page.evaluate(() => window.motionTrace.cardAnimations), []);
  } else {
    assert((await page.evaluate(() => window.motionTrace.cardAnimations)).includes(190), 'A busca reposiciona os cartões');
  }
  const transitionCount = await page.evaluate(() => window.motionTrace.transitions.length);
  await page.keyboard.type('xyz');
  assert.equal(await search.inputValue(), 'axyz');
  assert.equal(await visible.count(), 0);
  assert(await search.evaluate((input) => input === document.activeElement));
  assert.equal(await page.locator('.catalog-card-moving').count(), 0);
  assert.equal(await page.evaluate(() => window.motionTrace.transitions.length), transitionCount);
  await page.getByRole('button', { name: 'Limpar busca' }).click();
  assert.equal(await visible.count(), 10);
  assert(await search.evaluate((input) => input === document.activeElement));
  await page.getByRole('button', { name: 'Mostrar mais serviços' }).click();
  assert.equal(await visible.count(), 20);
  assert(await visible.nth(10).evaluate((card) => card === document.activeElement));
}

async function checkDeepLink(page, url, catalog) {
  const hash = catalog ? '#tpl-service-25' : '#tpl-service-1';
  await page.goto('about:blank');
  await page.goto(url + hash);
  await page.locator('#tpl-agenda:popover-open ' + title).waitFor();
  assert.equal(await page.locator(title).textContent(), catalog ? 'Spa das mãos' : 'Corte feminino');
  assert.equal(new URL(page.url()).hash, hash);
  assert.deepEqual(await page.evaluate(() => window.motionTrace.transitions), []);
  assert.equal(await page.locator('.terracota-hero-in, .agenda-morph__surface').count(), 0);
}

async function checkPage(browser, url, { viewport, reducedMotion, disableFeatures }) {
  const page = await browser.newPage({ viewport, reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push([message.text(), message.location().url]);
  });
  try {
    page.setDefaultTimeout(8000);
    await instrument(page, disableFeatures);
    await page.goto(url);
    await checkInitialViewport(page);
    if (!reducedMotion && !disableFeatures) {
      await page.waitForFunction(() => window.motionTrace.css.includes('terracota-cover-in') &&
        window.motionTrace.css.includes('terracota-name-in'));
      await checkScrollIn(page);
    }
    await openAgenda(page);
    const supportsMorph = await page.evaluate(() => typeof document.startViewTransition === 'function');
    if (supportsMorph && !reducedMotion) {
      await clickHeaderDuringMorph(page, title);
      await page.keyboard.press('Escape');
      await assertReturnedFocus(page);
      await openAgenda(page);
      await clickHeaderDuringMorph(page, close);
      // Reopening before the exit animation settles must still activate the service.
      await openAgenda(page);
    } else {
      assert.deepEqual(await page.evaluate(() => window.motionTrace.transitions), []);
      assert.equal(await page.locator('.agenda-morph__surface').count(), 0);
    }
    await page.keyboard.press('Escape');
    await assertReturnedFocus(page);
    if (disableFeatures) {
      assert.equal(await page.locator('.terracota-scroll-in').count(), 0);
      assert.equal(await page.locator(firstService).evaluate((link) => getComputedStyle(link.closest('li')).animationName), 'none');
    }
    await openAgenda(page);
    await page.waitForFunction(() => !document.querySelector('.agenda-morph__surface'));
    await checkSwitch(page, supportsMorph && !reducedMotion);
    const catalog = url.endsWith(variants[1]);
    if (catalog) await checkSearch(page, reducedMotion);
    if (reducedMotion) {
      assert.deepEqual(await page.evaluate(() => window.motionTrace.css), []);
      assert.deepEqual(await page.evaluate(() => window.motionTrace.cardAnimations), []);
      const link = page.locator(firstService);
      if (await link.isVisible()) {
        await link.hover();
        assert.equal(await link.evaluate((element) => getComputedStyle(element.closest('li')).transform), 'none');
      }
    }
    if (!reducedMotion && !disableFeatures) await checkDeepLink(page, url, catalog);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function verifyMotion(browser, baseURL, engineName) {
  for (const [width, height] of sizes) {
    for (const file of variants) {
      const viewport = { width, height };
      for (const mode of ['normal', 'reduzido', 'sem APIs']) {
        try {
          await checkPage(browser, baseURL + file, {
            viewport, reducedMotion: mode === 'reduzido', disableFeatures: mode === 'sem APIs',
          });
        } catch (error) {
          console.error('FALHA movimento', engineName, width, height, file, mode);
          throw error;
        }
      }
      console.log('PASS movimento', engineName, [width, height].join('×'), file, 'normal, reduzido e sem APIs');
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const selectedEngine = process.argv[2];
  if (selectedEngine) assert(Object.hasOwn(engines, selectedEngine), 'Motor desconhecido');
  for (const [name, engine] of Object.entries(engines)) {
    if (!selectedEngine || name === selectedEngine) {
      await withBrowser((browser, url) => verifyMotion(browser, url, name), engine);
    }
  }
}
