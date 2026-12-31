import test from 'node:test';
import assert from 'node:assert/strict';
import { agruparPoisPorRegiao } from '../src/lib/routeClustering.ts';

test('groups Rio de Janeiro POIs into distinct geographic regions (Centro vs Zona Sul)', () => {
  const pois = [
    { id: 'amanha', lat: -22.8941, lng: -43.1794, endereco: '1, Praça Mauá, Centro', iconePrincipal: true },
    { id: 'mar', lat: -22.8964, lng: -43.1818, endereco: 'Av. Rodrigues Alves, Centro', iconePrincipal: true },
    { id: 'colombo', lat: -22.9052, lng: -43.1787, endereco: '32, Rua Gonçalves Dias, Centro', iconePrincipal: true },
    { id: 'copa', lat: -22.9711, lng: -43.1822, endereco: 'Av. Atlântica, Copacabana', iconePrincipal: true },
    { id: 'ipanema', lat: -22.9873, lng: -43.2021, endereco: 'Av. Vieira Souto, Copacabana', iconePrincipal: true },
  ];

  const { regiaoPorPoiId, regioes } = agruparPoisPorRegiao(pois, 2.8);
  assert.equal(regioes.length, 2);
  assert.equal(regiaoPorPoiId.get('amanha')?.id, regiaoPorPoiId.get('colombo')?.id);
  assert.equal(regiaoPorPoiId.get('copa')?.id, regiaoPorPoiId.get('ipanema')?.id);
  assert.notEqual(regiaoPorPoiId.get('amanha')?.id, regiaoPorPoiId.get('copa')?.id);
  assert.equal(regiaoPorPoiId.get('amanha')?.nome, 'Centro');
});
