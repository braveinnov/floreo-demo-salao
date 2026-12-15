import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };
const sizes = [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
];
const services = [
  { id: 'tpl-service-1', name: 'Corte feminino', duration: '1 h', price: '90', minutes: 60 },
  { id: 'tpl-service-3', name: 'Hidratação', duration: '45 min', price: '80', minutes: 45 },
];
const openVariant = 'terracota-completo-aberta.html';
const closedVariant = 'terracota-completo-fechada.html';

async function openWithKeyboard(page, link, panel, title) {
  const scrollY = await link.evaluate(async (anchor) => {
    await document.fonts.ready;
    anchor.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    anchor.focus({ preventScroll: true });
    // The previous privacy or list navigation can still be scrolling smoothly.
    let previous = window.scrollY;
    let stableFrames = 0;
    while (stableFrames < 5) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const current = window.scrollY;
      stableFrames = current === previous ? stableFrames + 1 : 0;
      previous = current;
    }
    return previous;
  });
  await page.keyboard.press('Enter');
  await panel.waitFor({ state: 'visible' });
  await page.waitForFunction((id) => document.activeElement.id === id, await title.getAttribute('id'));
  await settle(panel);
  const finalScrollY = await page.evaluate(() => window.scrollY);
  assert(Math.abs(finalScrollY - scrollY) <= 1, `A página rolou de ${scrollY} para ${finalScrollY}`);
}

async function assertClosed(panel, link, page, hash = '') {
  await panel.waitFor({ state: 'hidden' });
  await page.waitForURL((url) => url.hash === hash);
  assert(await link.evaluate((anchor) => document.activeElement === anchor), 'Foco deve voltar ao acionador');
}

async function checkGeometry(panel, viewport) {
  const bounds = await panel.boundingBox();
  const actual = [bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round);
  assert.deepEqual(actual, viewport.width === 375 ? [8, 104, 359, 700] : [916, 252, 500, 624]);
}

async function settle(panel) {
  await panel.evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
  });
}

