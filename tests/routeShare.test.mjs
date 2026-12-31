import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeShareToken,
  decodeShareToken,
  buildShareUrl,
  buildShortShareUrl,
  extractShareCodeFromSearch,
  extractShareTokenFromHash,
} from '../src/lib/routeShare.ts';

function sampleState() {
  return {
    cidade: {
      nome: 'Rio de Janeiro',
      nomeCompleto: 'Rio de Janeiro, Brasil',
      lat: -22.9068,
      lng: -43.1729,
      pais: 'br',
      estado: 'RJ',
    },
    origem: {
      nome: 'Hotel Copacabana',
      lat: -22.9711,
      lng: -43.1822,
    },
    dataChegada: '2026-12-30',
    horaChegada: '11:00',
    dataPartida: '2026-12-31',
    horaPartida: '18:00',
    retornaOrigem: true,
    preferencia: 'arquitetura, museus',
    diaAtivoIdx: 1,
    resultadoViagem: {
      id: 'trip-share-1',
      tituloViagem: 'Roteiro no Rio',
      resumoViagem: 'Dois dias clássicos.',
      curadoPorIA: true,
      modeloIA: 'gemini-helium',
      fontePois: 'osm',
      dias: [
        {
          id: 'day-1',
          numeroDia: 1,
          data: '2026-12-30',
          rotuloDia: 'Qua, 30 dez',
          tipoDia: 'chegada',
          horaInicio: '11:30',
          horaFim: '20:30',
          titulo: 'Centro Histórico',
          resumo: 'Museus e cafés',
          curadoPorIA: true,
          paradasOrdenadas: ['p1'],
          tempoTotalMin: 120,
          tempoDeslocamentoTotalMin: 30,
          tempoVisitaTotalMin: 90,
          distanciaTotalM: 4500,
          tempoRetornoMin: 15,
          distanciaRetornoM: 2000,
          retornaOrigem: true,
          passos: [],
          polyline: [{ lat: -22.9711, lng: -43.1822 }, { lat: -22.8939, lng: -43.1794 }],
          rotaViaria: null,
          paradasComHorario: [
            {
              poiId: 'p1',
              nome: 'Museu do Amanhã',
              categoria: 'Museu',
              grupo: 'atracao',
              endereco: 'Praça Mauá, 1',
              lat: -22.8939,
              lng: -43.1794,
              ordem: 1,
              chegadaMin: 720,
              saidaMin: 810,
              chegadaFormatada: '12:00',
              saidaFormatada: '13:30',
              tempoVisitaMin: 90,
              tempoDeslocamentoMin: 15,
              distanciaTrechoM: 2500,
              papel: 'Obrigatória',
              motivo: 'Ícone imperdível.',
              refeicao: 'nenhuma',
              obrigatoria: true,
            },
          ],
          tempoLivre: [{ inicioMin: 810, fimMin: 870 }],
          fontePois: 'osm',
          fonteTrajeto: 'ors_directions',
        },
        {
          id: 'day-2',
          numeroDia: 2,
          data: '2026-12-31',
          rotuloDia: 'Qui, 31 dez',
          tipoDia: 'partida',
          horaInicio: '09:30',
          horaFim: '17:15',
          titulo: 'Zona Sul',
          resumo: 'Praia e almoço',
          curadoPorIA: true,
          paradasOrdenadas: ['p2'],
          tempoTotalMin: 90,
          tempoDeslocamentoTotalMin: 20,
          tempoVisitaTotalMin: 70,
          distanciaTotalM: 3200,
          tempoRetornoMin: 10,
          distanciaRetornoM: 1200,
          retornaOrigem: true,
          passos: [],
          polyline: [{ lat: -22.9711, lng: -43.1822 }, { lat: -22.9866, lng: -43.204 }],
          rotaViaria: null,
          paradasComHorario: [
            {
              poiId: 'p2',
              nome: 'Café da Manhã Especial',
              categoria: 'Café',
              grupo: 'gastronomia',
              endereco: 'Ipanema',
              lat: -22.9866,
              lng: -43.204,
              ordem: 1,
              chegadaMin: 920,
              saidaMin: 960,
              chegadaFormatada: '15:20',
              saidaFormatada: '16:00',
              tempoVisitaMin: 40,
              tempoDeslocamentoMin: 10,
              distanciaTrechoM: 1500,
              papel: 'Café',
              refeicao: 'cafe',
              conferirHorarioFeriado: true,
            },
          ],
          fontePois: 'osm',
          fonteTrajeto: 'estimativa_linear',
        },
      ],
    },
  };
}

test('round-trips a multi-day itinerary with mandatory stops through share URL hash', async () => {
  const input = sampleState();
  const url = await buildShareUrl(input, 'https://rotaboa.app/');
  const parsed = new URL(url);
  const token = extractShareTokenFromHash(parsed.hash);
  assert.ok(token);
  assert.ok(token.startsWith('z1.') || token.startsWith('j1.'));

  const decoded = await decodeShareToken(token);
  assert.ok(decoded);
  assert.equal(decoded.cidade?.nome, 'Rio de Janeiro');
  assert.equal(decoded.origem?.nome, 'Hotel Copacabana');
  assert.equal(decoded.diaAtivoIdx, 1);
  assert.equal(decoded.preferencia, 'arquitetura, museus');
  assert.equal(decoded.resultadoViagem.tituloViagem, 'Roteiro no Rio');
  assert.equal(decoded.resultadoViagem.dias.length, 2);
  assert.equal(decoded.resultadoViagem.dias[0].paradasComHorario[0].obrigatoria, true);
  assert.equal(decoded.resultadoViagem.dias[1].paradasComHorario[0].refeicao, 'cafe');
  assert.equal(decoded.resultadoViagem.dias[1].paradasComHorario[0].conferirHorarioFeriado, true);
  assert.equal(decoded.lugaresObrigatorios.length, 1);
  assert.equal(decoded.lugaresObrigatorios[0].id, 'p1');
  assert.equal(decoded.pois.length, 2);
  assert.deepEqual(decoded.resultadoViagem.dias[0].tempoLivre, [{ inicioMin: 810, fimMin: 870 }]);
});

test('rejects corrupted or unsupported share tokens cleanly', async () => {
  assert.equal(await decodeShareToken(''), null);
  assert.equal(await decodeShareToken('invalid'), null);
  assert.equal(await decodeShareToken('j1.not-valid-json'), null);
  assert.equal(await decodeShareToken('z1.AAAA'), null);
  assert.equal(extractShareTokenFromHash(''), null);
  assert.equal(extractShareTokenFromHash('#other=123'), null);
});

test('produces compact share token using UTF-8 safe base64url', async () => {
  const token = await encodeShareToken(sampleState());
  assert.match(token, /^(z1|j1)\.[A-Za-z0-9_-]+$/);
});

test('builds and validates short Supabase share URLs', () => {
  const shortUrl = buildShortShareUrl('Ab23Cd45', 'https://rotaboa.app/planejar#old=1');
  const parsed = new URL(shortUrl);
  assert.equal(parsed.hash, '');
  assert.equal(extractShareCodeFromSearch(parsed.search), 'Ab23Cd45');
  assert.equal(extractShareCodeFromSearch('?s=bad'), null);
  assert.equal(extractShareCodeFromSearch('?s=../../etc'), null);
});
