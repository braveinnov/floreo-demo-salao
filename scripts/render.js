import { defaultTreeAdapter as tree, parseFragment, serialize } from 'parse5';

const widgetScript = 'https://cdn.braveinnov.com/brave-platform-ui-webcomponents/2.8.5/brave-booking.iife.js';
const csp = [
  "default-src 'self'",
  `script-src 'self' ${widgetScript}`,
  "style-src-attr 'unsafe-inline'",
  'connect-src data:',
  "form-action 'none'",
  "img-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');
const bundle = `<script defer src="${widgetScript}" integrity="sha256-KcBw4/7SuTAGaxdRLFgN7bUVsTrHPNEk1gi6Hck2Z6o=" crossorigin="anonymous"></script>`;
const networkLabels = new Map([
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
  ['tiktok', 'TikTok'],
  ['site', 'Site'],
]);
const localImage = /^[a-z0-9-]+\.(?:webp|png)$/;
export const directions = [
  { slug: 'terracota', label: 'Terracota' },
  { slug: 'pessego', label: 'Pêssego' },
];
const integerBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function validateSalon(salon) {
  if (!salon.name || !salon.city || !/^\(00\) 9\d{4}-\d{4}$/.test(salon.whatsapp)) {
    throw new Error(`${salon.slug}: nome, cidade e WhatsApp fictício são obrigatórios.`);
  }
  const services = salon.services;
  if (!Array.isArray(services) || services.length < 1 || services.length > 30 ||
      new Set(services.map(({ id }) => id)).size !== services.length ||
      services.some(({ id, name, durationMinutes, priceFromCents }) =>
        typeof id !== 'string' || !id.trim() ||
        typeof name !== 'string' || !name.trim() || [...name].length > 80 ||
        !integerBetween(durationMinutes, 5, 600) ||
        (priceFromCents !== undefined && !integerBetween(priceFromCents, 0, 10_000_000)))) {
    throw new Error(`${salon.slug}: lista de serviços inválida.`);
  }
  if (!integerBetween(salon.appointmentMinutes, 5, 600) || !salon.hours?.some(({ start }) => start !== undefined)) {
    throw new Error(`${salon.slug}: duração ou expediente da agenda inválido.`);
  }
  if (salon.socials?.some(({ network, href }) => !networkLabels.has(network) || new URL(href).protocol !== 'https:')) {
    throw new Error(`${salon.slug}: rede social inválida.`);
  }
  if (salon.coverSecondary !== undefined && (!salon.cover || !localImage.test(salon.coverSecondary))) {
    throw new Error(`${salon.slug}: segunda capa inválida.`);
  }
  if (salon.aboutImage !== undefined && (!salon.about || !localImage.test(salon.aboutImage))) {
    throw new Error(`${salon.slug}: imagem do espaço inválida.`);
  }
  if (salon.team !== undefined && (!Array.isArray(salon.team) || salon.team.some(({ name, specialty, bio, portrait }) =>
    [name, specialty, bio].some((value) => typeof value !== 'string' || !value.trim()) ||
    (portrait !== undefined && (typeof portrait !== 'string' || !localImage.test(portrait)))))) {
    throw new Error(`${salon.slug}: dados da prévia de equipe inválidos.`);
  }
}

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const attr = (node, name) => node.attrs?.find((entry) => entry.name === name)?.value;
const setAttr = (node, name, value) => {
  node.attrs = node.attrs.filter((entry) => entry.name !== name);
  node.attrs.push({ name, value });
};

function appendMarkup(node, markup) {
  for (const child of [...parseFragment(markup).childNodes]) {
    tree.appendChild(node, child);
  }
}

function duration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const remainder = minutes % 60;
  return `${Math.floor(minutes / 60)} h${remainder ? ` ${remainder}` : ''}`;
}

function price(cents) {
  const amount = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
  return `a partir de R$ ${amount}`;
}

