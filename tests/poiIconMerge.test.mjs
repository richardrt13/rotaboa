import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeOverpassTagsIntoIcon, normalizeCountryCode } from '../src/lib/poiIconMerge.ts';
import { evalOpeningHoursForDay } from '../src/lib/openingHours.ts';

test('normalizeCountryCode accepts valid ISO alpha-2 and does not default to BR', () => {
  assert.equal(normalizeCountryCode('es'), 'ES');
  assert.equal(normalizeCountryCode(' pt '), 'PT');
  assert.equal(normalizeCountryCode(undefined), undefined);
  assert.equal(normalizeCountryCode(''), undefined);
  assert.equal(normalizeCountryCode('Brasil'), undefined);
});

test('mergeOverpassTagsIntoIcon backfills missing opening_hours, region, and address without overwriting existing values', () => {
  const icon = {
    endereco: '',
    openingHoursRaw: undefined,
    abre: undefined,
    fecha: undefined,
    pais: undefined,
    estado: undefined,
  };
  const evalRef = (raw, pais, estado, dateISO) => {
    const r = evalOpeningHoursForDay(raw, dateISO ?? '2026-06-22', pais ?? '', estado ?? '');
    return r.estado === 'aberto' ? r.intervalos[0] ?? {} : {};
  };

  mergeOverpassTagsIntoIcon(
    icon,
    {
      opening_hours: 'Mo-Su 09:00-18:00',
      'addr:street': 'Paseo del Prado',
      'addr:housenumber': 's/n',
    },
    evalRef,
    'ES',
    'Madrid',
    '2026-06-22',
  );

  assert.equal(icon.openingHoursRaw, 'Mo-Su 09:00-18:00');
  assert.equal(icon.abre, '09:00');
  assert.equal(icon.fecha, '18:00');
  assert.equal(icon.pais, 'ES');
  assert.equal(icon.estado, 'Madrid');
  assert.equal(icon.endereco, 'Paseo del Prado, s/n');

  // Existing hours are preserved if a second OSM duplicate has different tags
  mergeOverpassTagsIntoIcon(
    icon,
    {
      opening_hours: 'Mo 12:00-13:00',
      'addr:country': 'FR',
    },
    evalRef,
    'FR',
    'Île-de-France',
    '2026-06-22',
  );
  assert.equal(icon.openingHoursRaw, 'Mo-Su 09:00-18:00');
  assert.equal(icon.pais, 'ES');
});
