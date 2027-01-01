import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDateRangeClick,
  buildMonthGrid,
  countRangeDays,
  formatIsoShortPt,
} from '../src/lib/dateRangeHelpers.ts';

test('Google Flights / Airbnb date range selection flow handles start, end, reset-before-start, and same-day', () => {
  const min = '2027-08-10';
  // Ignora data no passado
  const past = applyDateRangeClick({ start: '', end: '', selectingEnd: false }, '2027-08-05', min);
  assert.equal(past.next.start, '');
  assert.equal(past.completed, false);

  // 1º clique define chegada
  const step1 = applyDateRangeClick({ start: '', end: '', selectingEnd: false }, '2027-08-15', min);
  assert.deepEqual(step1, {
    next: { start: '2027-08-15', end: '', selectingEnd: true },
    completed: false,
  });

  // Clique anterior à chegada reinicia o intervalo
  const reset = applyDateRangeClick(step1.next, '2027-08-12', min);
  assert.deepEqual(reset, {
    next: { start: '2027-08-12', end: '', selectingEnd: true },
    completed: false,
  });

  // 2º clique posterior conclui o intervalo
  const done = applyDateRangeClick(reset.next, '2027-08-18', min);
  assert.deepEqual(done, {
    next: { start: '2027-08-12', end: '2027-08-18', selectingEnd: false },
    completed: true,
  });
  assert.equal(countRangeDays(done.next.start, done.next.end), 7);

  // Mesmo dia no 2º clique = bate-volta de 1 dia
  const sameDay = applyDateRangeClick({ start: '2027-08-20', end: '', selectingEnd: true }, '2027-08-20', min);
  assert.equal(sameDay.completed, true);
  assert.equal(countRangeDays(sameDay.next.start, sameDay.next.end), 1);
});

test('buildMonthGrid disables past dates and formats short PT-BR dates', () => {
  const cells = buildMonthGrid(2027, 7, '2027-08-15'); // Agosto 2027
  assert.equal(cells.length % 7, 0);
  const aug14 = cells.find((c) => c.iso === '2027-08-14');
  const aug15 = cells.find((c) => c.iso === '2027-08-15');
  assert.equal(aug14?.disabled, true);
  assert.equal(aug15?.disabled, false);
  assert.equal(formatIsoShortPt('2027-08-15'), '15 ago');
});