function serviceList(services, open, terracota) {
  return services.map(({ id, name, durationMinutes, priceFromCents, long, targetId }) => {
    const details = [duration(durationMinutes)];
    if (priceFromCents !== undefined) details.push(price(priceFromCents));
    const label = long ? (terracota ? 'Pelo WhatsApp' : 'Combinar pelo WhatsApp') : 'Ver horários';
    const serviceName = terracota && id === 'design-sobrancelha' ? 'Sobrancelha' : name;
    const accessibleLabel = terracota
      ? long ? `Combinar ${name} pelo WhatsApp` : `Ver horários de ${serviceName}`
      : `${label} — ${name}`;
    const arrow = terracota && long ? '↗' : '→';
    const href = long ? '#demo' : `#${targetId}`;
    const action = open
      ? `<a class="salon-service__action" href="${href}" aria-label="${escape(accessibleLabel)}">${label}<span class="salon-service__arrow" aria-hidden="true">${arrow}</span></a>`
      : '';
    return `<li class="salon-service" data-service="${escape(id)}">
      <div class="salon-service__details">
        <h3>${escape(name)}</h3>
        <p>${escape(details.join(' · '))}</p>
      </div>
      ${action}
    </li>`;
  }).join('');
}

function renderForm({ fields }, terracota) {
  const control = ({ id, type, required, label }) => {
    const name = escape(id);
    const inputType = { text: 'text', phone: 'tel', consent: 'checkbox' }[type];
    if (!inputType) throw new Error(`Tipo de campo desconhecido no formulário: ${type}`);
    const autocomplete = type === 'phone' ? 'tel' : id === 'name' ? 'name' : 'off';
    const help = id === 'service' ? ' aria-describedby="demo-form-service-help"' : '';
    const input = `<input name="${name}" type="${inputType}" autocomplete="${autocomplete}"${help}${required ? ' required' : ''}>`;
    if (type === 'consent') {
      return `<label class="demo-form__consent">${input}<span>${escape(label)}</span></label>`;
    }
    const field = `<label class="demo-form__field"><span>${escape(label)}${required ? ' *' : ''}</span>${input}</label>`;
    return help
      ? `<div class="demo-form__field--wide">${field}<small class="demo-form__help" id="demo-form-service-help">Escreva o serviço. Por exemplo: corte e escova.</small></div>`
      : field;
  };
  const contact = ({ id }) => id === 'name' || id === 'phone';
  const preference = (field) => !contact(field) && field.type !== 'consent';
  const controls = terracota ? `
      <fieldset class="demo-form__group demo-form__group--contact">
        <legend>Seu contato</legend>
        <div class="demo-form__group-fields">${fields.filter(contact).map(control).join('')}</div>
      </fieldset>
      <fieldset class="demo-form__group demo-form__group--preference">
        <legend>O que e quando</legend>
        <div class="demo-form__group-fields">${fields.filter(preference).map(control).join('')}</div>
      </fieldset>
      ${fields.filter(({ type }) => type === 'consent').map(control).join('')}` : fields.map(control).join('');
  return `<form class="demo-form" id="demo-form" action="./demo/pedido" method="post">
    <div class="demo-form__fields">${controls}</div>
    <button class="salon-button" type="submit">Enviar pedido</button>
    <p class="demo-form__status" role="status"></p>
  </form>`;
}

function renderDemoTeam(team) {
  const cards = team.map(({ name, specialty, bio, portrait }) => {
    const initials = name.trim().split(/\s+/u).slice(0, 2).map((word) => [...word][0]).join('').toLocaleUpperCase('pt-BR');
    const photo = portrait
      ? `<img class="salon-team__portrait" src="./assets/${escape(portrait)}" alt="" loading="lazy" width="448" height="560">`
      : `<span class="salon-team__portrait" aria-hidden="true">${escape(initials)}</span>`;
    return `<li class="salon-team__card">
      ${photo}
      <div>
        <h3>${escape(name)}</h3>
        <p class="salon-team__specialty">${escape(specialty)}</p>
        <p>${escape(bio)}</p>
      </div>
    </li>`;
  }).join('');
  return `<section class="salon-section salon-team">
    <h2>Quem vai te atender</h2>
    <p>Esta seção é uma prévia e ainda não está nas páginas dos salões.</p>
    <ul class="salon-team__list">${cards}</ul>
  </section>`;
}

