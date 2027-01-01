import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTripPdfHtml, resolvePdfTimeZone } from '../src/lib/pdfExport.ts';

function sampleTrip() {
  return {
    id: 'trip-pdf-1',
    tituloViagem: 'Roteiro Completo por Toronto',
    resumoViagem: 'Parques, bibliotecas, gastronomia e jogo da NBA.',
    curadoPorIA: true,
    fontePois: 'osm',
    dias: [
      {
        id: 'd1',
        numeroDia: 1,
        data: '2027-01-02',
        rotuloDia: 'Sáb, 02 jan',
        tipoDia: 'chegada',
        horaInicio: '11:00',
        horaFim: '23:30',
        titulo: 'Centro e Arena',
        resumo: 'Clássicos e jogo à noite.',
        curadoPorIA: true,
        paradasOrdenadas: ['p1', 'ev1'],
        tempoTotalMin: 300,
        tempoDeslocamentoTotalMin: 35,
        tempoVisitaTotalMin: 265,
        distanciaTotalM: 6400,
        tempoRetornoMin: 15,
        distanciaRetornoM: 2200,
        retornaOrigem: true,
        passos: [],
        polyline: [{ lat: 43.6532, lng: -79.3832 }],
        rotaViaria: null,
        paradasComHorario: [
          {
            poiId: 'p1',
            nome: 'Toronto Reference Library',
            categoria: 'Biblioteca',
            endereco: '789 Yonge St',
            lat: 43.6718,
            lng: -79.3868,
            ordem: 1,
            chegadaMin: 680,
            saidaMin: 740,
            chegadaFormatada: '11:20',
            saidaFormatada: '12:20',
            tempoVisitaMin: 60,
            tempoDeslocamentoMin: 15,
            distanciaTrechoM: 2200,
            motivo: 'Arquitetura icônica de <vidro> & luz.',
            obrigatoria: true,
          },
          {
            poiId: 'ev1',
            nome: 'Raptors vs. Timberwolves',
            categoria: 'Esporte · NBA',
            endereco: 'Scotiabank Arena',
            lat: 43.6434,
            lng: -79.3791,
            ordem: 2,
            chegadaMin: 1170,
            saidaMin: 1335,
            chegadaFormatada: '19:30',
            saidaFormatada: '22:15',
            tempoVisitaMin: 165,
            tempoDeslocamentoMin: 20,
            distanciaTrechoM: 4200,
            eventoFixo: {
              data: '2027-01-02',
              inicioMin: 1170,
              duracaoMin: 165,
              tipo: 'esporte',
              liga: 'NBA',
              arena: 'Scotiabank Arena',
              url: 'https://www.nba.com/raptors',
            },
          },
        ],
        tempoLivre: [{ inicioMin: 740, fimMin: 1150 }],
        fontePois: 'osm',
        fonteTrajeto: 'ors_directions',
      },
    ],
  };
}

test('builds Liquid Glass branded RotaBoa HTML for PDF export with escaped content and destination timezone', () => {
  const trip = sampleTrip();
  const result = buildTripPdfHtml({
    viagem: trip,
    cidade: { nome: 'Toronto', nomeCompleto: 'Toronto, Canadá', lat: 43.6532, lng: -79.3832 },
    origem: { nome: 'Hotel Downtown', lat: 43.6532, lng: -79.3832 },
    dataChegada: '2027-01-02',
    dataPartida: '2027-01-02',
    now: new Date('2027-01-01T12:00:00Z'),
  });

  assert.equal(resolvePdfTimeZone(trip), 'America/Toronto');
  assert.equal(result.timeZone, 'America/Toronto');
  assert.equal(result.stopCount, 2);
  assert.equal(result.documentTitle, 'RotaBoa — Roteiro Completo por Toronto');

  assert.match(result.html, /<!doctype html>/i);
  assert.match(result.html, /RotaBoa/);
  assert.match(result.html, /backdrop-filter:\s*blur/);
  assert.match(result.html, /print-color-adjust:\s*exact/);
  assert.match(result.html, /America\/Toronto/);
  assert.match(result.html, /Toronto Reference Library/);
  assert.match(result.html, /Raptors vs\. Timberwolves/);
  assert.match(result.html, /Horário fixo · NBA/);
  assert.match(result.html, /https:\/\/www\.nba\.com\/raptors/);
  assert.match(result.html, /&lt;vidro&gt; &amp; luz\./);
  assert.doesNotMatch(result.html, /<vidro>/);
});
