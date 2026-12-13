import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pages, ready, withBrowser } from './browser.js';

const [output, selected] = process.argv.slice(2);
const variants = selected === 'completo' ? pages.filter((variant) => variant.startsWith('completo-')) : pages;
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

await withBrowser(async (browser, baseURL) => {
  const sizes = selected ? [[390, 844]] : [[390, 844], [1280, 960], [360, 800]];
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
      for (const variant of variants) {
        await page.goto(`${baseURL}${variant}.html`);
        await ready(page, variant);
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
        if (width !== 360) {
          const file = resolve(output, `${variant}-${width}.png`);
          if (layout.mobile) {
            const documentHeight = await page.evaluate(() => document.documentElement.scrollHeight);
            await page.setViewportSize({ width, height: documentHeight });
          }
          await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
          if (layout.mobile) await page.setViewportSize({ width, height });
          console.log(`PASS ${width} × ${height}: ${file}`);
        } else {
          console.log(`PASS 360 px: ${variant}, os dois botões cabem na barra fixa`);
        }
      }
    } finally {
      await context.close();
    }
  }

  if (selected) return;
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await page.goto(`${baseURL}completo-aberta.html`);
    await page.locator('.salon-mobile-bar a[href="#tpl-booking"]').tap();
    await assertAboveBar(page.getByRole('heading', { name: 'Serviços', exact: true }));
    await page.getByRole('link', { name: 'Ver horários' }).first().tap();
    await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
    assert.equal(new URL(page.url()).hash, '#tpl-calendar');
    await assertAboveBar(page.getByRole('heading', { name: 'Agende seu horário', exact: true }));
    await page.screenshot({ path: resolve(output, 'viewport-ancora-agenda-390.png'), animations: 'disabled' });
    console.log('PASS viewport 390 × 844: âncoras dos Serviços e da agenda acima da barra fixa');

    await page.goto(`${baseURL}minimo-fechada.html`);
    await page.locator('.salon-mobile-bar a[href="#tpl-request"]').tap();
    await assertAboveBar(page.getByRole('heading', { name: 'Peça seu horário', exact: true }));
    await page.locator('input[name="day"]').focus();
    await page.keyboard.press('Tab');
    const period = page.locator('input[name="period"]');
    assert.equal(await period.evaluate((field) => document.activeElement === field), true);
    await assertAboveBar(period);
    await page.screenshot({ path: resolve(output, 'viewport-campo-foco-390.png'), animations: 'disabled' });
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const submit = page.locator('#demo-form button[type="submit"]');
    assert.equal(await submit.evaluate((button) => document.activeElement === button), true);
    await assertAboveBar(submit);
    console.log('PASS viewport 390 × 844: âncora do formulário, campo em foco e envio acima da barra fixa');
  } finally {
    await context.close();
  }
});
