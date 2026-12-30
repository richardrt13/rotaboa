import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreRouteSnapshot } from '../src/lib/routePersistence.ts';

const day = (id) => ({
  id, data: '2026-12-30', horaInicio: '09:00', horaFim: '18:00', titulo: id,
  paradasComHorario: [], polyline: [{ lat: -22.9, lng: -43.2 }],
});

test('restores the selected day directly from a valid persisted trip', () => {
  const trip = { id: 'trip', tituloViagem: 'Rio', dias: [day('one'), day('two')] };
  const restored = restoreRouteSnapshot({ pois: [{ id: 'p', nome: 'POI', categoria: 'Museu', subtipo: 'museu', lat: -22, lng: -43 }], resultadoViagem: trip, diaAtivoIdx: 1 });
  assert.equal(restored.resultadoAlgoritmo?.id, 'two');
  assert.equal(restored.diaAtivoIdx, 1);
  assert.equal(restored.pois.length, 1);
});

test('drops corrupted trip data and clamps old invalid day indexes without API work', () => {
  const restored = restoreRouteSnapshot({ resultadoViagem: { id: 4, dias: [{}] }, diaAtivoIdx: 99, pois: [null, { id: 'broken' }] });
  assert.equal(restored.resultadoViagem, null);
  assert.equal(restored.resultadoAlgoritmo, null);
  assert.equal(restored.diaAtivoIdx, 0);
  assert.equal(restored.pois.length, 0);
});