function renderVisitHours(hours) {
  const rows = hours.map(({ label }) => {
    const [day, schedule = ''] = label.split(/, (?:das )?/u, 2);
    const time = schedule.toLocaleLowerCase('pt-BR') === 'fechado' ? 'Fechado' : schedule;
    return `<div><dt>${escape(day)}</dt><dd>${escape(time)}</dd></div>`;
  }).join('');
  return `<dl class="salon-visit__schedule">${rows}</dl>`;
}

function groupTerracotaVisit(main) {
  const visit = main.childNodes.find((node) => attr(node, 'id') === 'tpl-onde');
  const contact = main.childNodes.find((node) => attr(node, 'id') === 'tpl-contato');
  const layout = visit.childNodes.find((node) => attr(node, 'class') === 'salon-location');
  const [address, hours] = layout.childNodes.filter((node) => node.tagName === 'div');
  setAttr(address, 'class', 'salon-visit__address');
  setAttr(hours, 'class', 'salon-visit__hours');
  const [addressTitle] = parseFragment('<h3>Endereço</h3>').childNodes;
  tree.insertBefore(address, addressTitle, address.childNodes[0]);

  const title = contact.childNodes.find((node) => node.tagName === 'h2');
  title.tagName = title.nodeName = 'h3';
  setAttr(contact, 'class', 'salon-visit__contact');
  tree.detachNode(contact);
  tree.appendChild(layout, contact);
}

function wrapAgenda(node, open, salonName) {
  const id = open ? 'tpl-agenda' : 'tpl-request';
  const title = open ? '' : 'Peça seu horário';
  const details = open ? '' : escape(salonName);
  const closeLabel = open ? 'Fechar agendamento' : 'Fechar pedido';
  const children = [...node.childNodes];
  const fallbackHeader = children.find((child) => open
    ? attr(child, 'class') === 'salon-booking__summary'
    : child.tagName === 'h2');
  setAttr(fallbackHeader, 'data-agenda-fallback', '');
  setAttr(node, 'id', id);
  setAttr(node, 'class', attr(node, 'class') + ' agenda-window');
  setAttr(node, 'popover', 'manual');
  appendMarkup(node, `<header class="agenda-window__header">
    <div>
      <h2 id="${id}-title" tabindex="-1">${title}</h2>
      <p>${details}</p>
    </div>
    <div class="agenda-window__actions">
      ${open ? '<a href="#tpl-booking" data-agenda-switch>Trocar serviço</a>' : ''}
      <button type="button" popovertarget="${id}" popovertargetaction="hide" aria-label="${closeLabel}">
        <span aria-hidden="true">×</span>
      </button>
    </div>
  </header><div class="agenda-window__body"></div>`);
  const body = node.childNodes.at(-1);
  for (const child of children) {
    if (child === fallbackHeader) continue;
    tree.detachNode(child);
    tree.appendChild(body, child);
  }
}

