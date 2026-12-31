import test from 'node:test';
import assert from 'node:assert/strict';
import { curarDiasEmLotes } from '../src/lib/curateBatches.ts';

function makeDays(count) {
  return Array.from({ length: count }, (_, i) => ({
    numero: i + 1,
    data: `2026-06-${String(10 + i).padStart(2, '0')}`,
    rotulo: `Dia ${i + 1}`,
    tipoDia: i === 0 ? 'chegada' : i === count - 1 ? 'partida' : 'cheio',
    horaInicio: '09:00',
    horaFim: '19:00',
    orcamentoMin: 600,
  }));
}

function makePois(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `poi-${i + 1}`,
    tempoVisitaMin: 45,
  }));
}

test('retries a failed chunk once and succeeds without fallback notice', async () => {
  const dias = makeDays(3);
  const pois = makePois(6);
  let calls = 0;

  const result = await curarDiasEmLotes({
    nomeCidade: 'Rio',
    diasPlanejados: dias,
    pois,
    retryDelayMs: 0,
    fetchChunk: async (lote) => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 502, error: 'timeout' };
      return {
        ok: true,
        data: {
          modelo: 'gemini-3.5-flash-lite',
          tituloViagem: 'Rio em 3 dias',
          resumoViagem: 'Resumo',
          dias: lote.map((d, idx) => ({
            numero: d.numero,
            titulo: `Dia ${d.numero}`,
            resumo: 'ok',
            paradas: [{ poiId: `poi-${idx + 1}`, papel: 'Parada', motivo: '', refeicao: 'nenhuma' }],
          })),
        },
      };
    },
  });

  assert.equal(calls, 2);
  assert.equal(result.curadoPorIA, true);
  assert.equal(result.diasCurados.length, 3);
  assert.deepEqual(result.diasFallbackLocal, []);
  assert.equal(result.aviso, undefined);
});

test('keeps all days on >7-day trip when second chunk fails by using local fallback and warning user', async () => {
  const dias = makeDays(10);
  const pois = makePois(20);
  const callsPerStart = new Map();

  const result = await curarDiasEmLotes({
    nomeCidade: 'Lisboa',
    diasPlanejados: dias,
    pois,
    chunkSize: 7,
    maxRetries: 1,
    retryDelayMs: 0,
    fetchChunk: async (lote) => {
      const start = lote[0].numero;
      callsPerStart.set(start, (callsPerStart.get(start) ?? 0) + 1);
      if (start === 1) {
        return {
          ok: true,
          data: {
            modelo: 'gemini-helium',
            tituloViagem: 'Lisboa completa',
            resumoViagem: 'Resumo',
            dias: lote.map((d, idx) => ({
              numero: d.numero,
              titulo: `Dia ${d.numero} IA`,
              resumo: 'ok',
              paradas: [{ poiId: `poi-${idx + 1}`, papel: 'Ícone', motivo: '', refeicao: 'nenhuma' }],
            })),
          },
        };
      }
      return { ok: false, status: 504, error: 'gateway timeout' };
    },
  });

  assert.equal(callsPerStart.get(1), 1);
  assert.equal(callsPerStart.get(8), 2);
  assert.equal(result.diasCurados.length, 10);
  assert.deepEqual(result.diasFallbackLocal, [8, 9, 10]);
  assert.equal(result.diasCurados[0].manterOrdemCurada, true);
  assert.equal(result.diasCurados[7].manterOrdemCurada, false);
  assert.match(result.aviso ?? '', /Dia 8, Dia 9, Dia 10/);
});

test('falls back locally for a single missing day inside an otherwise successful chunk', async () => {
  const dias = makeDays(2);
  const pois = makePois(6);

  const result = await curarDiasEmLotes({
    nomeCidade: 'Madri',
    diasPlanejados: dias,
    pois,
    retryDelayMs: 0,
    fetchChunk: async () => ({
      ok: true,
      data: {
        tituloViagem: 'Madri',
        resumoViagem: 'Resumo',
        dias: [
          {
            numero: 1,
            titulo: 'Centro',
            resumo: 'ok',
            paradas: [{ poiId: 'poi-1', papel: 'Ícone', motivo: '', refeicao: 'nenhuma' }],
          },
        ],
      },
    }),
  });

  assert.equal(result.diasCurados.length, 2);
  assert.deepEqual(result.diasFallbackLocal, [2]);
  assert.match(result.aviso ?? '', /Dia 2 foi montado no modo local/);
});

test('warns clearly when every chunk fails and falls back for the whole trip', async () => {
  const dias = makeDays(3);
  const pois = makePois(9);

  const result = await curarDiasEmLotes({
    nomeCidade: 'Porto',
    diasPlanejados: dias,
    pois,
    maxRetries: 1,
    retryDelayMs: 0,
    fetchChunk: async () => {
      throw new Error('network down');
    },
  });

  assert.equal(result.curadoPorIA, false);
  assert.equal(result.diasCurados.length, 3);
  assert.deepEqual(result.diasFallbackLocal, [1, 2, 3]);
  assert.match(result.aviso ?? '', /IA não respondeu/);
});
