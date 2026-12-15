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
  const root = document.documentElement;
  const booking = body.querySelector('[data-brave-booking]');
  const easing = 'cubic-bezier(.22,.75,.28,1)';
  let transition;
  let color;
  let outgoingName;
  let widgetMotion;
  let switchMotion = [];

  const status = document.createElement('p');
  status.className = 'agenda-window__status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  if (booking) panel.append(status);

  function decoration(tag, className) {
    const element = document.createElement(tag);
    element.className = className;
    element.setAttribute('aria-hidden', 'true');
    return element;
  }

  function stopSwitchMotion() {
    for (const animation of switchMotion) animation.cancel();
    switchMotion = [];
    outgoingName?.remove();
    outgoingName = undefined;
    widgetMotion = undefined;
  }

  function confirmSwitch(previousName, animate) {
    color?.cancel();
    color = header.animate([
      { backgroundColor: '#EFD9E5' },
      { backgroundColor: '#EFD9E5', offset: .1875, easing: 'ease-out' },
      { backgroundColor: '#FFFAF2' },
    ], 1600);
    status.textContent = `Serviço trocado para ${title.textContent}`;
    if (!animate) return;

    const outgoing = decoration('h2', 'agenda-window__old-title');
    outgoingName = outgoing;
    outgoing.textContent = previousName;
    title.before(outgoing);
    const exit = outgoing.animate([
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: '0 -8px' },
    ], { duration: 140, easing, fill: 'both' });
    exit.onfinish = () => outgoing.remove();
    const enter = title.animate([
      { opacity: 0, translate: '0 10px' },
      { opacity: 1, translate: '0 0' },
    ], { delay: 140, duration: 240, easing, fill: 'backwards' });

    const widget = booking.firstElementChild;
    const surface = decoration('span', 'agenda-window__booking-surface');
    booking.append(surface);
    const fade = surface.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: 'both' });
    fade.onfinish = fade.oncancel = () => surface.remove();
    widgetMotion = widget.animate([
      { opacity: .5, translate: '0 14px' },
      { opacity: 1, translate: '0 0' },
    ], { delay: 105, duration: 405, easing, fill: 'backwards' });
    switchMotion = [exit, enter, fade, widgetMotion];
  }

  const finishWidgetMotion = () => widgetMotion?.cancel();
  booking?.addEventListener('focusin', finishWidgetMotion);
  booking?.addEventListener('click', finishWidgetMotion, { capture: true });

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
      cancelMorph();
      stopSwitchMotion();
      if (card && motion.matches && isVisible(card) && typeof document.startViewTransition === 'function') {
        morphCard(link, card);
      } else {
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

  function cancelMorph() {
    if (!transition) return;
    const previous = transition;
    previous.animation.skipTransition();
    previous.cleanup();
  }

  function morphCard(link, card) {
    const source = decoration('span', 'agenda-morph__surface agenda-morph__source');
    const target = decoration('span', 'agenda-morph__surface agenda-morph__target');
    const opening = !panel.matches(':popover-open');
    if (opening) source.classList.add('agenda-morph__source--filled');
    root.classList.add('agenda-morph');
    card.classList.add('agenda-morph__card');
    card.prepend(source);
    const oldURL = setFragment(link);
    const destination = location.href;
    const request = {
      cleanup() {
        if (transition !== request) return;
        source.remove();
        target.remove();
        card.classList.remove('agenda-morph__card');
        root.classList.remove('agenda-morph');
        transition = undefined;
      },
    };
    transition = request;
    request.animation = document.startViewTransition(() => {
      if (transition !== request || location.href !== destination || trigger !== link) return;
      source.remove();
      card.classList.remove('agenda-morph__card');
      if (opening) panel.classList.add('agenda-window--morph');
      header.prepend(target);
      notifyFragment(oldURL);
    });
    const { ready, updateCallbackDone, finished } = request.animation;
    ready.catch(() => {
      if (opening && transition === request) panel.classList.remove('agenda-window--morph');
    });
    updateCallbackDone.catch(request.cleanup);
    finished.then(request.cleanup, request.cleanup);
  }

  motion.addEventListener('change', () => {
    if (!motion.matches) {
      // The browser still runs the pending update after skipping its animation.
      transition?.animation.skipTransition();
      stopSwitchMotion();
    }
  });
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'closed') return;
    cancelMorph();
    stopSwitchMotion();
    color?.cancel();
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
    panel.classList.remove('agenda-window--morph', 'agenda-window--switched');
    status.textContent = '';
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
    const switching = panel.matches(':popover-open') && card && selectedCard && card !== selectedCard;
    const previousName = title.textContent;
    if (switching) {
      stopSwitchMotion();
      panel.classList.add('agenda-window--switched');
    }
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
    if (switching) confirmSwitch(previousName, motion.matches && Boolean(transition));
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
