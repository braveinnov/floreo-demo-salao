import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { apiBaseUrl, createMockBookingTransport } from '../demo/mock.js';

const salon = JSON.parse(readFileSync(new URL('../salons/completo.json', import.meta.url)));
const config = {
  salonName: salon.name,
  formId: 'demo-completo',
  calendarId: 'demo-completo',
  appointmentMinutes: salon.appointmentMinutes,
  hours: salon.hours,
};
const formUrl = `${apiBaseUrl}/ws/public/forms/demo-completo`;
const timesUrl = `${apiBaseUrl}/ws/public/booking/demo-completo/times`;

test('a definição usa os dois consentimentos da agenda 2.8.5', async () => {
  const response = await createMockBookingTransport(config)(formUrl);
  assert.equal(response.status, 200);
  const { id, version, pages } = await response.json();
  assert.equal(id, config.formId);
  assert.equal(version, 1);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].fields.length, 1);
  const [field] = pages[0].fields;
  assert.equal(field.id, 'consents');
  assert.equal(field.type, 'brave-consent');
  assert.equal(field.required, true);
  assert.equal(field.help, 'versão 1 de 07/12/2026');
  assert.deepEqual(field.options, [
    { value: 'lgpd', label: 'Autorizo Estúdio Maré Mansa a usar meu nome e meu WhatsApp para cuidar deste agendamento.' },
    { value: 'whatsappMessages', label: 'Aceito receber mensagens de Estúdio Maré Mansa pelo WhatsApp sobre o meu horário.' },
  ]);
});

test('horários respeitam antecedência, o expediente, os três blocos e a janela', async () => {
  const now = new Date('2026-12-12T11:00:00Z'); // Sábado, 8h em São Paulo.
  const transport = createMockBookingTransport(config, now);
  const blocks = ['2026-12-12', '2027-01-12', '2027-02-12'];
  const results = await Promise.all(blocks.map(async (from) => {
    const response = await transport(`${timesUrl}?from=${from}&days=31`);
    assert.equal(response.status, 200);
    const { times, timeZone, calendarId, appointmentMinutes } = await response.json();
    assert.equal(timeZone, 'America/Sao_Paulo');
    assert.equal(calendarId, config.calendarId);
    assert.equal(appointmentMinutes, 60);
    assert(times.length > 0);
    return times;
  }));
  assert.deepEqual(results[0][0], { startsAt: '2026-12-12T15:00:00.000Z', endsAt: '2026-12-12T16:00:00.000Z' });
  const times = results.flat();
  assert.equal(new Set(times.map(({ startsAt }) => startsAt)).size, times.length);
  for (const [index, block] of results.entries()) {
    const start = Date.parse(`${blocks[index]}T03:00:00Z`);
    const end = start + 31 * 86_400_000;
    for (const { startsAt, endsAt } of block) {
      const startMs = Date.parse(startsAt);
      assert(startsAt.endsWith('Z') && endsAt.endsWith('Z'));
      assert(startMs >= start && startMs < end);
      assert.equal(Date.parse(endsAt) - startMs, 60 * 60_000);
      const local = new Date(startMs - 3 * 60 * 60_000);
      const weekday = local.getUTCDay();
      const hour = local.getUTCHours();
      assert(weekday >= 2);
      assert(weekday === 6 ? hour >= 8 && hour < 14 : hour >= 9 && hour < 18);
    }
  }
  const beyond = await transport(`${timesUrl}?from=2027-04-01&days=31`);
  assert.equal(beyond.status, 200);
  assert.deepEqual((await beyond.json()).times, []);
});

test('só um novo 202 aceito avisa a página; rejeições e dedupe não avisam', async () => {
  const onAccepted = test.mock.fn();
  const transport = createMockBookingTransport({ ...config, onAccepted });
  const submit = (lgpd, externalId = 'demo-1') => transport(`${formUrl}/submissions`, {
    method: 'POST',
    body: JSON.stringify({ externalId, formVersion: 1, rawData: { consents: { lgpd } } }),
  });
  const missing = await submit(false);
  assert.equal(missing.status, 422);
  assert.equal((await missing.json()).error, 'consent-required');
  const invalid = await submit(true, '');
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'invalid-external-id');
  await assert.rejects(transport(`${formUrl}/submissions`, { method: 'POST', body: '{' }), SyntaxError);
  assert.equal(onAccepted.mock.callCount(), 0);
  const created = await submit(true);
  assert.equal(onAccepted.mock.callCount(), 1);
  assert.equal(created.status, 202);
  const receipt = await created.json();
  assert.deepEqual(Object.keys(receipt).sort(), ['batchId', 'eventId', 'idempotent', 'jobId', 'status', 'submissionId']);
  assert.equal(receipt.status, 'queued');
  assert.equal(receipt.idempotent, false);
  const retry = await submit(true);
  assert.equal(retry.status, 202);
  const deduped = await retry.json();
  assert.equal(deduped.jobId, receipt.jobId);
  assert.equal(deduped.status, 'deduped');
  assert.equal(deduped.idempotent, true);
  assert.equal(deduped.submissionId, receipt.submissionId);
  assert.equal(onAccepted.mock.callCount(), 1);
});
