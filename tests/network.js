import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cdnScript, decodePagePhotos, pages, ready, withBrowser } from './browser.js';
import { verifyMotion } from './motion.js';

const variants = ['index', ...pages];
const removedBanner = 'Página de demonstração do Floreo. O salão e os dados são fictícios, e nenhum pedido é enviado.';
const browserPhone = '11900000000';
const captureDirectory = process.argv[2];
const captureReceipt = process.argv[3] === 'recibo';
if (captureDirectory) await mkdir(captureDirectory, { recursive: true });
const cspExceptions = [
  "style-src-attr 'unsafe-inline'", // The widget renders button width as an attribute.
  'connect-src data:', // The widget loads an embedded SVG icon using fetch.
];
const expectedCsp = [
  "default-src 'self'",
  `script-src 'self' ${cdnScript}`,
  ...cspExceptions,
  "form-action 'none'",
  "img-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
];
const directionFonts = {
  terracota: ['DM Serif Text', 'Instrument Sans'],
  pessego: ['Bricolage Grotesque', 'DM Sans'],
};

function record(message, ...values) {
  console.log(message, ...values);
}

async function verifyLinks(page, destinations = []) {
  const current = new URL(page.url());
  const links = await page.locator('a').evaluateAll((anchors) => anchors.map((anchor) => ({
    href: anchor.getAttribute('href'),
    resolved: anchor.href,
    target: Boolean(document.getElementById(anchor.hash.slice(1))),
  })));
  assert(links.length > 0, 'Página sem links');
  const remaining = new Set(destinations);
  for (const { href, resolved, target } of links) {
    assert(href && resolved, 'Link sem destino');
    const url = new URL(resolved);
    const samePage = url.origin === current.origin && url.pathname === current.pathname &&
      url.search === current.search && target;
    assert(samePage || remaining.delete(resolved), `Destino inesperado: ${resolved}`);
    record('LINK', href, 'PASS');
  }
  assert.deepEqual([...remaining], [], 'Faltam destinos de agendamento na home');
}

async function verifyFullWidth(button) {
  const size = await button.evaluate((element) => {
    const control = element.shadowRoot.querySelector('wa-button');
    return {
      width: control.style.width,
      difference: Math.abs(element.getBoundingClientRect().width - control.getBoundingClientRect().width),
    };
  });
  assert.equal(size.width, '100%');
  assert(size.difference < 1, 'O botão principal deve preencher a largura do componente.');
}

async function verifyBookingDuration(widget, minutes, summary = false) {
  const duration = widget.locator(summary ? 'bui-card.summary small' : 'header small');
  assert.match(await duration.textContent(), new RegExp(`^${minutes} minutos ·`));
  record('DURAÇÃO', minutes, summary ? 'resumo' : 'topo', 'PASS');
}

