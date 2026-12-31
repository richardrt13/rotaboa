import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTripIcs, resolveDestinationTimeZone } from '../src/lib/icsExport.ts';

function baseTrip(stops, lat = -22.9068, lng = -43.1729, data = '2026-12-30') {
  return {
    id: 'trip-1',
    tituloViagem: 'Roteiro, Especial; Teste',
    resumoViagem: 'Resumo',
    curadoPorIA: true,
    fontePois: 'osm',
    dias: [
      {
        id: 'd1',
        numeroDia: 1,
        data,
        rotuloDia: 'Qua, 30 dez',
        tipoDia: 'unico',
        horaInicio: '09:30',
        horaFim: '23:59',
        titulo: 'Dia 1',
        resumo: '',
        curadoPorIA: true,
        paradasOrdenadas: stops.map((s) => s.poiId),
        tempoTotalMin: 120,
        tempoDeslocamentoTotalMin: 20,
        tempoVisitaTotalMin: 100,
        distanciaTotalM: 3000,
        tempoRetornoMin: 0,
        distanciaRetornoM: 0,
        retornaOrigem: false,
        passos: [],
        polyline: [{ lat, lng }],
        rotaViaria: null,
        paradasComHorario: stops,
        fontePois: 'osm',
        fonteTrajeto: 'ors_directions',
      },
    ],
  };
}

function unfold(ics) {
  return ics.replace(/\r\n /g, '');
}

test('exports RFC 5545 .ics with destination IANA timezone and VTIMEZONE block (Rio)', () => {
  const trip = baseTrip([
    {
      poiId: 'p1',
      nome: 'Museu do Amanhã',
      categoria: 'Museu',
      endereco: 'Praça Mauá, 1; Centro',
      lat: -22.8939,
      lng: -43.1794,
      ordem: 1,
      chegadaMin: 600,
      saidaMin: 690,
      chegadaFormatada: '10:00',
      saidaFormatada: '11:30',
      tempoVisitaMin: 90,
      tempoDeslocamentoMin: 15,
      distanciaTrechoM: 2100,
      motivo: 'Vista incrível\nCompre ingresso antes',
      refeicao: 'nenhuma',
      obrigatoria: true,
    },
    {
      poiId: 'p2',
      nome: 'Bar da Noite',
      categoria: 'Bar',
      endereco: 'Lapa',
      lat: -22.913,
      lng: -43.18,
      ordem: 2,
      chegadaMin: 1410, // 23:30
      saidaMin: 1470, // 00:30 do dia seguinte
      chegadaFormatada: '23:30',
      saidaFormatada: '00:30',
      tempoVisitaMin: 60,
      tempoDeslocamentoMin: 10,
      distanciaTrechoM: 1200,
      refeicao: 'jantar',
    },
  ]);

  const result = buildTripIcs({
    viagem: trip,
    now: new Date('2026-12-01T12:00:00Z'),
  });

  assert.equal(result.timeZone, 'America/Sao_Paulo');
  assert.equal(result.eventCount, 2);
  assert.equal(result.fileName, 'rotaboa-roteiro-especial-teste.ics');
  assert.ok(result.ics.includes('\r\n'));

  const flat = unfold(result.ics);
  assert.match(flat, /BEGIN:VCALENDAR/);
  assert.match(flat, /VERSION:2\.0/);
  assert.match(flat, /BEGIN:VTIMEZONE/);
  assert.match(flat, /TZID:America\/Sao_Paulo/);
  assert.match(flat, /X-WR-TIMEZONE:America\/Sao_Paulo/);
  assert.match(flat, /DTSTART;TZID=America\/Sao_Paulo:20261230T100000/);
  assert.match(flat, /DTEND;TZID=America\/Sao_Paulo:20261230T113000/);
  assert.match(flat, /DTSTART;TZID=America\/Sao_Paulo:20261230T233000/);
  assert.match(flat, /DTEND;TZID=America\/Sao_Paulo:20261231T003000/);
  assert.match(flat, /SUMMARY:Jantar: Bar da Noite/);
  assert.match(flat, /LOCATION:Praça Mauá\\, 1\\; Centro/);
  assert.match(flat, /Parada obrigatória/);
  assert.match(flat, /Vista incrível\\nCompre ingresso antes/);
  assert.match(flat, /END:VCALENDAR/);

  // Every physical line obeys RFC 5545 75-octet limit
  const encoder = new TextEncoder();
  for (const line of result.ics.split('\r\n')) {
    if (line.length === 0) continue;
    assert.ok(encoder.encode(line).length <= 75, `line exceeded 75 bytes: ${line}`);
  }
});

test('emits DST transitions in VTIMEZONE for destinations with daylight saving time (Madrid)', () => {
  const trip = baseTrip(
    [
      {
        poiId: 'm1',
        nome: 'Museo del Prado',
        categoria: 'Museu',
        endereco: 'Madrid, Spain',
        lat: 40.4138,
        lng: -3.6921,
        ordem: 1,
        chegadaMin: 600,
        saidaMin: 720,
        chegadaFormatada: '10:00',
        saidaFormatada: '12:00',
        tempoVisitaMin: 120,
        tempoDeslocamentoMin: 0,
        distanciaTrechoM: 0,
      },
    ],
    40.4138,
    -3.6921,
    '2026-06-21',
  );

  assert.equal(resolveDestinationTimeZone(trip), 'Europe/Madrid');
  const result = buildTripIcs({ viagem: trip, now: new Date('2026-06-01T12:00:00Z') });
  const flat = unfold(result.ics);

  assert.equal(result.timeZone, 'Europe/Madrid');
  assert.match(flat, /BEGIN:DAYLIGHT/);
  assert.match(flat, /BEGIN:STANDARD/);
  assert.match(flat, /TZOFFSETTO:\+0200/);
  assert.match(flat, /TZOFFSETTO:\+0100/);
  assert.match(flat, /DTSTART;TZID=Europe\/Madrid:20260621T100000/);
  assert.match(flat, /DTEND;TZID=Europe\/Madrid:20260621T120000/);
});
