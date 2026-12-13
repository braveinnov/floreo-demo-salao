export const apiBaseUrl = 'https://salao-demo.example.test';

const timeZone = 'America/Sao_Paulo';
const dayMs = 86_400_000;
const minuteMs = 60_000;
const leadMinutes = 240;
const windowDays = 90;
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const localOffset = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' });

function availability({ calendarId, appointmentMinutes, hours }, url, now) {
  const from = url.searchParams.get('from') ?? '';
  const start = Date.parse(`${from}T00:00:00Z`);
  const days = Number(url.searchParams.get('days'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !Number.isFinite(start) ||
      new Date(start).toISOString().slice(0, 10) !== from || !Number.isInteger(days) || days < 1) {
    return new Response(null, { status: 400 });
  }
  const today = Date.parse(`${localDay.format(now)}T00:00:00Z`);
  const earliest = now.getTime() + leadMinutes * minuteMs;
  const end = Math.min(start + Math.min(days, 31) * dayMs, today + windowDays * dayMs);
  const duration = appointmentMinutes * minuteMs;
  const times = [];
  for (let day = Math.max(start, today); day < end; day += dayMs) {
    const date = new Date(day);
    const shift = hours.find(({ days }) => days.includes(date.getUTCDay()));
    if (shift?.start === undefined) continue;
    const offset = localOffset.formatToParts(new Date(day + 12 * 60 * minuteMs))
      .find(({ type }) => type === 'timeZoneName').value.replace('GMT', '');
    const localMidnight = Date.parse(`${date.toISOString().slice(0, 10)}T00:00:00${offset || 'Z'}`);
    const opens = localMidnight + shift.start * 60 * minuteMs;
    const closes = localMidnight + shift.end * 60 * minuteMs;
    for (let slot = opens; slot + duration <= closes; slot += duration) {
      if (slot < earliest) continue;
      times.push({
        startsAt: new Date(slot).toISOString(),
        endsAt: new Date(slot + duration).toISOString(),
      });
    }
  }
  return Response.json({ calendarId, timeZone, appointmentMinutes, times });
}

export function createMockBookingTransport(config, now = new Date()) {
  const { salonName, calendarId, formId, onAccepted } = config;
  const formPath = `/ws/public/forms/${encodeURIComponent(formId)}`;
  const timesPath = `/ws/public/booking/${encodeURIComponent(calendarId)}/times`;
  const submissionPath = `${formPath}/submissions`;
  const receipts = new Map();
  const form = {
    id: formId,
    version: 1,
    pages: [{
      fields: [{
        id: 'consents',
        type: 'brave-consent',
        label: 'Autorizações',
        leadProperty: 'consent',
        required: true,
        options: [
          { value: 'lgpd', label: `Autorizo ${salonName} a usar meu nome e meu WhatsApp para cuidar deste agendamento.` },
          { value: 'whatsappMessages', label: `Aceito receber mensagens de ${salonName} pelo WhatsApp sobre o meu horário.` },
        ],
        help: 'versão 1 de 07/12/2026',
      }],
    }],
  };

  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== apiBaseUrl) return new Response(null, { status: 404 });
    if (request.method === 'GET' && url.pathname === formPath) return Response.json(form);
    if (request.method === 'GET' && url.pathname === timesPath) return availability(config, url, now);
    if (request.method !== 'POST' || url.pathname !== submissionPath) {
      return new Response(null, { status: 404 });
    }

    const submission = await request.json();
    if (submission?.rawData?.consents?.lgpd !== true || submission?.formVersion !== form.version) {
      return Response.json({ success: false, error: 'consent-required' }, { status: 422 });
    }
    if (typeof submission.externalId !== 'string' || !submission.externalId) {
      return Response.json({ success: false, error: 'invalid-external-id' }, { status: 400 });
    }
    const previous = receipts.get(submission.externalId);
    const jobId = previous?.jobId ?? receipts.size + 1;
    const receipt = {
      eventId: previous ? null : 100 + jobId,
      jobId,
      batchId: null,
      idempotent: Boolean(previous),
      status: previous ? 'deduped' : 'queued',
      submissionId: previous?.submissionId ?? String(100 + jobId),
    };
    if (!previous) {
      receipts.set(submission.externalId, receipt);
      onAccepted?.();
    }
    return Response.json(receipt, { status: 202 });
  };
}
