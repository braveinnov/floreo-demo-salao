export function setupAgenda(panel, accepts, onFragment = () => {}) {
  if (typeof panel?.showPopover !== 'function') return;

  const header = panel.querySelector('.agenda-window__header');
  const title = header.querySelector('h2');
  const details = title.nextElementSibling;
  const list = document.querySelector('#tpl-booking');
  const body = panel.querySelector('.agenda-window__body');
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const isVisible = (card) => {
    const { top, bottom, left, right } = card.getBoundingClientRect();
    return bottom > 0 && top < innerHeight && right > 0 && left < innerWidth;
  };
  let trigger;
  let selectedCard;
  let returnToList = false;
  let transition;

  panel.dataset.enhanced = '';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', title.id);

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (link.hasAttribute('data-agenda-switch')) {
      if (!panel.contains(link)) return;
      event.preventDefault();
      returnToList = true;
      panel.hidePopover();
    } else if (accepts(link.hash)) {
      event.preventDefault();
      if (link.hash === location.hash) {
        trigger = link;
        return;
      }
      const card = link.closest('.salon-service');
      if (!transition && card && motion.matches && isVisible(card) &&
          typeof document.startViewTransition === 'function' && !panel.matches(':popover-open')) {
        morphCard(link, card);
      } else {
        transition?.skipTransition();
        notifyFragment(setFragment(link));
      }
    }
  });

  function setFragment(link) {
    trigger = link;
    // Keep a real fragment history entry without the browser scrolling to the fallback target.
    const oldURL = location.href;
    history.pushState(null, '', link.hash);
    return oldURL;
  }

  function notifyFragment(oldURL) {
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }));
  }

  function morphCard(link, card) {
    const root = document.documentElement;
    const source = document.createElement('span');
    const target = document.createElement('span');
    source.className = 'agenda-morph__surface agenda-morph__source';
    target.className = 'agenda-morph__surface agenda-morph__target';
    source.setAttribute('aria-hidden', 'true');
    target.setAttribute('aria-hidden', 'true');
    root.classList.add('agenda-morph');
    card.classList.add('agenda-morph__card');
    card.prepend(source);
    const oldURL = setFragment(link);
    const destination = location.href;
    const current = document.startViewTransition(() => {
      source.remove();
      card.classList.remove('agenda-morph__card');
      // Another navigation may have arrived while the browser captured the card.
      if (location.href !== destination || trigger !== link) return;
      panel.classList.add('agenda-window--morph');
      header.prepend(target);
      notifyFragment(oldURL);
    });
    transition = current;
    const cleanup = () => {
      source.remove();
      card.classList.remove('agenda-morph__card');
      target.remove();
      root.classList.remove('agenda-morph');
      transition = undefined;
    };
    current.ready.catch(() => panel.classList.remove('agenda-window--morph'));
    current.finished.then(cleanup, cleanup);
  }

  motion.addEventListener('change', () => {
    if (!motion.matches) transition?.skipTransition();
  });
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') transition?.skipTransition();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.repeat || !panel.matches(':popover-open')) return;
    // The booking widget handles Escape itself while its day selector is expanded.
    if (event.composedPath().some((node) => node.localName === 'bui-select' && node.open)) return;
    event.preventDefault();
    panel.hidePopover();
  }, { capture: true });

  panel.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    panel.classList.remove('agenda-window--morph');
    if (returnToList || accepts(location.hash)) {
      const fragment = returnToList ? '#tpl-booking' : '';
      history.replaceState(history.state, '', location.pathname + location.search + fragment);
    }
    selectedCard?.removeAttribute('data-agenda-selected');
    selectedCard = undefined;
    const destination = returnToList ? list : trigger;
    destination?.focus({ preventScroll: true });
    if (returnToList) list.scrollIntoView({ block: 'nearest' });
    returnToList = false;
    trigger = undefined;
  });

  function open() {
    const fragment = location.hash;
    if (!accepts(fragment)) return;
    if (trigger?.hash !== fragment) {
      trigger = [...document.links].find((link) => link.getAttribute('href') === fragment);
    }
    const card = trigger?.closest('.salon-service');
    if (card) {
      selectedCard?.removeAttribute('data-agenda-selected');
      selectedCard = card;
      selectedCard.dataset.agendaSelected = '';
      title.textContent = card.querySelector('h3').textContent;
      details.textContent = card.querySelector('p').textContent;
    }
    const left = window.scrollX;
    const top = window.scrollY;
    onFragment();
    if (!panel.matches(':popover-open')) panel.showPopover();
    body.scrollTop = 0;
    title.focus({ preventScroll: true });
    if (window.scrollX !== left || window.scrollY !== top) {
      window.scrollTo({ left, top, behavior: 'instant' });
    }
  }

  window.addEventListener('hashchange', open);
  open();
  return true;
}