function fillModel(model, form, salon, open, direction) {
  const fragment = parseFragment(model);
  const terracota = direction.slug === 'terracota';
  const agenda = terracota && salon.slug === 'completo';
  const services = salon.services.map((service, index) => ({
    ...service,
    long: service.durationMinutes > salon.appointmentMinutes,
    targetId: `tpl-service-${index + 1}`,
  }));
  const slots = {
    'business-name': salon.name,
    'business-city': salon.city,
    'business-cover': salon.cover,
    'business-cover-secondary': direction.slug === 'pessego' && salon.coverSecondary,
    'business-logo': salon.logo,
    'business-about': salon.about,
    'business-address': salon.address,
    'business-directions': salon.address,
    'business-hours': salon.hours?.map(({ label }) => label).join('\n'),
    'business-whatsapp': salon.whatsapp,
    'business-socials': salon.socials?.length && salon.socials,
    'business-services': services.length && services,
  };
  const conditions = { ...slots, 'booking-open': open, 'booking-closed': !open };

  function fill(node) {
    const condition = attr(node, 'data-brave-if');
    if (condition) {
      if (!Object.hasOwn(conditions, condition)) throw new Error(`Condição desconhecida: ${condition}`);
      if (!conditions[condition]) {
        tree.detachNode(node);
        return;
      }
    }

    const slot = attr(node, 'data-brave-slot');
    if (slot) {
      if (!Object.hasOwn(slots, slot) || !slots[slot]) throw new Error(`Slot desconhecido ou sem valor: ${slot}`);
      if (node.childNodes?.length) throw new Error(`O slot ${slot} deve começar vazio.`);
      const value = slots[slot];
      if (node.tagName === 'img') {
        if (!localImage.test(value)) throw new Error(`Imagem inválida: ${value}`);
        setAttr(node, 'src', `./assets/${value}`);
        setAttr(node, 'alt', slot === 'business-cover' ? 'Interior ilustrativo do Estúdio Maré Mansa' : '');
      } else if (node.tagName === 'a') {
        if (terracota && slot === 'business-directions') {
          const map = new URL('https://www.google.com/maps/search/');
          map.search = new URLSearchParams({ api: '1', query: salon.city.replace(' — ', ', ') });
          setAttr(node, 'href', map.href);
          setAttr(node, 'target', '_blank');
          setAttr(node, 'rel', 'noopener noreferrer');
          setAttr(node, 'class', 'salon-button salon-button--outline salon-visit__map');
          tree.insertText(node, attr(node, 'aria-label') + ' ');
          appendMarkup(node, '<span aria-hidden="true">↗</span>');
        } else {
          setAttr(node, 'href', '#demo');
          tree.insertText(node, attr(node, 'aria-label'));
        }
      } else if (terracota && slot === 'business-hours') {
        const [schedule] = parseFragment(renderVisitHours(salon.hours)).childNodes;
        tree.insertBefore(node.parentNode, schedule, node);
        tree.detachNode(node);
      } else if (slot === 'business-services') {
        appendMarkup(node, serviceList(value, open, terracota));
      } else if (slot === 'business-socials') {
        appendMarkup(node, value.map(({ network }) => `<li><a href="#demo">${networkLabels.get(network)}</a></li>`).join(''));
      } else {
        tree.insertText(node, value);
        if (slot === 'business-about' && direction.slug === 'terracota' && salon.aboutImage) {
          appendMarkup(node.parentNode, `<img class="salon-about__photo" src="./assets/${escape(salon.aboutImage)}" alt="Bancada e espelho do espaço ilustrado, com luz natural" loading="lazy" width="900" height="600">`);
        }
      }
      return;
    }

    if (attr(node, 'class') === 'salon-booking__choices') {
      const choices = services.filter(({ long }) => !long).map(({ name, targetId }) =>
        `<p class="salon-booking__choice" id="${targetId}" tabindex="-1">${escape(name)}</p>`);
      appendMarkup(node, choices.join(''));
      return;
    }
    if (attr(node, 'data-brave-form') !== undefined) {
      appendMarkup(node, renderForm(form, terracota));
      return;
    }
    if (attr(node, 'data-brave-booking') !== undefined) {
      appendMarkup(node.parentNode, '<p class="salon-booking__status" role="status"></p>');
      setAttr(node, 'data-demo-booking', JSON.stringify({
        salonName: salon.name,
        calendarId: `demo-${salon.slug}`,
        formId: `demo-${salon.slug}`,
        serviceMinutes: Object.fromEntries(services.filter(({ long }) => !long)
          .map(({ targetId, durationMinutes }) => [targetId, durationMinutes])),
        defaultService: services.length === 1 ? services[0].targetId : undefined,
        hours: salon.hours.map(({ days, start, end }) => ({ days, start, end })),
      }));
    }
    for (const child of [...(node.childNodes ?? [])]) fill(child);
    if (salon.catalog && services.length > 8 && attr(node, 'id') === 'tpl-booking') {
      setAttr(node, 'data-service-catalog', '');
    }
    if (terracota && open && attr(node, 'class') === 'salon-services-intro') {
      tree.detachNode(node.childNodes[0]);
      tree.insertText(node, 'Escolha um serviço para ver os horários livres na agenda do salão.');
    }
    if (terracota && attr(node, 'class') === 'salon-hero__content') {
      if (!open && salon.cover) appendMarkup(node, '<a class="salon-button salon-button--hero" href="#tpl-request">Pedir horário</a>');
      appendMarkup(node, '<a class="salon-hero__services" href="#tpl-booking">Ver serviços <span aria-hidden="true">↓</span></a>');
    }
    if (terracota && attr(node, 'id') === 'tpl-request') {
      const container = node.childNodes.find((child) => attr(child, 'data-brave-form') !== undefined);
      const note = node.childNodes.find((child) => attr(child, 'class') === 'salon-form-note');
      tree.detachNode(note);
      tree.appendChild(container.childNodes.find((child) => child.tagName === 'form'), note);
      if (agenda) wrapAgenda(node, false, salon.name);
    }
    if (agenda && attr(node, 'class') === 'salon-booking') wrapAgenda(node, true, salon.name);
  }

  fill(fragment);
  const main = fragment.childNodes.find((node) => node.tagName === 'main');
  if (terracota) groupTerracotaVisit(main);
  if (direction.slug === 'pessego' && salon.team?.length) {
    const location = main.childNodes.find((node) => attr(node, 'id') === 'tpl-onde');
    const [teamSection] = parseFragment(renderDemoTeam(salon.team)).childNodes;
    tree.insertBefore(main, teamSection, location);
  }
  return serialize(fragment);
}

