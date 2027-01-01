import tzlookup from '@photostructure/tz-lookup';
import type {
  CidadeSelecionada,
  OrigemSelecionada,
  ParadaComHorario,
  ResultadoRota,
  ResultadoViagem,
} from '../types';
import { horaTerminoRota } from './routeSummary.ts';
import {
  construirComparativo,
  formatarDistanciaCurta,
  formatarTempoCurto,
  rotuloModal,
} from './travelComparison.ts';

export interface PdfExportOptions {
  viagem: ResultadoViagem;
  cidade?: CidadeSelecionada | null;
  origem?: OrigemSelecionada | null;
  dataChegada?: string;
  dataPartida?: string;
  now?: Date;
}

export interface PdfBuildResult {
  html: string;
  documentTitle: string;
  timeZone: string;
  stopCount: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? escapeHtml(trimmed) : null;
}

function formatDuration(min: number): string {
  const rounded = Math.max(0, Math.round(min));
  if (rounded < 60) return `${rounded} min`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function formatDateBr(iso: string | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function resolvePdfTimeZone(
  viagem: ResultadoViagem,
  cidade?: CidadeSelecionada | null,
  origem?: OrigemSelecionada | null,
): string {
  const firstStop = viagem.dias.flatMap((d) => d.paradasComHorario)[0];
  const point = firstStop
    ? { lat: firstStop.lat, lng: firstStop.lng }
    : cidade
      ? { lat: cidade.lat, lng: cidade.lng }
      : origem
        ? { lat: origem.lat, lng: origem.lng }
        : null;
  if (point && Number.isFinite(point.lat) && Number.isFinite(point.lng)) {
    try {
      const tz = tzlookup(point.lat, point.lng);
      if (tz) return tz;
    } catch {
      // fallback abaixo
    }
  }
  return 'UTC';
}

function renderBadges(stop: ParadaComHorario): string {
  const badges: string[] = [];
  if (stop.eventoFixo) {
    const label = stop.eventoFixo.liga ? `Horário fixo · ${stop.eventoFixo.liga}` : 'Horário fixo';
    badges.push(`<span class="badge badge-dark">${escapeHtml(label)}</span>`);
  } else if (stop.obrigatoria) {
    badges.push('<span class="badge badge-solid">Obrigatória</span>');
  }
  if (stop.isHiddenGem) {
    badges.push('<span class="badge">Joia escondida</span>');
  }
  if (stop.refeicao === 'almoco') badges.push('<span class="badge">Almoço</span>');
  else if (stop.refeicao === 'cafe') badges.push('<span class="badge">Café</span>');
  else if (stop.refeicao === 'jantar') badges.push('<span class="badge">Jantar</span>');
  return badges.length > 0 ? `<div class="badges">${badges.join('')}</div>` : '';
}

function renderStopCard(stop: ParadaComHorario): string {
  const desloc =
    stop.deslocamento ??
    construirComparativo({
      distanciaM: stop.distanciaTrechoM,
      carroMinOrs: stop.tempoDeslocamentoMin,
    });
  const altModals =
    desloc.recomendado === 'pe'
      ? `Carro ${formatarTempoCurto(desloc.carroMin)} · Bike ${formatarTempoCurto(desloc.bikeMin)}`
      : `Bike ${formatarTempoCurto(desloc.bikeMin)} · A pé ${formatarTempoCurto(desloc.peMin)}`;

  const metaParts: string[] = [stop.categoria];
  if (stop.endereco?.trim()) metaParts.push(stop.endereco.trim());
  if (stop.conferirHorarioFeriado) metaParts.push('Confira o horário no feriado');
  if (stop.horarioDesconhecido) metaParts.push('Horário desconhecido');

  const eventUrl = safeHref(stop.eventoFixo?.url);
  const legLine =
    stop.tempoDeslocamentoMin > 0 || desloc.distanciaM > 0
      ? `<div class="leg-pill">
          <strong>${escapeHtml(formatarTempoCurto(stop.tempoDeslocamentoMin))} ${escapeHtml(rotuloModal(desloc.recomendado))}</strong>
          <span>· ${escapeHtml(formatarDistanciaCurta(desloc.distanciaM))}</span>
          <span class="leg-alt">(${escapeHtml(altModals)})</span>
        </div>`
      : '';

  return `
    <div class="stop-wrap">
      ${legLine}
      <article class="glass-card stop-card">
        <div class="stop-num">${stop.ordem}</div>
        <div class="stop-body">
          <div class="stop-top">
            <h3 class="stop-name">${escapeHtml(stop.nome)}</h3>
            <div class="stop-time">${escapeHtml(stop.chegadaFormatada)} – ${escapeHtml(stop.saidaFormatada)} <span>(${stop.tempoVisitaMin} min)</span></div>
          </div>
          ${renderBadges(stop)}
          <div class="stop-meta">${escapeHtml(metaParts.join(' · '))}</div>
          ${stop.motivo ? `<p class="stop-reason">${escapeHtml(stop.motivo)}</p>` : ''}
          ${
            eventUrl
              ? `<div class="stop-link">Fonte / ingressos: <a href="${eventUrl}" target="_blank" rel="noreferrer">${eventUrl}</a></div>`
              : ''
          }
        </div>
      </article>
    </div>
  `;
}

function renderDaySection(dia: ResultadoRota, index: number): string {
  const termino = horaTerminoRota(dia);
  const stopsHtml = dia.paradasComHorario.map(renderStopCard).join('');
  const freeHtml = (dia.tempoLivre ?? [])
    .map(
      (slot) =>
        `<div class="glass-pill free-pill">Tempo livre · ${escapeHtml(formatDuration(slot.fimMin - slot.inicioMin))}</div>`,
    )
    .join('');

  let returnHtml = '';
  if (dia.retornaOrigem && dia.tempoRetornoMin > 0) {
    const ret =
      dia.retornoDeslocamento ??
      construirComparativo({
        distanciaM: dia.distanciaRetornoM,
        carroMinOrs: dia.tempoRetornoMin,
      });
    returnHtml = `
      <div class="glass-pill return-pill">
        Retorno à hospedagem em <strong>${escapeHtml(formatarTempoCurto(dia.tempoRetornoMin))} ${escapeHtml(rotuloModal(ret.recomendado))}</strong>
        (${escapeHtml(formatarDistanciaCurta(dia.distanciaRetornoM))})
      </div>
    `;
  }

  return `
    <section class="day-section ${index > 0 ? 'day-break' : ''}">
      <header class="glass-card day-header">
        <div class="day-header-top">
          <span class="day-pill">Dia ${dia.numeroDia}</span>
          <span class="day-date">${escapeHtml(dia.rotuloDia)}</span>
        </div>
        <h2 class="day-title">${escapeHtml(dia.titulo)}</h2>
        ${dia.resumo ? `<p class="day-summary">${escapeHtml(dia.resumo)}</p>` : ''}
        <div class="day-stats">
          <div class="stat">
            <span class="stat-label">Janela</span>
            <span class="stat-value">${escapeHtml(dia.horaInicio)} – ${escapeHtml(dia.horaFim)}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Duração</span>
            <span class="stat-value">${escapeHtml(formatDuration(dia.tempoTotalMin))}</span>
          </div>
          <div class="stat">
            <span class="stat-label">Distância</span>
            <span class="stat-value">${(dia.distanciaTotalM / 1000).toFixed(1)} km</span>
          </div>
          ${
            termino
              ? `<div class="stat">
                  <span class="stat-label">Término</span>
                  <span class="stat-value">${escapeHtml(termino)}</span>
                </div>`
              : ''
          }
        </div>
        ${
          dia.clima
            ? `<div class="weather-strip">Clima previsto: <strong>${escapeHtml(dia.clima.resumo)}</strong>${
                dia.clima.aviso ? ` · ${escapeHtml(dia.clima.aviso)}` : ''
              }</div>`
            : ''
        }
      </header>
      <div class="stops-list">
        ${stopsHtml}
        ${freeHtml}
        ${returnHtml}
      </div>
    </section>
  `;
}

export function buildTripPdfHtml(options: PdfExportOptions): PdfBuildResult {
  const { viagem, cidade, origem, dataChegada, dataPartida } = options;
  const now = options.now ?? new Date();
  const timeZone = resolvePdfTimeZone(viagem, cidade, origem);
  const totalStops = viagem.dias.reduce((sum, d) => sum + d.paradasComHorario.length, 0);
  const totalKm = (viagem.dias.reduce((sum, d) => sum + d.distanciaTotalM, 0) / 1000).toFixed(1);

  const firstDate = dataChegada || viagem.dias[0]?.data;
  const lastDate = dataPartida || viagem.dias[viagem.dias.length - 1]?.data;
  const periodo =
    firstDate && lastDate
      ? firstDate === lastDate
        ? formatDateBr(firstDate)
        : `${formatDateBr(firstDate)} a ${formatDateBr(lastDate)}`
      : '';

  const emitidoEm = now.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const documentTitle = `RotaBoa — ${viagem.tituloViagem}`;
  const daysHtml = viagem.dias.map((dia, idx) => renderDaySection(dia, idx)).join('');

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(documentTitle)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 14mm 13mm 15mm 13mm;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0;
      padding: 0;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", system-ui, sans-serif;
      color: #18181b;
      background:
        radial-gradient(circle at 12% 8%, rgba(255, 255, 255, 0.95) 0%, rgba(244, 244, 245, 0) 48%),
        radial-gradient(circle at 88% 14%, rgba(228, 228, 231, 0.85) 0%, rgba(244, 244, 245, 0) 44%),
        radial-gradient(circle at 50% 92%, rgba(212, 212, 216, 0.45) 0%, rgba(244, 244, 245, 0) 50%),
        #f4f4f5;
      line-height: 1.45;
    }

    .page-shell {
      max-width: 780px;
      margin: 0 auto;
      padding: 20px 18px 28px;
    }

    .glass-card {
      background: linear-gradient(155deg, rgba(255, 255, 255, 0.88) 0%, rgba(255, 255, 255, 0.68) 100%);
      backdrop-filter: blur(18px) saturate(130%);
      -webkit-backdrop-filter: blur(18px) saturate(130%);
      border: 1px solid rgba(24, 24, 27, 0.09);
      border-radius: 22px;
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, 0.95),
        0 8px 26px rgba(24, 24, 27, 0.05);
    }

    .hero {
      padding: 22px 24px;
      margin-bottom: 18px;
      position: relative;
      overflow: hidden;
    }

    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 14px;
      margin-bottom: 14px;
      border-bottom: 1px solid rgba(24, 24, 27, 0.08);
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }

    .brand-mark {
      width: 34px;
      height: 34px;
      border-radius: 12px;
      background: #18181b;
      color: #fafafa;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 4px 12px rgba(24, 24, 27, 0.22);
    }

    .brand-name {
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.025em;
      color: #09090b;
      line-height: 1.1;
    }

    .brand-tag {
      font-size: 10.5px;
      color: #52525b;
      display: block;
      margin-top: 1px;
    }

    .hero-pill {
      font-size: 10.5px;
      font-weight: 500;
      color: #3f3f46;
      background: rgba(255, 255, 255, 0.8);
      border: 1px solid rgba(24, 24, 27, 0.09);
      border-radius: 999px;
      padding: 5px 11px;
    }

    .trip-title {
      margin: 0;
      font-size: 24px;
      font-weight: 600;
      letter-spacing: -0.03em;
      color: #09090b;
      line-height: 1.2;
    }

    .trip-summary {
      margin: 6px 0 0;
      font-size: 12.5px;
      color: #52525b;
    }

    .trip-meta-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      margin-top: 16px;
    }

    .meta-box {
      background: rgba(255, 255, 255, 0.66);
      border: 1px solid rgba(24, 24, 27, 0.07);
      border-radius: 14px;
      padding: 9px 11px;
    }

    .meta-label {
      display: block;
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #71717a;
      margin-bottom: 2px;
    }

    .meta-val {
      display: block;
      font-size: 11.5px;
      font-weight: 600;
      color: #18181b;
      word-break: break-word;
    }

    .day-section {
      margin-top: 18px;
    }

    .day-break {
      page-break-before: auto;
      break-before: auto;
    }

    .day-header {
      padding: 15px 18px;
      margin-bottom: 10px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .day-header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 6px;
    }

    .day-pill {
      display: inline-block;
      background: #18181b;
      color: #fafafa;
      font-size: 10.5px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 999px;
      letter-spacing: 0.01em;
    }

    .day-date {
      font-size: 11px;
      font-weight: 500;
      color: #52525b;
    }

    .day-title {
      margin: 0;
      font-size: 16.5px;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: #09090b;
    }

    .day-summary {
      margin: 3px 0 0;
      font-size: 11.5px;
      color: #52525b;
    }

    .day-stats {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
      margin-top: 11px;
      padding-top: 10px;
      border-top: 1px solid rgba(24, 24, 27, 0.08);
    }

    .stat-label {
      display: block;
      font-size: 9.5px;
      color: #71717a;
    }

    .stat-value {
      display: block;
      font-size: 12px;
      font-weight: 600;
      color: #18181b;
    }

    .weather-strip {
      margin-top: 9px;
      padding: 7px 11px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.72);
      border: 1px solid rgba(24, 24, 27, 0.07);
      font-size: 10.5px;
      color: #3f3f46;
    }

    .stops-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .stop-wrap {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .leg-pill {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
      margin: 0 0 5px 14px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.72);
      border: 1px solid rgba(24, 24, 27, 0.08);
      font-size: 10px;
      color: #52525b;
    }

    .leg-pill strong {
      color: #18181b;
      font-weight: 600;
    }

    .leg-alt {
      color: #71717a;
    }

    .stop-card {
      padding: 12px 15px;
      border-radius: 18px;
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }

    .stop-num {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      background: #18181b;
      color: #fafafa;
      font-size: 11px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 1px;
    }

    .stop-body {
      min-width: 0;
      flex: 1;
    }

    .stop-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
    }

    .stop-name {
      margin: 0;
      font-size: 13.5px;
      font-weight: 600;
      color: #09090b;
      line-height: 1.3;
    }

    .stop-time {
      font-size: 11px;
      font-weight: 600;
      color: #18181b;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .stop-time span {
      font-weight: 400;
      color: #71717a;
    }

    .badges {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 4px;
    }

    .badge {
      display: inline-block;
      font-size: 9.5px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(24, 24, 27, 0.06);
      color: #27272a;
      border: 1px solid rgba(24, 24, 27, 0.09);
    }

    .badge-solid {
      background: rgba(24, 24, 27, 0.11);
      color: #09090b;
    }

    .badge-dark {
      background: #18181b;
      color: #fafafa;
      border-color: #18181b;
    }

    .stop-meta {
      margin-top: 4px;
      font-size: 10.5px;
      color: #52525b;
    }

    .stop-reason {
      margin: 4px 0 0;
      font-size: 11px;
      color: #27272a;
      line-height: 1.4;
    }

    .stop-link {
      margin-top: 4px;
      font-size: 9.5px;
      color: #52525b;
      word-break: break-all;
    }

    .stop-link a {
      color: #18181b;
      text-decoration: underline;
    }

    .glass-pill {
      padding: 8px 13px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.72);
      border: 1px solid rgba(24, 24, 27, 0.08);
      font-size: 11px;
      color: #3f3f46;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .footer {
      margin-top: 22px;
      padding-top: 12px;
      border-top: 1px solid rgba(24, 24, 27, 0.1);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 10px;
      color: #71717a;
    }

    @media print {
      .page-shell {
        padding: 0;
        max-width: none;
      }
      .day-section + .day-section {
        margin-top: 16px;
      }
    }
  </style>
