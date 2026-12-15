import { setupAgenda } from './agenda.js';
import { apiBaseUrl, createMockBookingTransport } from './mock.js';

const mount = document.querySelector('[data-brave-booking]');
const { salonName, calendarId, formId, serviceMinutes, defaultService, hours } = JSON.parse(mount.dataset.demoBooking);
const privacyUrl = '#tpl-privacy';
const bookingStatus = mount.nextElementSibling;
let activeService;

await Promise.all([customElements.whenDefined('brave-booking'), document.fonts.ready]);

function showService() {
  const service = defaultService ?? location.hash.slice(1);
  if (service === activeService || !Object.hasOwn(serviceMinutes, service)) return;

  activeService = service;
  bookingStatus.textContent = '';
  const widget = document.createElement('brave-booking');
  Object.assign(widget, {
    apiBaseUrl,
    calendarId,
    formId,
    salonName,
    privacyUrl,
    transport: createMockBookingTransport({
      salonName,
      calendarId,
      formId,
      appointmentMinutes: serviceMinutes[service],
      hours,
      onAccepted() {
        if (widget.isConnected) bookingStatus.textContent = 'Demonstração: nada foi enviado';
      },
    }),
  });

  // The default widget opens its privacy link in a new tab. This demo keeps it in the current document.
  widget.addEventListener('click', (event) => {
    const link = event.composedPath().find((node) => node instanceof HTMLAnchorElement);
    if (link?.href !== new URL(privacyUrl, document.baseURI).href) return;
    event.preventDefault();
    location.hash = privacyUrl;
  }, { capture: true });
  mount.replaceChildren(widget);
}

const enhanced = setupAgenda(mount.closest('.agenda-window'),
  (fragment) => Object.hasOwn(serviceMinutes, fragment.slice(1)), showService);
if (!enhanced) {
  window.addEventListener('hashchange', showService);
  showService();
}
