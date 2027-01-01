import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTripDays,
  resolveDestinationMinDate,
  todayInTimeZone,
} from '../src/lib/tripDays.ts';

test('todayInTimeZone resolves calendar date in destination timezone regardless of user local timezone', () => {
  // 2027-01-01T23:30:00Z -> Em Tóquio (UTC+9) já é 2027-01-02; em Toronto (UTC-5) ainda é 2027-01-01
  const instant = new Date('2027-01-01T23:30:00Z');
  assert.equal(todayInTimeZone(instant, 'Asia/Tokyo'), '2027-01-02');
  assert.equal(todayInTimeZone(instant, 'America/Toronto'), '2027-01-01');
  assert.equal(todayInTimeZone(instant, 'America/Sao_Paulo'), '2027-01-01');
});

test('resolveDestinationMinDate uses destination coordinates timezone', () => {
  const instant = new Date('2027-01-01T23:30:00Z');
  assert.equal(resolveDestinationMinDate({ lat: 35.6762, lng: 139.6503 }, instant), '2027-01-02');
  assert.equal(resolveDestinationMinDate({ lat: 43.6532, lng: -79.3832 }, instant), '2027-01-01');
});

test('buildTripDays rejects past arrival or departure dates relative to minDateISO', () => {
  const past = buildTripDays('2027-01-01', '10:00', '2027-01-03', '18:00', {
    minDateISO: '2027-01-02',
  });
  assert.equal(past.dias.length, 0);
  assert.match(past.erro ?? '', /passado/i);

  const todayAllowed = buildTripDays('2027-01-02', '10:00', '2027-01-04', '18:00', {
    minDateISO: '2027-01-02',
  });
  assert.equal(todayAllowed.erro, undefined);
  assert.equal(todayAllowed.dias.length, 3);
});

test('buildTripDays extends evening window to 23:30 on days with fixed-time night events', () => {
  const res = buildTripDays('2027-01-10', '10:00', '2027-01-12', '18:00', {
    minDateISO: '2027-01-02',
    estenderNoiteParaDatas: new Set(['2027-01-11']),
  });
  assert.equal(res.erro, undefined);
  const diaJogo = res.dias.find((d) => d.data === '2027-01-11');
  assert.equal(diaJogo?.horaFim, '23:30');
  assert.ok((diaJogo?.orcamentoMin ?? 0) >= 800);
});