async function exerciseBooking(page, salon, minutes, destinations) {
  const status = page.locator('#tpl-calendar + p[role="status"]');
  assert.equal(await status.count(), 1);
  assert.equal(await status.textContent(), '');
  const widget = page.locator('brave-booking');
  assert.equal(await widget.locator('.booking-ui.default-theme').count(), 0, 'O widget deve montar com o tema mesmo quando começa oculto.');
  const config = await widget.evaluate((element) => ({
    apiBaseUrl: element.apiBaseUrl,
    calendarId: element.calendarId,
    formId: element.formId,
    salonName: element.salonName,
    privacyUrl: element.privacyUrl,
    mock: typeof element.transport,
    theme: getComputedStyle(element).getPropertyValue('--bui-button-bg-primary').trim().toLowerCase(),
  }));
  assert.deepEqual(config, {
    apiBaseUrl: 'https://salao-demo.example.test',
    calendarId: `demo-${salon}`,
    formId: `demo-${salon}`,
    salonName: salon === 'completo' ? 'Estúdio Maré Mansa' : 'Barbearia Navalha Mansa',
    privacyUrl: '#tpl-privacy',
    mock: 'function',
    theme: salon === 'completo' ? '#763e54' : '#365344',
  });
  const script = page.locator(`script[src="${cdnScript}"]`);
  assert.equal(await script.getAttribute('integrity'), 'sha256-KcBw4/7SuTAGaxdRLFgN7bUVsTrHPNEk1gi6Hck2Z6o=');
  assert.equal(await script.getAttribute('crossorigin'), 'anonymous');
  assert.equal(await script.getAttribute('defer'), '');

  await verifyBookingDuration(widget, minutes);
  await verifyFullWidth(widget.locator('bui-button.primary'));
  await widget.getByRole('radio').first().click();
  await widget.getByRole('button', { name: 'Continuar' }).click();
  await verifyBookingDuration(widget, minutes, true);
  const optIn = widget.locator('#whatsapp-messages');
  const required = widget.locator('#lgpd');
  assert.equal(await required.evaluate((element) => element.checked), false);
  assert.equal(await optIn.evaluate((element) => element.checked), false);
  assert.match(await required.textContent(), new RegExp(`Autorizo ${config.salonName} a usar meu nome e meu WhatsApp para cuidar deste agendamento\\.`));
  assert.match(await optIn.textContent(), new RegExp(`Aceito receber mensagens de ${config.salonName} pelo WhatsApp sobre o meu horário\\.`));
  assert.equal((await widget.locator('.consent-version').textContent()).trim(), 'versão 1 de 07/12/2026');
  await verifyLinks(page, destinations);

  const serviceAnchor = new URL(page.url()).hash;
  await widget.getByRole('link', { name: 'Privacidade' }).click();
  assert.equal(new URL(page.url()).hash, '#tpl-privacy', 'Privacidade deve abrir na mesma página');
  await page.goBack();
  assert.equal(new URL(page.url()).hash, serviceAnchor);
  await widget.locator('#name input').fill('Cliente Demonstração');
  await widget.locator('#whatsapp input').fill(browserPhone);
  const checkbox = required.getByRole('checkbox');
  await checkbox.press('Space');
  assert.equal(await checkbox.isChecked(), true);
  await required.locator('wa-icon[name="check"] svg').waitFor({ state: 'visible' });
  await verifyFullWidth(widget.locator('bui-button.primary'));
  record('VISUAL', 'botões principais com largura total e ícone de confirmação da LGPD visível');
  if (captureDirectory && !captureReceipt) {
    const file = resolve(captureDirectory, `${direction}-${salon}-lgpd-390.png`);
    await widget.screenshot({ path: file, animations: 'disabled' });
    record('CAPTURA', file);
  }
  await widget.getByRole('button', { name: 'Enviar pedido' }).click();
  await widget.getByRole('heading', { name: 'Pedido recebido' }).waitFor();
  await status.filter({ hasText: /^Demonstração: nada foi enviado$/ }).waitFor();
  assert.equal(await status.locator('*').count(), 0, 'O aviso precisa ser apenas texto.');
  if (captureDirectory && captureReceipt && salon === 'completo') {
    await page.locator('.salon-booking').evaluate((panel) => panel.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const visible = await status.evaluate((note) =>
      note.getBoundingClientRect().bottom <= document.querySelector('.salon-mobile-bar').getBoundingClientRect().top);
    assert(visible, 'O aviso precisa ficar acima da barra móvel.');
    const file = resolve(captureDirectory, `${direction}-pedido-recebido-375.png`);
    await page.screenshot({ path: file, animations: 'disabled' });
    record('CAPTURA', file);
  }
  record('AÇÃO', 'marcação simulada concluída e aviso de demonstração exibido na página');
}

async function exerciseForm(page) {
  const form = page.locator('#demo-form');
  const consent = form.getByRole('checkbox', { name: 'Quero receber novidades e promoções pelo WhatsApp' });
  assert.equal(await consent.isChecked(), false);
  await form.getByRole('textbox', { name: 'Nome' }).fill('Cliente Demonstração');
  await form.getByRole('textbox', { name: 'WhatsApp' }).fill('(00) 90000-0000');
  assert.equal(await form.getByText('Escreva o serviço. Por exemplo: corte e escova.', { exact: true }).count(), 1);
  await form.getByRole('button', { name: 'Enviar pedido' }).click();
  await form.getByText('Demonstração: nada foi enviado', { exact: true }).waitFor();
  record('AÇÃO', 'formulário simulado concluído');
}

await withBrowser(async (browser, baseURL) => {
  let requests = 0;
  let completed = 0;
  const failures = [];
  const base = new URL(baseURL);
  for (const variant of variants) {
    record('PÁGINA', variant);
    const pageURL = `${baseURL}${variant}.html`;
    const [direction, salon] = variant.split('-');
    const home = variant === 'index';
    const open = variant.endsWith('-aberta');
    const problems = [];
    const context = await browser.newContext({
      viewport: captureReceipt ? { width: 375, height: 844 } : { width: 390, height: 1040 },
      serviceWorkers: 'block',
    });
    const reject = (message) => {
      problems.push(message);
      record('FALHA', message);
    };
    function permitted(request) {
      const url = new URL(request.url());
      if (request.method() !== 'GET') return false;
      if (open && request.url() === cdnScript && request.resourceType() === 'script') return true;
      if (open && url.protocol === 'data:' && request.resourceType() === 'fetch') return true;
      if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return false;
      if (request.isNavigationRequest()) return request.url() === pageURL;
      const type = request.resourceType();
      return ['stylesheet', 'image', 'font'].includes(type) || (!home && type === 'script');
    }

    await context.route('**/*', async (route) => {
      if (permitted(route.request())) await route.continue();
      else await route.abort();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      reject(`WebSocket inesperado: ${socket.url()}`);
      socket.close();
    });
    context.on('request', (request) => {
      requests++;
      record('REQUISIÇÃO', request.method(), request.resourceType(), request.url());
      if (!permitted(request)) reject(`Requisição fora da lista permitida: ${request.url()}`);
    });
    context.on('response', (response) => {
      completed++;
      record('RESPOSTA', response.status(), response.url());
      if (!response.ok()) reject(`Resposta inesperada: ${response.status()} ${response.url()}`);
    });
    context.on('requestfailed', (request) => {
      reject(`Requisição falhou: ${request.url()} ${request.failure()?.errorText}`);
    });
    await context.exposeBinding('recordCspViolation', (_, event) => {
      reject(`CSP: ${event.directive} ${event.blocked} em ${event.document} (${event.source}:${event.line}:${event.column})`);
    });
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        void window.recordCspViolation({
          directive: event.effectiveDirective,
          blocked: event.blockedURI,
          document: event.documentURI,
          source: event.sourceFile,
          line: event.lineNumber,
          column: event.columnNumber,
        });
      });
    });

    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5_000);
      context.on('page', (extra) => reject(`Nova aba inesperada: ${extra.url()}`));
      page.on('pageerror', (error) => reject(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') reject(`Console: ${message.text()}`);
      });
      page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame() || frame.url().split('#')[0] !== pageURL) {
          reject(`Navegação inesperada: ${frame.url()}`);
        }
      });
      await page.goto(pageURL);
      assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex');
      const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
      assert.deepEqual(policy.split(';').map((directive) => directive.trim()), expectedCsp);
      record('CSP', policy);
      for (const exception of cspExceptions) record('EXCEÇÃO CSP', exception);
      if (home) {
        assert.equal(await page.locator('script').count(), 0, 'A home deve ser estática');
        await page.evaluate(() => document.fonts.ready);
        await decodePagePhotos(page);
        await verifyLinks(page, [...pages, 'terracota-catalogo'].map((name) => new URL(`${name}.html`, base).href));
      } else {
        await ready(page, variant);
        assert.equal(await page.locator('html').getAttribute('data-direcao'), direction);
        const loadedFonts = await page.evaluate(() =>
          [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family));
        for (const font of directionFonts[direction]) assert(loadedFonts.includes(font), `Fonte local não carregada: ${font}`);
        assert.equal(await page.locator('body#demo').count(), 1);
        assert.equal(await page.getByText(removedBanner, { exact: true }).count(), 0);
        assert(await page.locator('a[href="#demo"]').count() > 0, 'A página precisa manter os links para #demo.');
        const destinations = direction === 'terracota' && salon === 'completo'
          ? ['https://www.google.com/maps/search/?api=1&query=Campinas%2C+SP']
          : [];
        await verifyLinks(page, destinations);
        if (direction === 'terracota') {
          const visit = page.locator('#tpl-onde');
          for (const name of ['Endereço', 'Horário de atendimento', 'Contato']) {
            assert.equal(await visit.getByRole('heading', { name, exact: true }).count(), 1);
          }
          assert.equal(await visit.locator('section#tpl-contato').count(), 1);
          const schedule = await visit.locator('.salon-visit__schedule > div').evaluateAll((rows) =>
            rows.map(row => [row.querySelector('dt').textContent, row.querySelector('dd').textContent]));
          assert.deepEqual(schedule, salon === 'completo' ? [
            ['Terça a sexta', '9h às 18h'], ['Sábado', '8h às 14h'], ['Domingo e segunda', 'Fechado'],
          ] : [['Segunda a sábado', '9h às 19h']]);
          record('VISITA', variant, ...schedule.map(([day, time]) => `${day} | ${time}`));
          const map = visit.getByRole('link', { name: 'Como chegar', exact: true });
          assert.equal(await map.count(), destinations.length);
          if (destinations.length) {
            assert.equal(await map.getAttribute('href'), destinations[0]);
            assert.equal(await map.getAttribute('target'), '_blank');
            assert.equal(await map.getAttribute('rel'), 'noopener noreferrer');
            assert.equal(await map.textContent(), 'Como chegar ↗');
            record('MAPA', variant, 'abre o mapa da cidade em outra aba');
          }
          const entries = page.locator('.salon-topbar nav');
          const menuTargets = ['#tpl-booking', ...(salon === 'completo' ? ['#tpl-sobre'] : []), '#tpl-onde', '#tpl-contato'];
          for (const menu of await entries.all()) {
            assert.deepEqual(await menu.locator('a').evaluateAll(links => links.map(link => link.hash)), menuTargets);
          }
          assert.equal(await page.getByRole('link', { name: 'Ver serviços', exact: true }).getAttribute('href'), '#tpl-booking');
          const services = page.locator('.salon-services');
          const names = !open ? [] : salon === 'minimo' ? ['Ver horários de Corte masculino'] : [
            'Ver horários de Corte feminino', 'Ver horários de Escova', 'Ver horários de Hidratação',
            'Ver horários de Manicure e pedicure', 'Ver horários de Sobrancelha', 'Combinar Progressiva pelo WhatsApp',
          ];
          assert.equal(await services.getByRole('link').count(), names.length);
          for (const name of names) assert.equal(await services.getByRole('link', { name, exact: true }).count(), 1);
          record('ACESSIBILIDADE', variant, await services.ariaSnapshot());
          record('ÂNCORAS', variant, 'Ver serviços → #tpl-booking', ...menuTargets);
        }
        const teamPreview = salon === 'completo' && direction === 'pessego';
        const spaceDetail = salon === 'completo' && direction === 'terracota';
        assert.equal(await page.locator('.salon-hero__cover--secondary').count(), Number(teamPreview));
        assert.equal(await page.locator('.salon-team').count(), Number(teamPreview));
        assert.equal(await page.locator('[data-brave-slot="business-team"], [data-brave-if="business-team"]').count(), 0);
        assert.equal(await page.locator('.salon-about__photo[loading="lazy"]').count(), Number(spaceDetail));
        assert.equal(await page.locator('.salon-service img').count(), 0);
        if (teamPreview) {
          assert.equal(await page.locator('#tpl-sobre + .salon-team + #tpl-onde').count(), 1);
          assert.equal(await page.locator('.salon-team__card h3').first().textContent(), 'Marina');
          assert.equal(await page.locator('.salon-team').getByText('Prévia', { exact: true }).count(), 0);
          assert.equal(await page.locator('.salon-team > h2 + p:has(+ ul)').textContent(), 'Esta seção é uma prévia e ainda não está nas páginas dos salões.');
        }
        await decodePagePhotos(page);
        const longService = page.getByRole('link', {
          name: direction === 'terracota' ? 'Combinar Progressiva pelo WhatsApp' : 'Combinar pelo WhatsApp',
        });
        if (salon === 'completo' && open) {
          assert.equal(await longService.count(), 1);
          assert.equal(await longService.getAttribute('href'), '#demo');
          const service = await longService.locator('..').locator('h3').textContent();
          assert.equal(service, 'Progressiva');
          record('TEXTO DA DEMO', `Olá! Vim pela sua página e quero combinar um horário de ${service}.`);
        } else {
          assert.equal(await longService.count(), 0);
        }
        if (salon === 'minimo') assert.equal(await page.getByText('a partir de R$').count(), 0);
        if (open) {
          const single = salon === 'minimo';
          const selectedName = single ? 'Corte masculino' : 'Escova';
          const calendar = page.locator('#tpl-calendar');
          assert.equal(await calendar.isHidden(), !single);
          await page.locator('.salon-mobile-bar a[href="#tpl-booking"]').click();
          assert.equal(new URL(page.url()).hash, '#tpl-booking');
          assert.equal(await calendar.isHidden(), !single);
          const switchService = page.getByRole('link', { name: 'Trocar serviço' });
          const serviceLink = (name) => page.getByRole('link', {
            name: direction === 'terracota' ? `Ver horários de ${name === 'Design de sobrancelha' ? 'Sobrancelha' : name}` : `Ver horários — ${name}`,
          });
          const action = serviceLink(selectedName);
          if (single) {
            assert.equal(await action.count(), direction === 'terracota' ? 1 : 0);
            assert.equal(await switchService.count(), 0);
            assert.equal(await page.locator('.salon-booking__choice').textContent(), selectedName);
          } else {
            const target = await action.getAttribute('href');
            assert.match(target, /^#tpl-service-\d+$/);
            await action.click();
            assert.equal(new URL(page.url()).hash, target);
            assert.equal(await page.locator(target).textContent(), selectedName);
            await switchService.click();
            await page.waitForURL((url) => url.hash === '#tpl-booking');
            await calendar.waitFor({ state: 'hidden' });
            await action.click();
          }
          await page.locator('brave-booking bui-radio').first().waitFor({ timeout: 15_000 });
          await exerciseBooking(page, salon, single ? 30 : 45, destinations);
          if (!single) {
            for (const [name, minutes] of [['Hidratação', 45], ['Design de sobrancelha', 30]]) {
              await switchService.click();
              await serviceLink(name).click();
              const widget = calendar.locator('brave-booking');
              await widget.getByRole('radio').first().waitFor({ timeout: 15_000 });
              await verifyBookingDuration(widget, minutes);
              await widget.getByRole('radio').first().click();
              await widget.getByRole('button', { name: 'Continuar' }).click();
              await verifyBookingDuration(widget, minutes, true);
            }
          }
        } else {
          const panels = await page.locator('main > section').evaluateAll((sections) =>
            sections.slice(0, 2).map((section) => section.id));
          assert.deepEqual(panels, ['tpl-request', 'tpl-booking']);
          assert.equal(await page.locator('.salon-service a').count(), 0);
          await page.locator('#tpl-booking > a[href="#tpl-request"]').click();
          assert.equal(new URL(page.url()).hash, '#tpl-request');
          await page.locator('#demo-form').waitFor({ state: 'visible' });
          if (direction === 'terracota') {
            const form = page.locator('#demo-form');
            const groups = form.getByRole('group');
            assert.equal(await groups.count(), 2);
            const contact = form.getByRole('group', { name: 'Seu contato' });
            const preferences = form.getByRole('group', { name: 'O que e quando' });
            assert.deepEqual(await contact.locator('input').evaluateAll(nodes => nodes.map(node => node.name)), ['name', 'phone']);
            assert.deepEqual(await preferences.locator('input').evaluateAll(nodes => nodes.map(node => node.name)), ['service', 'day', 'period']);
            const privacy = form.getByRole('link', { name: 'Privacidade', exact: true });
            assert.equal(await privacy.textContent(), 'Privacidade');
            assert.equal(await privacy.getAttribute('href'), '#tpl-privacy');
            assert.equal(await privacy.getAttribute('target'), null);
            record('PEDIDO', variant, 'Seu contato / O que e quando / Privacidade → #tpl-privacy');
          }
          await exerciseForm(page);
        }
      }
      await page.waitForLoadState('networkidle');
    } catch (error) {
      reject(error.stack ?? String(error));
    } finally {
      await context.close();
    }
    if (problems.length) failures.push(`${variant}: ${problems.length} falha(s)`);
    else record('PASS', variant);
  }
  assert.equal(requests, completed, 'Cada requisição deve ter um resultado');
  assert.deepEqual(failures, [], 'Todas as páginas devem passar na prova de rede');
  record(`PASS ${variants.length} páginas | ${completed} requisições respondidas | 0 destinos inesperados | 0 violações de CSP`);
  await verifyMotion(browser, baseURL, 'chromium');
});
