import { useCallback, useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { MicroSlatsOverlay } from '@/components/MicroSlatsOverlay';
import { useRouteStore } from '@/state/routeStore';
import type { Coordenadas, TrechoRota } from '@/types';

maplibregl.setWorkerUrl(workerUrl);

const DEFAULT_MAP_STYLE =
  import.meta.env.VITE_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/positron';

const SOURCE_EXPLORACAO = 'rb-exploracao';
const LAYER_EXPLORACAO = 'rb-exploracao-layer';
const SOURCE_SELECIONADAS = 'rb-selecionadas';
const LAYER_SELECIONADAS_CASING = 'rb-selecionadas-casing';
const LAYER_SELECIONADAS = 'rb-selecionadas-layer';
const SOURCE_ROTA_MAIN = 'rb-rota-main';
const LAYER_ROTA_MAIN_CASING = 'rb-rota-main-casing';
const LAYER_ROTA_MAIN = 'rb-rota-main-layer';
const LAYER_ROTA_ARROWS = 'rb-rota-arrows-layer';
const SOURCE_ROTA_RETURN = 'rb-rota-return';
const LAYER_ROTA_RETURN = 'rb-rota-return-layer';
const ARROW_IMAGE_ID = 'rb-direction-arrow';

type LineCollection = GeoJSON.FeatureCollection<GeoJSON.LineString>;

function emptyLines(): LineCollection {
  return { type: 'FeatureCollection', features: [] };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureArrowIcon(map: maplibregl.Map) {
  if (map.hasImage(ARROW_IMAGE_ID)) return;
  const size = 24;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Seta direcional minimalista branca com contorno grafite sutil (legível sobre a linha escura)
  ctx.clearRect(0, 0, size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = 'rgba(24, 24, 27, 0.55)';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(8, 6);
  ctx.lineTo(17, 12);
  ctx.lineTo(8, 18);
  ctx.stroke();

  ctx.strokeStyle = '#fafafa';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.moveTo(8, 6);
  ctx.lineTo(17, 12);
  ctx.lineTo(8, 18);
  ctx.stroke();

  const imgData = ctx.getImageData(0, 0, size, size);
  map.addImage(ARROW_IMAGE_ID, imgData, { pixelRatio: 2 });
}

function ensureLayers(map: maplibregl.Map) {
  ensureArrowIcon(map);

  if (!map.getSource(SOURCE_EXPLORACAO)) {
    map.addSource(SOURCE_EXPLORACAO, { type: 'geojson', data: emptyLines() });
    map.addLayer({
      id: LAYER_EXPLORACAO,
      type: 'line',
      source: SOURCE_EXPLORACAO,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#52525b',
        'line-width': 1.5,
        'line-opacity': 0.34,
        'line-dasharray': [2, 3],
      },
    });
  }

  if (!map.getSource(SOURCE_SELECIONADAS)) {
    map.addSource(SOURCE_SELECIONADAS, { type: 'geojson', data: emptyLines() });
    map.addLayer({
      id: LAYER_SELECIONADAS_CASING,
      type: 'line',
      source: SOURCE_SELECIONADAS,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#fafafa',
        'line-width': 6.5,
        'line-opacity': 0.85,
      },
    });
    map.addLayer({
      id: LAYER_SELECIONADAS,
      type: 'line',
      source: SOURCE_SELECIONADAS,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#27272a',
        'line-width': 3.2,
        'line-opacity': 0.9,
      },
    });
  }

  // Retorno à hospedagem: tracejado cinza mais discreto para nunca confundir com o passeio principal
  if (!map.getSource(SOURCE_ROTA_RETURN)) {
    map.addSource(SOURCE_ROTA_RETURN, { type: 'geojson', data: emptyLines() });
    map.addLayer({
      id: LAYER_ROTA_RETURN,
      type: 'line',
      source: SOURCE_ROTA_RETURN,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#52525b',
        'line-width': 2.25,
        'line-opacity': ['coalesce', ['get', 'opacity'], 0.62],
        'line-dasharray': [2, 2.5],
      },
    });
  }

  // Trechos principais do roteiro com contraste progressivo, borda branca e setas de direção
  if (!map.getSource(SOURCE_ROTA_MAIN)) {
    map.addSource(SOURCE_ROTA_MAIN, { type: 'geojson', data: emptyLines() });
    map.addLayer({
      id: LAYER_ROTA_MAIN_CASING,
      type: 'line',
      source: SOURCE_ROTA_MAIN,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#fafafa',
        'line-width': ['coalesce', ['get', 'casingWidth'], 7.5],
        'line-opacity': ['coalesce', ['get', 'casingOpacity'], 0.92],
      },
    });
    map.addLayer({
      id: LAYER_ROTA_MAIN,
      type: 'line',
      source: SOURCE_ROTA_MAIN,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#18181b'],
        'line-width': ['coalesce', ['get', 'width'], 3.6],
        'line-opacity': ['coalesce', ['get', 'opacity'], 0.92],
      },
    });
    map.addLayer({
      id: LAYER_ROTA_ARROWS,
      type: 'symbol',
      source: SOURCE_ROTA_MAIN,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 78,
        'icon-image': ARROW_IMAGE_ID,
        'icon-size': 0.92,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-rotation-alignment': 'map',
      },
      paint: {
        'icon-opacity': ['coalesce', ['get', 'arrowOpacity'], 0.92],
      },
    });
  }
}

