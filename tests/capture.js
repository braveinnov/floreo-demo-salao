import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pages, ready, withBrowser } from './browser.js';

const [output, selected] = process.argv.slice(2);
const variants = selected === 'completo' ? pages.filter((variant) => variant.startsWith('completo-')) : pages;
if (!output) throw new Error('Informe um diretório para as capturas.');
await mkdir(output, { recursive: true });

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
          await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
          console.log(`PASS ${width} × ${height}: ${file}`);
        } else {
          console.log(`PASS 360 px: ${variant}, os dois botões cabem na barra fixa`);
        }
      }
    } finally {
      await context.close();
    }
  }
});
