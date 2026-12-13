import { apiBaseUrl, createMockBookingTransport } from './mock.js';

const mount = document.querySelector('[data-brave-booking]');
const { salonName, calendarId, formId, appointmentMinutes, hours } = JSON.parse(mount.dataset.demoBooking);
const privacyUrl = '#tpl-privacy';

function showBooking() {
  if (!mount.hidden || location.hash !== `#${mount.id}`) return;
  mount.hidden = false;
  mount.scrollIntoView({ block: 'start' });
  mount.focus({ preventScroll: true });
}

window.addEventListener('hashchange', showBooking);
showBooking();

await Promise.all([customElements.whenDefined('brave-booking'), document.fonts.ready]);

const widget = document.createElement('brave-booking');
Object.assign(widget, {
  apiBaseUrl,
  calendarId,
  formId,
  salonName,
  privacyUrl,
  transport: createMockBookingTransport({ salonName, calendarId, formId, appointmentMinutes, hours }),
});

// The default widget opens its privacy link in a new tab. This demo keeps it in the current document.
widget.addEventListener('click', (event) => {
  const link = event.composedPath().find((node) => node instanceof HTMLAnchorElement);
  if (link?.href !== new URL(privacyUrl, document.baseURI).href) return;
  event.preventDefault();
  location.hash = privacyUrl;
}, { capture: true });
mount.append(widget);