function buildFallbackTrechos(resultado: {
  polyline: Coordenadas[];
  retornaOrigem: boolean;
  paradasComHorario: Array<{ poiId: string }>;
}): TrechoRota[] {
  const out: TrechoRota[] = [];
  for (let i = 0; i < resultado.polyline.length - 1; i++) {
    const a = resultado.polyline[i];
    const b = resultado.polyline[i + 1];
    const isRetorno = resultado.retornaOrigem && i === resultado.polyline.length - 2;
    const de = i === 0 ? 'origem' : resultado.paradasComHorario[i - 1]?.poiId ?? 'origem';
    const para = isRetorno ? 'origem' : resultado.paradasComHorario[i]?.poiId ?? 'origem';
    out.push({
      indice: i,
      de,
      para,
      isRetorno,
      coordinates: [
        [a.lng, a.lat],
        [b.lng, b.lat],
      ],
    });
  }
  return out;
}

// Progressão tonal sutil do início (mais escuro) ao fim (grafite médio) para leitura imediata da ordem
function toneForLeg(idx: number, totalMain: number): string {
  const tones = ['#09090b', '#18181b', '#27272a', '#3f3f46', '#52525b'];
  if (totalMain <= 1) return tones[0];
  const t = idx / Math.max(1, totalMain - 1);
  return tones[Math.min(tones.length - 1, Math.round(t * (tones.length - 1)))];
}

