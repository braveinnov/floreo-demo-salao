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

async function instrument(page, disableFeatures) {
  await page.addInitScript((disable) => {
    const trace = { transitions: [], clicks: [], cardAnimations: [], css: [] };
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
        const state = { ready: false, finished: false };
        trace.transitions.push(state);
        const transition = start.call(this, update);
        transition.ready.then(() => { state.ready = true; }, () => { state.skipped = true; });
        transition.finished.then(() => { state.finished = true; }, () => { state.finished = true; });
        return transition;
      };
    }
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (this.matches('.salon-service')) trace.cardAnimations.push(options.duration);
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

async function assertReturnedFocus(page) {
  await page.waitForFunction(() => !location.hash && document.activeElement?.hash === '#tpl-service-1');
}

async function clickHeaderDuringMorph(page) {
  await page.waitForFunction(() => {
    const transition = window.motionTrace.transitions[0];
    return transition?.ready || transition?.skipped;
  });
  const points = await page.evaluate(([heading, button]) => [heading, button].map((selector) => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  }), [title, close]);
  // The locator click's stability wait would make this a test of the settled state.
  for (const [x, y] of points) await page.mouse.click(x, y);
  assert.deepEqual(await page.evaluate(() => window.motionTrace.clicks), [
    { target: 'h2', trusted: true, during: true },
    { target: 'button', trusted: true, during: true },
  ]);
  await assertReturnedFocus(page);
  await page.waitForFunction(() => !document.querySelector('.agenda-morph__surface'));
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
      await clickHeaderDuringMorph(page);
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
