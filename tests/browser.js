import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const directions = ['terracota', 'pessego'];
export const pages = directions.flatMap((direction) =>
  ['completo-aberta', 'completo-fechada', 'minimo-aberta', 'minimo-fechada'].map((page) => `${direction}-${page}`));
export const cdnScript = 'https://cdn.braveinnov.com/brave-platform-ui-webcomponents/2.8.5/brave-booking.iife.js';
const prefix = '/floreo-demo-salao/';
const site = new URL('../site/', import.meta.url);
const fileTypes = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  png: 'image/png',
  webp: 'image/webp',
  woff2: 'font/woff2',
};

export async function withBrowser(run, engine = chromium) {
  const server = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/favicon.ico') {
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'GET' || !request.url.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    const path = request.url.slice(prefix.length) || 'index.html';
    if (!/^(?:assets\/(?:fontes\/)?|demo\/)?[a-z0-9-]+\.[a-z0-9]+$/.test(path)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const data = await readFile(new URL(path, site));
      response.writeHead(200, { 'Content-Type': fileTypes[path.split('.').at(-1)] }).end(data);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  try {
    const channel = engine === chromium ? process.env.PLAYWRIGHT_CHANNEL : undefined;
    const browser = await engine.launch(channel ? { channel } : {});
    try {
      const baseURL = `http://127.0.0.1:${server.address().port}${prefix}`;
      await run(browser, baseURL);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

export async function ready(page, variant) {
  if (variant.endsWith('-aberta')) {
    await page.locator('#tpl-booking .salon-service').first().waitFor();
    if (variant.endsWith('-minimo-aberta')) {
      await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
    }
  } else {
    await page.locator('#demo-form input[name="name"]').waitFor({
      state: variant === 'terracota-completo-fechada' ? 'attached' : 'visible',
    });
  }
  await page.evaluate(() => document.fonts.ready);
}

export async function decodePagePhotos(page) {
  for (const photo of await page.locator('img[loading="lazy"]').all()) {
    await photo.scrollIntoViewIfNeeded();
    await photo.evaluate((image) => image.decode());
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { verifyAgenda } = await import('./agenda.js');
  await verifyAgenda(withBrowser, process.argv[2], process.argv[3]);
}