function document({ title, theme = 'minimo', direction, body, scripts = '', stylesheet = 'pagina.css', agenda = false }) {
  const directionAttribute = direction ? ` data-direcao="${escape(direction.slug)}"` : '';
  const themeSheet = direction ? `tema-${escape(direction.slug)}.css` : 'tema-salao.css';
  const directionStylesheet = direction ? `<link rel="stylesheet" href="./assets/layout-${escape(direction.slug)}.css">` : '';
  return `<!doctype html>
<html lang="pt-BR" data-salao="${escape(theme)}"${directionAttribute}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1${agenda ? ', viewport-fit=cover' : ''}">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="robots" content="noindex">
  <title>${escape(title)}</title>
  <link rel="stylesheet" href="./assets/${themeSheet}">
  <link rel="stylesheet" href="./assets/${stylesheet}">
  ${directionStylesheet}
  ${scripts}
</head>
<body${direction ? ' id="demo"' : ''}>
  ${body}
</body>
</html>
`;
}

export function salonPage(model, form, salon, state, direction) {
  const open = state === 'aberta';
  const agenda = direction.slug === 'terracota' && salon.slug === 'completo';
  const motion = agenda ? '\n  <script type="module" src="./demo/motion.js"></script>' : '';
  const catalogAssets = salon.catalog && salon.services.length > 8
    ? `<link rel="stylesheet" href="./assets/catalogo-terracota.css">
  <script type="module" src="./demo/catalog.js"></script>
  `
    : '';
  return document({
    title: `${salon.name} · ${direction.label}`,
    theme: salon.slug,
    direction,
    body: fillModel(model, form, salon, open, direction),
    agenda,
    scripts: open ? `${catalogAssets}${bundle}\n  <script type="module" src="./demo/booking.js"></script>${motion}`
      : `<script type="module" src="./demo/form.js"></script>${motion}`,
  });
}

const homeSalons = {
  completo: {
    id: 'mare-mansa',
    shortName: 'Maré Mansa',
    description: 'Uma página com fotos e vários serviços.',
    times: ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00'],
  },
  minimo: {
    id: 'navalha-mansa',
    shortName: 'Navalha Mansa',
    description: 'Uma página direta, com um só serviço e sem foto no topo.',
    times: ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'],
  },
};

