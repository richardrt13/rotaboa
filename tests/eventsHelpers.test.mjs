import test from 'node:test';
import assert from 'node:assert/strict';
import {
  criarPoiDeEvento,
  extractJsonFromGroundedText,
  sanitizeGroundedEvents,
} from '../src/lib/eventsHelpers.ts';

test('extracts and sanitizes grounded events within trip dates and drops out-of-range or invalid entries', () => {
  const rawText = `Aqui estão os eventos encontrados:
\`\`\`json
{
  "eventos": [
    {
      "nome": "Toronto Raptors x Boston Celtics",
      "data": "2027-01-12",
      "horaInicio": "19:30",
      "duracaoMin": 165,
      "local": "Scotiabank Arena",
      "tipo": "esporte",
      "liga": "NBA",
      "descricao": "Temporada regular da NBA em Toronto."
    },
    {
      "nome": "Flamengo x Palmeiras",
      "data": "2027-01-25",
      "horaInicio": "21:30",
      "local": "Maracanã",
      "tipo": "esporte",
      "liga": "Brasileirão"
    },
    {
      "nome": "Jogo sem hora válida",
      "data": "2027-01-12",
      "horaInicio": "99:99",
      "local": "Arena"
    }
  ]
}
\`\`\``;

  const parsed = extractJsonFromGroundedText(rawText);
  const clean = sanitizeGroundedEvents(parsed, '2027-01-10', '2027-01-15');
  assert.equal(clean.length, 1);
  assert.equal(clean[0].nome, 'Toronto Raptors x Boston Celtics');
  assert.equal(clean[0].inicioMin, 19 * 60 + 30);
  assert.equal(clean[0].tipo, 'esporte');
  assert.equal(clean[0].liga, 'NBA');

  const poi = criarPoiDeEvento(
    {
      ...clean[0],
      id: 'ev-raptors',
      endereco: '40 Bay St, Toronto',
      lat: 43.6435,
      lng: -79.3791,
    },
    { obrigatoria: true },
  );
  assert.equal(poi.obrigatoria, true);
  assert.equal(poi.eventoFixo?.data, '2027-01-12');
  assert.equal(poi.eventoFixo?.inicioMin, 1170);
  assert.equal(poi.eventoFixo?.duracaoMin, 165);
  assert.equal(poi.eventoFixo?.arena, 'Scotiabank Arena');

  const optionalPoi = criarPoiDeEvento({
    ...clean[0],
    id: 'ev-raptors-opt',
    endereco: '40 Bay St, Toronto',
    lat: 43.6435,
    lng: -79.3791,
  });
  assert.equal(optionalPoi.obrigatoria, false);
});
