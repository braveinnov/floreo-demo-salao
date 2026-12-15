export function setupAgenda(panel, accepts, onFragment = () => {}) {
  if (typeof panel?.showPopover !== 'function') return;

  const title = panel.querySelector('.agenda-window__header h2');
  const details = title.nextElementSibling;
  const list = document.querySelector('#tpl-booking');
  const body = panel.querySelector('.agenda-window__body');
  let trigger;
  let selectedCard;
  let returnToList = false;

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
      trigger = link;
      if (link.hash === location.hash) return;
      // Keep a real fragment history entry without the browser scrolling to the fallback target.
      const oldURL = location.href;
      history.pushState(null, '', link.hash);
      window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }));
    }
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
