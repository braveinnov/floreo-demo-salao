import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pages, ready, withBrowser } from './browser.js';

const [output, selected] = process.argv.slice(2);
const review = selected === 'revisao';
const variants = review
  ? ['minimo-aberta', 'completo-fechada']
  : selected === 'completo' ? pages.filter((variant) => variant.startsWith('completo-')) : pages;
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
    await capture(page, `${variant}-${width}.png`, true);
    return;
  }

  // Open at the final size so Chromium paints the fixed navigation in the initial layout.
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const overview = await context.newPage();
  try {
    await overview.setViewportSize({ width, height });
    await overview.goto(page.url());
    await ready(overview, variant);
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

await withBrowser(async (browser, baseURL) => {
  const sizes = selected ? [[390, 844]] : [[390, 844], [1280, 960], [360, 800]];
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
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
        if (width !== 360) {
          await captureOverview(context, page, variant, width, layout.mobile);
        } else {
          console.log(`PASS 360 px: ${variant}, os dois botões cabem na barra fixa`);
        }
      }
    } finally {
      await context.close();
    }
  }

  if (selected === 'completo') return;
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    const salons = review ? ['completo', 'minimo'] : ['completo'];
    for (const salon of salons) {
      const single = salon === 'minimo';
      const name = single ? 'Corte masculino' : 'Escova';
      await page.goto(`${baseURL}${salon}-aberta.html`);
      await page.locator('.salon-mobile-bar a[href="#tpl-booking"]').tap();
      await assertAboveBar(page.getByRole('heading', { name: 'Serviços', exact: true }));
      assert.equal(await page.locator('#tpl-calendar').isHidden(), !single);
      if (review) await capture(page, `${salon}-aberta-antes-390.png`);

      const action = page.getByRole('link', { name: `Ver horários — ${name}` });
      const target = await action.getAttribute('href');
      await action.tap();
      await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).hash, target);
      assert.equal(await page.locator(target).textContent(), name);
      await assertAboveBar(page.getByRole('heading', { name: 'Agende seu horário', exact: true }));
      const file = review ? `${salon}-aberta-depois-390.png` : 'viewport-ancora-agenda-390.png';
      await capture(page, file);
      console.log(`PASS viewport 390 × 844: ${salon}, âncoras dos serviços e da agenda acima da barra fixa`);
    }

    await page.goto(`${baseURL}minimo-fechada.html`);
    const barAction = page.locator('.salon-mobile-bar a[href="#tpl-request"]');
    await barAction.tap();
    await assertAboveBar(page.getByRole('heading', { name: 'Peça seu horário', exact: true }));
    assert.equal(await barAction.evaluate((action) => getComputedStyle(action).webkitTapHighlightColor), 'rgba(0, 0, 0, 0)');
    await page.locator('input[name="day"]').focus();
    await page.keyboard.press('Tab');
    const period = page.locator('input[name="period"]');
    assert.equal(await period.evaluate((field) => document.activeElement === field), true);
    await assertAboveBar(period);
    await capture(page, 'viewport-campo-foco-390.png');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const submit = page.getByRole('button', { name: 'Enviar pedido' });
    assert.equal(await submit.evaluate((button) => document.activeElement === button), true);
    await assertAboveBar(submit);
    if (review) {
      await assertAboveBar(page.locator('#demo-form-service-help'));
      await capture(page, 'fechada-formulario-390.png');

      await page.goto(`${baseURL}completo-fechada.html#tpl-booking`);
      await assertAboveBar(page.getByRole('heading', { name: 'Serviços', exact: true }));
      assert.equal(await page.locator('.salon-service a').count(), 0);
      await capture(page, 'fechada-servicos-390.png');
    }
    console.log('PASS viewport 390 × 844: âncora do formulário, campo em foco e envio acima da barra fixa');
  } finally {
    await context.close();
  }
});
