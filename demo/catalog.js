const section = document.querySelector('[data-service-catalog]');
const list = section.querySelector('.salon-services');
const panel = section.querySelector('#tpl-agenda');
const intro = section.querySelector('.salon-services-intro');

const normalize = (value) => value.normalize('NFD')
  .replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
const cards = [...list.children].map((card) => ({
  card,
  name: normalize(card.querySelector('h3').textContent),
  hash: card.querySelector('a').hash,
}));
const targets = new Map(cards.filter(({ hash }) => hash.startsWith('#tpl-service-'))
  .map(({ hash, card }) => [hash, card]));

const search = document.createElement('div');
search.className = 'salon-catalog__search';
const label = document.createElement('label');
label.htmlFor = 'catalog-search';
label.textContent = 'Buscar serviço';
const input = document.createElement('input');
input.type = 'search';
input.id = label.htmlFor;
input.placeholder = 'Digite o nome do serviço';
input.autocomplete = 'off';
input.spellcheck = false;
const field = document.createElement('div');
field.className = 'salon-catalog__field';
field.append(input);
const total = document.createElement('span');
total.className = 'salon-catalog__total';
const status = document.createElement('p');
status.className = 'salon-catalog__status';
status.setAttribute('role', 'status');
search.append(label, field, total, status);

const empty = document.createElement('div');
empty.className = 'salon-catalog__empty';
const emptyTitle = document.createElement('h3');
emptyTitle.textContent = 'Nenhum serviço encontrado';
const emptyHelp = document.createElement('p');
emptyHelp.textContent = 'Tente outro nome ou limpe a busca.';
const clear = document.createElement('button');
clear.type = 'button';
clear.className = 'salon-button salon-button--outline';
clear.textContent = 'Limpar busca';
empty.append(emptyTitle, emptyHelp, clear);

const pagination = document.createElement('div');
pagination.className = 'salon-catalog__pagination';
const count = document.createElement('p');
const more = document.createElement('button');
more.type = 'button';
more.className = 'salon-button salon-button--outline';
more.textContent = 'Mostrar mais serviços';
pagination.append(count, more);

const pageSize = 10;
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const cardAnimations = new Map();
let limit = pageSize;
let linkedCard;
let closingCard;
const matching = () => {
  const query = normalize(input.value);
  return cards.filter(({ name }) => name.includes(query));
};

function cancelCardAnimations() {
  for (const animation of cardAnimations.values()) animation.cancel();
  cardAnimations.clear();
}

motion.addEventListener('change', () => {
  if (!motion.matches) cancelCardAnimations();
});

function animateCards(before, shown) {
  const styles = getComputedStyle(list);
  const duration = Number(styles.getPropertyValue('--catalog-move-ms'));
  const enterDuration = Number(styles.getPropertyValue('--catalog-enter-ms'));
  const stagger = Number(styles.getPropertyValue('--catalog-stagger-ms'));
  const distance = styles.getPropertyValue('--catalog-enter-distance').trim();
  const easing = styles.getPropertyValue('--catalog-motion-easing').trim();
  if (!duration || !enterDuration || !distance || !easing) return;

  // Read every new position before starting animations that can change those positions.
  const positions = shown.map(({ card }) => [card, card.getBoundingClientRect()]);
  let entering = 0;
  for (const [card, position] of positions) {
    const previous = before.get(card);
    const x = previous ? previous.left - position.left : 0;
    const y = previous ? previous.top - position.top : 0;
    if (previous && Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    const animation = previous
      ? card.animate([{ translate: `${x}px ${y}px` }, { translate: 'none' }], { duration, easing })
      : card.animate([{ opacity: 0, translate: `0 ${distance}` }, { opacity: 1, translate: 'none' }], {
        duration: enterDuration, easing, delay: entering++ * stagger, fill: 'backwards',
      });
    cardAnimations.set(card, animation);
    animation.onfinish = () => cardAnimations.delete(card);
  }
}

function render(animate = false) {
  const before = animate && motion.matches && typeof list.animate === 'function'
    ? new Map(cards.filter(({ card }) => !card.hidden).map(({ card }) => [card, card.getBoundingClientRect()]))
    : null;
  cancelCardAnimations();
  const found = matching();
  const shown = found.slice(0, limit);
  const visible = new Set(shown.map(({ card }) => card));
  if (linkedCard) visible.add(linkedCard);
  for (const { card } of cards) card.hidden = !visible.has(card);
  total.textContent = found.length === 1 ? '1 serviço' : `${found.length} serviços`;
  count.textContent = `${shown.length} de ${found.length} serviços`;
  empty.hidden = visible.size > 0;
  pagination.hidden = shown.length >= found.length;
  if (before) animateCards(before, shown);
  return found.length;
}

function searchUpdated() {
  limit = pageSize;
  linkedCard = undefined;
  const found = render(true);
  status.textContent = found === 0 ? 'Nenhum serviço encontrado'
    : found === 1 ? '1 serviço encontrado' : `${found} serviços encontrados`;
}

function revealFragment() {
  const target = targets.get(location.hash);
  if (!target) return;
  const visible = matching().slice(0, limit).some(({ card }) => card === target);
  linkedCard = visible ? undefined : target;
  render();
}

input.addEventListener('input', searchUpdated);
clear.addEventListener('click', () => {
  input.value = '';
  searchUpdated();
  input.focus();
});
more.addEventListener('click', () => {
  const before = limit;
  const found = matching();
  limit += pageSize;
  render(true);
  const added = Math.min(pageSize, found.length - before);
  status.textContent = added === 1 ? 'Mais 1 serviço exibido' : `Mais ${added} serviços exibidos`;
  const first = found[before].card;
  first.tabIndex = -1;
  first.focus();
});
window.addEventListener('hashchange', revealFragment);

panel.addEventListener('beforetoggle', (event) => {
  if (event.newState !== 'closed') return;
  closingCard = list.querySelector('[data-agenda-selected]');
  linkedCard = undefined;
  render();
});
panel.addEventListener('toggle', (event) => {
  if (event.newState !== 'closed') return;
  const card = closingCard;
  // Let the agenda return focus to its own trigger whenever that card is still visible.
  requestAnimationFrame(() => {
    if (card?.hidden && location.hash !== '#tpl-booking' && !panel.matches(':popover-open')) input.focus();
  });
});

intro.replaceWith(search);
list.after(empty, pagination);
render();
revealFragment();
