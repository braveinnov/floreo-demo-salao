import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { cdnScript, withBrowser } from './browser.js';

const [output, selectedEngine] = process.argv.slice(2);
if (output) await mkdir(output, { recursive: true });
const sizes = [[375, 812], [1440, 900], [1920, 1080]];
const html = 'terracota-catalogo.html';
const focus = (locator) => locator.evaluate(element => element === document.activeElement);

async function testCatalog(browser, baseURL, name, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  try {
    const issues = [];
    const url = baseURL + html;
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (request.method() === 'GET' && (request.url().startsWith(baseURL) ||
          request.url() === cdnScript || request.url().startsWith('data:'))) {
        await route.continue();
      } else {
        issues.push(request.url());
        await route.abort();
      }
    });
    // WebKit's screenshot implementation injects a style; run CSP assertions without captures.
    if (!output) {
      await context.exposeBinding('recordCspViolation', (_, directive) => issues.push(directive));
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          window.recordCspViolation([event.effectiveDirective, event.blockedURI, event.sourceFile, event.lineNumber].join(' '));
        });
      });
    }

    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => issues.push(error.message));
    await page.goto(url);
    await page.locator('#tpl-booking').evaluate(section =>
      window.scrollTo({ top: scrollY + section.getBoundingClientRect().top - 36, behavior: 'instant' }));
    const list = page.locator('.salon-services');
    const all = list.locator(':scope > li');
    const visible = list.locator(':scope > li:not([hidden])');
    const field = page.getByRole('searchbox', { name: 'Buscar serviço' });
    const status = page.locator('.salon-catalog__status');
    const more = page.getByRole('button', { name: 'Mostrar mais serviços' });
    const panel = page.locator('#tpl-agenda');
    const heading = panel.locator('#tpl-agenda-title');
    const snapshot = async state => {
      if (output) await page.screenshot({ path: join(output, `${name}-${width}-${state}.png`), caret: 'initial' });
    };
    await field.waitFor();
    assert.equal(await all.count(), 30);
    assert.equal(new Set(await all.locator('h3').allTextContents()).size, 30);
    assert.equal(await visible.count(), 10);
    await snapshot('10-servicos');

    await more.click();
    assert.equal(await visible.count(), 20);
    assert.match(await visible.nth(10).textContent(), /Tonalização/);
    assert(await focus(visible.nth(10)));
    assert.equal(await status.textContent(), 'Mais 10 serviços exibidos');
    await more.click();
    assert.equal(await visible.count(), 30);
    assert(await focus(visible.nth(20)));
    assert(await more.isHidden());

    await field.fill('  ESCÓVA ');
    assert.equal(await visible.count(), 3);
    assert(await focus(field));
    assert.equal(await status.textContent(), '3 serviços encontrados');
    await snapshot('busca');
    await page.locator('#tpl-booking').evaluate(section =>
      window.scrollTo({ top: scrollY + section.getBoundingClientRect().top - 36, behavior: 'instant' }));
    await field.click();
    await field.press('ControlOrMeta+a');
    await page.keyboard.type('serviço inexistente');
    assert.equal(await visible.count(), 0);
    assert(await focus(field));
    assert.equal(await status.textContent(), 'Nenhum serviço encontrado');
    assert.equal(await page.locator('.salon-catalog__total').textContent(), '0 serviços');

    const empty = page.locator('.salon-catalog__empty');
    const emptyTitle = empty.getByRole('heading', { name: 'Nenhum serviço encontrado', level: 3 });
    await emptyTitle.waitFor();
    assert(await empty.getByText('Tente outro nome ou limpe a busca.', { exact: true }).isVisible());
    assert.equal(await emptyTitle.evaluate(element => getComputedStyle(element).fontFamily),
      await all.first().locator('h3').evaluate(element => getComputedStyle(element).fontFamily));
    const fieldRect = await field.boundingBox();
    const emptyRect = await empty.boundingBox();
    assert(Math.abs(emptyRect.x - fieldRect.x) < 1 && Math.abs(emptyRect.width - fieldRect.width) < 1);
    assert(emptyRect.y >= fieldRect.y + fieldRect.height);
    assert.equal(await empty.evaluate(element => getComputedStyle(element).textAlign), 'start');
    await snapshot('sem-resultados');
    await page.getByRole('button', { name: 'Limpar busca' }).click();
    assert.equal(await visible.count(), 10);
    assert(await focus(field));

    await field.fill('a');
    await more.click();
    assert.equal(await visible.count(), 20);
    const original = list.locator('a[href="#tpl-service-3"]');
    await original.click();
    await heading.waitFor();
    assert(await focus(heading));
    assert.equal(await page.locator('brave-booking').count(), 1);
    assert.equal(await field.inputValue(), 'a');
    assert.equal(await visible.count(), 20);
    await snapshot('agenda');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement.getAttribute('href') === '#tpl-service-3');
    assert.equal(await field.inputValue(), 'a');
    assert.equal(await visible.count(), 20);

    await field.fill('Escova');
    const deepLink = list.locator('li').filter({ has: page.locator('a[href="#tpl-service-25"]') });
    assert(await deepLink.isHidden());
    await page.evaluate(() => { location.hash = '#tpl-service-25'; });
    await heading.waitFor();
    assert.equal(await heading.textContent(), 'Spa das mãos');
    assert(await deepLink.isVisible());
    assert.equal(await field.inputValue(), 'Escova');
    assert.equal(await visible.count(), 4);
    assert.equal(await page.locator('brave-booking').count(), 1);
    await panel.getByRole('button', { name: 'Fechar agendamento' }).click();
    await page.waitForFunction(() => document.activeElement.id === 'catalog-search');
    assert.equal(await visible.count(), 3);
    assert(await deepLink.isHidden());
    assert.equal(new URL(page.url()).hash, '');

    await page.goto(url + '#tpl-service-25');
    await page.reload();
    await heading.waitFor();
    assert.equal(await heading.textContent(), 'Spa das mãos');
    assert.equal(await visible.count(), 11);
    assert.deepEqual(issues, []);
    console.log(`PASS ${name} ${width}×${height}: 10/20/30, busca, foco, agenda, fragmento direto e rede`);
  } finally {
    await context.close();
  }
}

async function testFallback(browser, baseURL, name) {
  for (const javaScriptEnabled of [false, true]) {
    const context = await browser.newContext({ javaScriptEnabled });
    try {
      const page = await context.newPage();
      if (javaScriptEnabled) await page.route('**/demo/catalog.js', route => route.abort());
      await page.goto(baseURL + html);
      assert.equal(await page.locator('.salon-services > li:visible').count(), 30);
      assert.equal(await page.getByRole('searchbox').count(), 0);
    } finally {
      await context.close();
    }
  }
  console.log(`PASS ${name}: 30 cartões e nenhum campo sem JS ou com falha de catalog.js`);
}

for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  if (selectedEngine && selectedEngine !== name) continue;
  await withBrowser(async (browser, url) => {
    for (const [width, height] of sizes) await testCatalog(browser, url, name, width, height);
    await testFallback(browser, url, name);
  }, engine);
}