</head>
<body>
  <main class="page-shell">
    <section class="glass-card hero">
      <div class="brand-row">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="6" cy="18" r="2.5" />
              <circle cx="18" cy="6" r="2.5" />
              <path d="M8.5 18H13a4 4 0 0 0 4-4v-1.5" />
              <path d="M15.5 6H11a4 4 0 0 0-4 4v5.5" />
            </svg>
          </span>
          <div>
            <div class="brand-name">RotaBoa</div>
            <span class="brand-tag">Roteiro inteligente dia a dia</span>
          </div>
        </div>
        <span class="hero-pill">${viagem.dias.length} ${viagem.dias.length === 1 ? 'dia' : 'dias'} · ${totalStops} paradas · ${totalKm} km</span>
      </div>

      <h1 class="trip-title">${escapeHtml(viagem.tituloViagem)}</h1>
      ${viagem.resumoViagem ? `<p class="trip-summary">${escapeHtml(viagem.resumoViagem)}</p>` : ''}

      <div class="trip-meta-grid">
        <div class="meta-box">
          <span class="meta-label">Destino</span>
          <span class="meta-val">${escapeHtml(cidade?.nomeCompleto || cidade?.nome || origem?.nome || 'Roteiro personalizado')}</span>
        </div>
        <div class="meta-box">
          <span class="meta-label">Período</span>
          <span class="meta-val">${escapeHtml(periodo || `${viagem.dias.length} dias`)}</span>
        </div>
        <div class="meta-box">
          <span class="meta-label">Fuso horário local</span>
          <span class="meta-val">${escapeHtml(timeZone)}</span>
        </div>
      </div>
      ${
        origem?.nome
          ? `<div class="weather-strip">Ponto de partida / hospedagem: <strong>${escapeHtml(origem.nome)}</strong></div>`
          : ''
      }
    </section>

    ${daysHtml}

    <footer class="footer">
      <span><strong>RotaBoa</strong> · Roteiro gerado em ${escapeHtml(emitidoEm)}</span>
      <span>Dados de OpenStreetMap, OpenFreeMap e OpenRouteService</span>
    </footer>
  </main>
</body>
</html>`;

  return {
    html,
    documentTitle,
    timeZone,
    stopCount: totalStops,
  };
}

export function openTripPdfPrint(result: PdfBuildResult): void {
  const previousTitle = document.title;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';

  const cleanup = () => {
    document.title = previousTitle;
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  document.body.appendChild(iframe);
  const frameWin = iframe.contentWindow;
  const frameDoc = frameWin?.document;

  if (!frameWin || !frameDoc) {
    cleanup();
    const popup = window.open('', '_blank', 'noopener,noreferrer');
    if (popup) {
      popup.document.open();
      popup.document.write(result.html);
      popup.document.close();
      popup.focus();
      popup.print();
    }
    return;
  }

  frameDoc.open();
  frameDoc.write(result.html);
  frameDoc.close();

  const triggerPrint = () => {
    document.title = result.documentTitle;
    frameWin.addEventListener('afterprint', cleanup, { once: true });
    frameWin.focus();
    frameWin.print();
    window.setTimeout(cleanup, 60_000);
  };

  window.setTimeout(triggerPrint, 120);
}