export async function verifyAgenda(withBrowser, output, engineName) {
  if (output) await mkdir(output, { recursive: true });
  for (const [name, engine] of Object.entries(engines)) {
    if (engineName && engineName !== name) continue;
    await withBrowser(async (browser, baseURL) => {
      for (const viewport of sizes) {
        const page = await browser.newPage({ viewport });
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const capture = async (state) => {
          if (output) await page.screenshot({ path: join(output, `${name}-${viewport.width}-${state}.png`), animations: 'disabled' });
        };
        try {
          await page.goto(baseURL + openVariant + '#tpl-booking');
          await page.locator('#tpl-booking').evaluate((section) => {
            window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top - 36, behavior: 'instant' });
          });
          const panel = page.getByRole('dialog', { includeHidden: true });
          const title = panel.locator('#tpl-agenda-title');
          const widget = panel.locator('brave-booking');
          await panel.waitFor({ state: 'hidden' });
          await capture('fechada');
          assert.equal(await page.getByRole('link', { name: /Progressiva pelo WhatsApp/ }).getAttribute('href'), '#demo');
          for (const service of services) {
            const link = page.locator(`a[href="#${service.id}"]`);
            await openWithKeyboard(page, link, panel, title);
            await widget.getByRole('radio').first().waitFor();
            assert.equal(await page.locator('brave-booking').count(), 1);
            assert.equal(await title.textContent(), service.name);
            assert.equal(await panel.locator('.agenda-window__header p').textContent(), `${service.duration} · a partir de R$ ${service.price}`);
            assert.match(await widget.locator('header small').textContent(), new RegExp(`^${service.minutes} minutos`));
            const card = link.locator('..');
            assert.deepEqual(await card.evaluate((node) => {
              const style = getComputedStyle(node);
              return [style.outlineWidth, style.outlineColor];
            }), ['2px', 'rgb(118, 62, 84)']);
            assert.equal(await title.evaluate((node) => getComputedStyle(node).fontFamily),
              await card.locator('h3').evaluate((node) => getComputedStyle(node).fontFamily));
            await settle(panel);
            await checkGeometry(panel, viewport);
            const styles = await panel.evaluate((element) => {
              const style = getComputedStyle(element);
              return [style.animationDuration, style.animationTimingFunction];
            });
            assert.deepEqual(styles, ['0.24s', 'cubic-bezier(0.22, 0.75, 0.28, 1)']);
            const close = panel.getByRole('button', { name: 'Fechar agendamento' });
            const { width, height } = await close.boundingBox();
            assert.deepEqual([width, height].map(Math.round), [44, 44]);
            if (service === services[0]) {
              if (viewport.width === 1440) {
                const list = await page.locator('.salon-services').boundingBox();
                const agenda = await panel.boundingBox();
                assert.equal(Math.round(list.width), 772);
                assert.equal(Math.round(agenda.x - list.x - list.width), 24);
                assert.equal(await page.locator('.salon-services > li').count(), 6);
                assert.equal(await page.locator('.salon-services').evaluate((node) =>
                  getComputedStyle(node).gridTemplateColumns.split(' ').length), 2);
              }
              await capture('aberta');
              const picker = widget.getByRole('combobox');
              await picker.press('Enter');
              await page.waitForFunction((id) => document.querySelector(id).shadowRoot.querySelector('bui-select').open, 'brave-booking');
              await page.keyboard.press('Escape');
              assert(await panel.isVisible(), 'O primeiro Esc fecha apenas o seletor');
              await page.waitForFunction(() => !document.querySelector('brave-booking').shadowRoot.querySelector('bui-select').open);
              await page.mouse.click(2, 2);
              const start = await page.evaluate(() => window.scrollY);
              await page.mouse.wheel(0, 100);
              await page.waitForFunction((top) => window.scrollY >= top + 99, start);
              assert(await panel.isVisible(), 'Toque fora e rolagem preservam a janela');
            }
            await page.keyboard.press('Escape');
            await assertClosed(panel, link, page);
            await openWithKeyboard(page, link, panel, title);
            await widget.getByRole('radio').first().press('Space');
            await widget.getByRole('button', { name: 'Continuar' }).press('Enter');
            const privacy = widget.getByRole('link', { name: 'Privacidade' });
            await privacy.waitFor();
            await settle(panel);
            await checkGeometry(panel, viewport);
            if (service === services[0]) await capture('dados');
            await privacy.press('Enter');
            await page.waitForURL((url) => url.hash === '#tpl-privacy');
            assert(await panel.isVisible());
            assert.equal(await title.textContent(), service.name);
            assert.equal(await widget.locator('input').count() > 0, true);
            assert.equal(await page.locator('brave-booking').count(), 1);
            await close.click();
            await assertClosed(panel, link, page, '#tpl-privacy');
          }
          await openWithKeyboard(page, page.locator('a[href="#tpl-service-3"]'), panel, title);
          await panel.getByRole('link', { name: 'Trocar serviço' }).click();
          await assertClosed(panel, page.locator('#tpl-booking'), page, '#tpl-booking');

          await page.goto(baseURL + closedVariant + '#tpl-booking');
          const form = page.locator('#demo-form');
          const request = page.locator('main a[href="#tpl-request"]');
          const requestPanel = page.locator('#tpl-request');
          await openWithKeyboard(page, request, requestPanel, requestPanel.locator('#tpl-request-title'));
          await settle(requestPanel);
          await checkGeometry(requestPanel, viewport);
          assert(await form.getByRole('textbox', { name: 'Nome' }).isVisible());
          await capture('pedido');
          await requestPanel.getByRole('button', { name: 'Fechar pedido' }).click();
          await assertClosed(requestPanel, request, page);
          assert.deepEqual(errors, []);
          console.log(`PASS ${name} ${viewport.width}×${viewport.height}: serviços 1 e 3, teclado, foco, reabertura, privacidade, geometria, troca e pedido`);
        } finally {
          await page.close();
        }
      }

      const combined = await browser.newPage({ viewport: sizes[0], reducedMotion: 'reduce' });
      try {
        const closedPage = await readFile(new URL(`../site/${closedVariant}`, import.meta.url), 'utf8');
        await combined.goto(baseURL + openVariant + '#tpl-booking');
        await combined.locator('#tpl-agenda[data-enhanced]').waitFor({ state: 'attached' });
        // The production variants have different URLs. Mount both real panels in
        // this document to exercise their independent listeners together.
        await combined.evaluate(async (markup) => {
          const source = new DOMParser().parseFromString(markup, 'text/html');
          document.querySelector('#tpl-booking').append(source.querySelector('.salon-service-request'));
          document.querySelector('main').append(source.querySelector('#tpl-request'));
          await import(new URL('./demo/form.js', document.baseURI).href);
        }, closedPage);

        const list = combined.locator('#tpl-booking');
        const service = list.locator('a[href="#tpl-service-1"]');
        const agenda = combined.locator('#tpl-agenda');
        const requestLink = list.locator('.salon-service-request');
        const request = combined.locator('#tpl-request');
        for (const close of ['Escape', 'Fechar pedido']) {
          await openWithKeyboard(combined, service, agenda, agenda.locator('#tpl-agenda-title'));
          await agenda.getByRole('link', { name: 'Trocar serviço' }).click();
          await assertClosed(agenda, list, combined, '#tpl-booking');
          await openWithKeyboard(combined, requestLink, request, request.locator('#tpl-request-title'));
          if (close === 'Escape') await combined.keyboard.press('Escape');
          else await request.getByRole('button', { name: close }).click();
          await assertClosed(request, requestLink, combined);
        }
        console.log(`PASS ${name}: Trocar serviço → Peça seu horário → Esc ou Fechar limpa o fragmento e devolve o foco ao pedido`);
      } finally {
        await combined.close();
      }

      const fallback = await browser.newPage({ reducedMotion: 'reduce' });
      try {
        await fallback.addInitScript(() => {
          Object.defineProperty(HTMLElement.prototype, 'showPopover', { value: undefined });
          document.addEventListener('DOMContentLoaded', () => document.querySelector('.agenda-window').removeAttribute('popover'));
        });
        await fallback.goto(baseURL + openVariant + '#tpl-service-1');
        await fallback.locator('.salon-booking__choice:target').waitFor();
        await fallback.locator('brave-booking').waitFor();
        assert.equal(await fallback.locator('.agenda-window[data-enhanced]').count(), 0);
        await fallback.getByRole('link', { name: 'Trocar serviço' }).click();
        await fallback.locator('brave-booking').waitFor({ state: 'hidden' });
        console.log(`PASS ${name}: fallback :target`);
      } finally {
        await fallback.close();
      }

      const reduced = await browser.newPage({ viewport: sizes[0], reducedMotion: 'reduce' });
      try {
        await reduced.goto(baseURL + openVariant + '#tpl-booking');
        const panel = reduced.locator('#tpl-agenda');
        await openWithKeyboard(reduced, reduced.locator('a[href="#tpl-service-1"]'), panel, panel.locator('#tpl-agenda-title'));
        const durations = await panel.evaluate((element) => {
          const style = getComputedStyle(element);
          return [style.animationDuration, style.transitionDuration];
        });
        assert.deepEqual(durations, ['0s', '0s']);
        await checkGeometry(panel, sizes[0]);
        await reduced.keyboard.press('Escape');
        await panel.waitFor({ state: 'hidden' });
        console.log(`PASS ${name}: movimento reduzido`);
      } finally {
        await reduced.close();
      }
    }, engine);
  }
}