export function MapCanvas({ panelOpen }: { panelOpen: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const originMarkerRef = useRef<maplibregl.Marker | null>(null);
  const poiMarkersRef = useRef<maplibregl.Marker[]>([]);
  const stopMarkersRef = useRef<Map<string, { marker: maplibregl.Marker; el: HTMLDivElement }>>(new Map());
  const rafRef = useRef<number | null>(null);

  const cidade = useRouteStore((s) => s.cidade);
  const origem = useRouteStore((s) => s.origem);
  const pois = useRouteStore((s) => s.pois);
  const algoritmoStatus = useRouteStore((s) => s.algoritmoStatus);
  const resultadoAlgoritmo = useRouteStore((s) => s.resultadoAlgoritmo);
  const faseAnimacao = useRouteStore((s) => s.faseAnimacao);
  const animacaoToken = useRouteStore((s) => s.animacaoToken);
  const paradaFocadaId = useRouteStore((s) => s.paradaFocadaId);
  const setFaseAnimacao = useRouteStore((s) => s.setFaseAnimacao);
  const setParadaFocadaId = useRouteStore((s) => s.setParadaFocadaId);

  const processando =
    algoritmoStatus === 'buscando_pois' ||
    algoritmoStatus === 'curando_ia' ||
    algoritmoStatus === 'calculando';

  const mapPadding = useCallback(() => {
    const isDesktop = window.innerWidth >= 640;
    return {
      left: isDesktop && panelOpen && !processando ? 428 : 64,
      right: 64,
      top: processando ? 210 : 96,
      bottom: isDesktop ? 64 : 260,
    };
  }, [panelOpen, processando]);

  // Inicializa o mapa uma única vez
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialState = useRouteStore.getState();
    const initialCenter: [number, number] = initialState.origem
      ? [initialState.origem.lng, initialState.origem.lat]
      : initialState.cidade
        ? [initialState.cidade.lng, initialState.cidade.lat]
        : [-46.6333, -23.5505];

    const initialZoom = initialState.origem
      ? 13.5
      : initialState.cidade
        ? initialState.cidade.escopo === 'estado'
          ? 5.5
          : 12.2
        : 11.5;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DEFAULT_MAP_STYLE,
      center: initialCenter,
      zoom: initialZoom,
      attributionControl: {
        compact: true,
      },
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

    map.on('load', () => {
      mapLoadedRef.current = true;
      ensureLayers(map);
    });

    // Clicar no mapa vazio limpa o destaque de um trecho específico
    map.on('click', () => {
      useRouteStore.getState().setParadaFocadaId(null);
    });

    mapRef.current = map;

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      originMarkerRef.current?.remove();
      poiMarkersRef.current.forEach((m) => m.remove());
      stopMarkersRef.current.forEach(({ marker }) => marker.remove());
      stopMarkersRef.current.clear();
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Move para a cidade ou estado selecionado quando ainda não há rota ativa
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cidade || resultadoAlgoritmo) return;

    if (cidade.escopo === 'estado') {
      const bbox = cidade.bbox;
      if (
        Array.isArray(bbox) &&
        bbox.length === 4 &&
        bbox.every((v) => Number.isFinite(v)) &&
        bbox[2] > bbox[0] &&
        bbox[3] > bbox[1] &&
        bbox[2] - bbox[0] <= 180
      ) {
        map.fitBounds(
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[3]],
          ],
          {
            padding: mapPadding(),
            maxZoom: 7.5,
            duration: 900,
          },
        );
        return;
      }

      map.flyTo({
        center: [cidade.lng, cidade.lat],
        zoom: 5.5,
        duration: 900,
        padding: mapPadding(),
      });
      return;
    }

    map.flyTo({
      center: [cidade.lng, cidade.lat],
      zoom: 12.5,
      duration: 900,
      padding: mapPadding(),
    });
  }, [cidade, resultadoAlgoritmo, mapPadding]);

  // Move para a origem selecionada
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    originMarkerRef.current?.remove();
    originMarkerRef.current = null;

    if (!origem) return;

    const el = document.createElement('div');
    el.className = 'rb-marker-origin';
    const popup = new maplibregl.Popup({ offset: 16 }).setHTML(
      `<div style="font-size:12px;font-weight:500;color:#18181b">Ponto de partida</div>` +
        `<div style="font-size:11px;color:#52525b;margin-top:2px">${escapeHtml(origem.nome)}</div>`,
    );

    originMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([origem.lng, origem.lat])
      .setPopup(popup)
      .addTo(map);

    if (!resultadoAlgoritmo && pois.length === 0) {
      map.flyTo({
        center: [origem.lng, origem.lat],
        zoom: 13.8,
        duration: 850,
        padding: mapPadding(),
      });
    }
  }, [origem, resultadoAlgoritmo, pois.length, mapPadding]);

  // Marcadores dos POIs descobertos (pontos discretos) e das paradas selecionadas (numeradas)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    poiMarkersRef.current.forEach((m) => m.remove());
    poiMarkersRef.current = [];

    stopMarkersRef.current.forEach(({ marker }) => marker.remove());
    stopMarkersRef.current.clear();

    const selectedIds = new Set(
      resultadoAlgoritmo?.paradasComHorario.map((p) => p.poiId) ?? [],
    );

    // Só mostra os pontinhos de candidatos enquanto ainda não há rota final pronta
    if (!resultadoAlgoritmo) {
      pois.forEach((poi) => {
        if (selectedIds.has(poi.id)) return;
        const el = document.createElement('div');
        el.className = 'rb-marker-poi';
        const popup = new maplibregl.Popup({ offset: 12 }).setHTML(
          `<div style="font-size:12px;font-weight:500;color:#18181b">${escapeHtml(poi.nome)}</div>` +
            `<div style="font-size:11px;color:#52525b;margin-top:2px">${escapeHtml(poi.categoria)}</div>`,
        );
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([poi.lng, poi.lat])
          .setPopup(popup)
          .addTo(map);
        poiMarkersRef.current.push(marker);
      });
    }

    if (resultadoAlgoritmo) {
      resultadoAlgoritmo.paradasComHorario.forEach((parada) => {
        const el = document.createElement('div');
        el.className = 'rb-marker-stop';
        el.textContent = String(parada.ordem);
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          setParadaFocadaId(parada.poiId);
        });

        const popup = new maplibregl.Popup({ offset: 18 }).setHTML(
          `<div style="font-size:12px;font-weight:500;color:#18181b">${parada.ordem}. ${escapeHtml(parada.nome)}</div>` +
            `<div style="font-size:11px;color:#52525b;margin-top:2px">${escapeHtml(parada.isHiddenGem ? 'Joia escondida' : parada.papel || parada.categoria)}</div>` +
            `<div style="font-size:11px;color:#27272a;margin-top:4px">${parada.chegadaFormatada} até ${parada.saidaFormatada} (${parada.tempoVisitaMin} min)</div>` +
            (parada.endereco
              ? `<div style="font-size:11px;color:#71717a;margin-top:2px">${escapeHtml(parada.endereco)}</div>`
              : ''),
        );

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([parada.lng, parada.lat])
          .setPopup(popup)
          .addTo(map);

        stopMarkersRef.current.set(parada.poiId, { marker, el });
      });

      const bounds = new maplibregl.LngLatBounds();
      if (origem) bounds.extend([origem.lng, origem.lat]);
      resultadoAlgoritmo.paradasComHorario.forEach((p) => bounds.extend([p.lng, p.lat]));
      if (resultadoAlgoritmo.rotaViaria) {
        resultadoAlgoritmo.rotaViaria.forEach((c) => bounds.extend(c));
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, {
          padding: mapPadding(),
          duration: 700,
          maxZoom: 15,
        });
      }
    }
  }, [pois, resultadoAlgoritmo, origem, mapPadding, setParadaFocadaId]);

  // Helper que desenha a rota final em trechos claros, com setas e destaque do trecho focado
  const renderFinalRoute = useCallback(
    (map: maplibregl.Map, focusedId: string | null) => {
      if (!resultadoAlgoritmo) return;
      ensureLayers(map);

      const mainSrc = map.getSource(SOURCE_ROTA_MAIN) as maplibregl.GeoJSONSource | undefined;
      const returnSrc = map.getSource(SOURCE_ROTA_RETURN) as maplibregl.GeoJSONSource | undefined;
      const expSrc = map.getSource(SOURCE_EXPLORACAO) as maplibregl.GeoJSONSource | undefined;
      const selSrc = map.getSource(SOURCE_SELECIONADAS) as maplibregl.GeoJSONSource | undefined;

      expSrc?.setData(emptyLines());
      selSrc?.setData(emptyLines());

      const trechos =
        resultadoAlgoritmo.trechos && resultadoAlgoritmo.trechos.length > 0
          ? resultadoAlgoritmo.trechos
          : buildFallbackTrechos(resultadoAlgoritmo);

      const mainLegs = trechos.filter((t) => !t.isRetorno);
      const returnLegs = trechos.filter((t) => t.isRetorno);

      const mainFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = mainLegs.map((leg, i) => {
        const isFocused = focusedId !== null && leg.para === focusedId;
        const isDimmed = focusedId !== null && !isFocused;
        return {
          type: 'Feature',
          properties: {
            color: isFocused ? '#09090b' : toneForLeg(i, mainLegs.length),
            width: isFocused ? 4.8 : 3.4,
            opacity: isDimmed ? 0.2 : 0.92,
            casingWidth: isFocused ? 9.2 : 7.0,
            casingOpacity: isDimmed ? 0.35 : 0.92,
            arrowOpacity: isDimmed ? 0.14 : 0.95,
          },
          geometry: { type: 'LineString', coordinates: leg.coordinates },
        };
      });

      const returnFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = returnLegs.map((leg) => ({
        type: 'Feature',
        properties: {
          opacity: focusedId !== null ? 0.16 : 0.56,
        },
        geometry: { type: 'LineString', coordinates: leg.coordinates },
      }));

      mainSrc?.setData({ type: 'FeatureCollection', features: mainFeatures });
      returnSrc?.setData({ type: 'FeatureCollection', features: returnFeatures });
    },
    [resultadoAlgoritmo],
  );

  // Destaca marcador e trecho focado (ou restaura todos quando nada está focado)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    stopMarkersRef.current.forEach(({ el, marker }, id) => {
      if (id === paradaFocadaId) {
        el.classList.add('rb-marker-stop-active');
        el.style.opacity = '1';
        const lngLat = marker.getLngLat();
        map.flyTo({
          center: [lngLat.lng, lngLat.lat],
          zoom: Math.max(map.getZoom(), 14),
          duration: 600,
          padding: mapPadding(),
        });
        if (!marker.getPopup()?.isOpen()) marker.togglePopup();
      } else {
        el.classList.remove('rb-marker-stop-active');
        el.style.opacity = paradaFocadaId ? '0.62' : '1';
        if (marker.getPopup()?.isOpen()) marker.togglePopup();
      }
    });

    if (resultadoAlgoritmo && faseAnimacao === 'concluido' && mapLoadedRef.current) {
      renderFinalRoute(map, paradaFocadaId);
    }
  }, [paradaFocadaId, mapPadding, resultadoAlgoritmo, faseAnimacao, renderFinalRoute]);

  // Arcos suaves enquanto o modelo analisa os pontos candidatos (mapa totalmente aberto!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || algoritmoStatus !== 'curando_ia' || pois.length === 0) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const bounds = new maplibregl.LngLatBounds();
    if (origem) bounds.extend([origem.lng, origem.lat]);
    pois.forEach((p) => bounds.extend([p.lng, p.lat]));
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, { padding: mapPadding(), duration: 900, maxZoom: 13.8 });
    }

    if (reducedMotion || !origem) return;

    let thinkingRaf: number | null = null;
    let phase = 0;

    const buildArc = (
      from: [number, number],
      to: [number, number],
      curve: number,
    ): Array<[number, number]> => {
      const steps = 14;
      const mx = (from[0] + to[0]) / 2;
      const my = (from[1] + to[1]) / 2;
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const cx = mx - dy * curve;
      const cy = my + dx * curve;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const inv = 1 - t;
        pts.push([
          inv * inv * from[0] + 2 * inv * t * cx + t * t * to[0],
          inv * inv * from[1] + 2 * inv * t * cy + t * t * to[1],
        ]);
      }
      return pts;
    };

    const tick = () => {
      phase += 0.015;
      if (!mapLoadedRef.current) {
        thinkingRaf = requestAnimationFrame(tick);
        return;
      }
      ensureLayers(map);
      const src = map.getSource(SOURCE_EXPLORACAO) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
        const windowSize = 5;
        for (let k = 0; k < windowSize; k++) {
          const idx = Math.floor(phase * 1.8 + k * (pois.length / windowSize)) % pois.length;
          const p = pois[idx];
          const curve = (k % 2 === 0 ? 1 : -1) * 0.14;
          features.push({
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: buildArc([origem.lng, origem.lat], [p.lng, p.lat], curve),
            },
          });
        }
        src.setData({ type: 'FeatureCollection', features });
      }
      thinkingRaf = requestAnimationFrame(tick);
    };

    thinkingRaf = requestAnimationFrame(tick);

    return () => {
      if (thinkingRaf !== null) cancelAnimationFrame(thinkingRaf);
      const src = map.getSource(SOURCE_EXPLORACAO) as maplibregl.GeoJSONSource | undefined;
      src?.setData(emptyLines());
    };
  }, [algoritmoStatus, pois, origem, mapPadding]);

  // Limpa camadas quando o resultado é limpo
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    if (resultadoAlgoritmo || algoritmoStatus === 'curando_ia') return;

    [SOURCE_EXPLORACAO, SOURCE_SELECIONADAS, SOURCE_ROTA_MAIN, SOURCE_ROTA_RETURN].forEach((id) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      src?.setData(emptyLines());
    });
  }, [resultadoAlgoritmo, algoritmoStatus]);

  // Animação progressiva das linhas do algoritmo → rota final clara por trechos com setas
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !resultadoAlgoritmo) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const startDraw = () => {
      ensureLayers(map);

      if (faseAnimacao === 'concluido') {
        renderFinalRoute(map, paradaFocadaId);
        return;
      }

      if (faseAnimacao !== 'executando') return;

      const expSrc = map.getSource(SOURCE_EXPLORACAO) as maplibregl.GeoJSONSource | undefined;
      const selSrc = map.getSource(SOURCE_SELECIONADAS) as maplibregl.GeoJSONSource | undefined;
      const mainSrc = map.getSource(SOURCE_ROTA_MAIN) as maplibregl.GeoJSONSource | undefined;
      const returnSrc = map.getSource(SOURCE_ROTA_RETURN) as maplibregl.GeoJSONSource | undefined;

      const coordMap = new Map<string, Coordenadas>();
      if (origem) coordMap.set('origem', { lat: origem.lat, lng: origem.lng });
      pois.forEach((p) => coordMap.set(p.id, { lat: p.lat, lng: p.lng }));
      resultadoAlgoritmo.paradasComHorario.forEach((p) =>
        coordMap.set(p.poiId, { lat: p.lat, lng: p.lng }),
      );

      const passos = resultadoAlgoritmo.passos.filter((p) => p.tipo !== 'concluido');
      if (passos.length === 0) {
        renderFinalRoute(map, paradaFocadaId);
        setFaseAnimacao('concluido');
        return;
      }

      const exploradas: GeoJSON.Feature<GeoJSON.LineString>[] = [];
      const selecionadas: GeoJSON.Feature<GeoJSON.LineString>[] = [];

      mainSrc?.setData(emptyLines());
      returnSrc?.setData(emptyLines());
      expSrc?.setData(emptyLines());
      selSrc?.setData(emptyLines());

      let idx = 0;
      let segProgress = 0;
      let lastTime = 0;

      const stepFrame = (time: number) => {
        if (!lastTime) lastTime = time;
        const dt = Math.min(80, time - lastTime);
        lastTime = time;

        if (idx >= passos.length) {
          renderFinalRoute(map, paradaFocadaId);
          setFaseAnimacao('concluido');
          rafRef.current = null;
          return;
        }

        const passo = passos[idx];
        const a = coordMap.get(passo.de);
        const b = coordMap.get(passo.para);

        if (!a || !b || (a.lat === b.lat && a.lng === b.lng)) {
          idx++;
          segProgress = 0;
          rafRef.current = requestAnimationFrame(stepFrame);
          return;
        }

        const baseMs = passo.tipo === 'explorando' ? 160 : 380;
        const duracao = baseMs;
        segProgress = Math.min(1, segProgress + dt / duracao);

        const currLng = a.lng + (b.lng - a.lng) * segProgress;
        const currLat = a.lat + (b.lat - a.lat) * segProgress;

        const parcial: GeoJSON.Feature<GeoJSON.LineString> = {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [a.lng, a.lat],
              [currLng, currLat],
            ],
          },
        };

        if (passo.tipo === 'explorando') {
          expSrc?.setData({
            type: 'FeatureCollection',
            features: [...exploradas.slice(-5), parcial],
          });
        } else {
          selSrc?.setData({
            type: 'FeatureCollection',
            features: [...selecionadas, parcial],
          });
        }

        if (segProgress >= 1) {
          if (passo.tipo === 'explorando') exploradas.push(parcial);
          else selecionadas.push(parcial);
          idx++;
          segProgress = 0;
        }

        rafRef.current = requestAnimationFrame(stepFrame);
      };

      rafRef.current = requestAnimationFrame(stepFrame);
    };

    if (mapLoadedRef.current) startDraw();
    else map.once('load', startDraw);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [
    resultadoAlgoritmo,
    faseAnimacao,
    animacaoToken,
    origem,
    pois,
    paradaFocadaId,
    renderFinalRoute,
    setFaseAnimacao,
  ]);

  return (
    <>
      <div
        ref={containerRef}
        className={`fixed inset-0 z-0 h-full w-full bg-zinc-300 ${
          resultadoAlgoritmo ? 'rb-map-routed' : 'rb-map-idle'
        }`}
        aria-label="Mapa interativo do roteiro"
      />
      <div
        aria-hidden
        className={`pointer-events-none fixed inset-0 z-[1] transition-opacity duration-500 motion-reduce:transition-none ${
          resultadoAlgoritmo ? 'opacity-55' : 'opacity-100'
        }`}
        style={{
          background:
            'radial-gradient(circle at 58% 48%, rgba(9,9,11,0.06) 0%, rgba(9,9,11,0.22) 68%, rgba(9,9,11,0.44) 100%)',
        }}
      />
      <MicroSlatsOverlay active={!resultadoAlgoritmo && !processando} />
    </>
  );
}