const homeDirections = {
  terracota: 'Tons terrosos e títulos clássicos',
  pessego: 'Cores suaves e títulos marcantes',
};

const homeCoverSizes = {
  'terracota-completo': [832, 393],
  'pessego-completo': [832, 392],
  'terracota-minimo': [704, 332],
  'pessego-minimo': [696, 328],
};

function homeCard(salon, direction) {
  const { times } = homeSalons[salon.slug];
  const page = `${direction.slug}-${salon.slug}`;
  const [width, height] = homeCoverSizes[page];
  const name = escape(`${salon.name} · ${direction.label}`);
  return `<article class="home-card home-card--${direction.slug}">
    <img src="./assets/home-${page}.webp" alt="" width="${width}" height="${height}" loading="lazy">
    <div>
      <h3>${escape(direction.label)}</h3>
      <p>${homeDirections[direction.slug]}</p>
    </div>
    <div class="home-previews" aria-hidden="true">
      <div class="home-times">${times.map((time) => `<span>${time}</span>`).join('')}</div>
      <div class="home-form-preview">
        <span>Nome *</span>
        <span class="home-field"></span>
        <span>WhatsApp *</span>
        <span class="home-field"></span>
      </div>
    </div>
    <div class="home-actions">
      <a class="home-action home-action--primary" href="./${page}-aberta.html" aria-label="Agenda aberta · ${name}">Agenda aberta</a>
      <a class="home-action home-action--outline" href="./${page}-fechada.html" aria-label="Agenda fechada · ${name}">Agenda fechada</a>
    </div>${page === 'terracota-completo' ? '\n    <a class="home-action home-action--outline" href="./terracota-catalogo.html">Catálogo com 30 serviços</a>' : ''}
  </article>`;
}

export function indexPage(salons) {
  const studio = salons.find(({ slug }) => slug === 'completo');
  const menu = salons.map(({ slug }) => {
    const { id, shortName } = homeSalons[slug];
    return `<a href="#${id}">${shortName} <span aria-hidden="true">↓</span></a>`;
  }).join('\n');
  const rows = salons.map((salon) => {
    const { id, description } = homeSalons[salon.slug];
    return `<section class="home-salon" data-salao="${salon.slug}" aria-labelledby="${id}">
      <div>
        <h2 id="${id}" tabindex="-1">${escape(salon.name)}</h2>
        <p class="home-city">${escape(salon.city.replace(' — ', ', '))}</p>
        <p>${description}</p>
      </div>
      <div class="home-cards">
        ${directions.map((direction) => homeCard(salon, direction)).join('\n')}
      </div>
    </section>`;
  }).join('\n');

  return document({
    title: 'Demo de agendamento',
    stylesheet: 'home.css',
    body: `<div class="home-top">
      <header class="home-header">
        <div class="home-shell">
          <span class="home-brand">Floreo</span>
          <nav class="home-nav home-wide-nav" aria-label="Salões">${menu}</nav>
          <details class="home-menu">
            <summary>Menu <span aria-hidden="true">⌄</span></summary>
            <nav class="home-nav" aria-label="Salões">${menu}</nav>
          </details>
        </div>
      </header>
      <div class="home-shell home-hero">
        <div>
          <p class="home-label">Demo de agendamento</p>
          <h1>O site do seu salão, na prática</h1>
          <p>Conheça dois salões, cada um em dois estilos de página, com a agenda aberta e com a agenda fechada.</p>
        </div>
        <figure>
          <img src="./assets/${escape(studio.cover)}" alt="" width="1376" height="768">
          <figcaption>${escape(studio.name)}</figcaption>
        </figure>
      </div>
    </div>
    <main class="home-shell">
      <dl class="home-guide">
        <div>
          <dt>Agenda aberta</dt>
          <dd>Escolha um horário livre. O salão confirma.</dd>
        </div>
        <div>
          <dt>Agenda fechada</dt>
          <dd>Envie o pedido. O salão responde pelo WhatsApp.</dd>
        </div>
      </dl>
      <div class="home-salons">
        ${rows}
      </div>
    </main>`,
  });
}
