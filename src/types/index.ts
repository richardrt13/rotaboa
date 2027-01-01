export type MeioLocomocao = 'carro' | 'pe' | 'bicicleta';
export type AlgoritmoStatus =
  | 'ocioso'
  | 'buscando_pois'
  | 'curando_ia'
  | 'calculando'
  | 'concluido'
  | 'erro';
export type FaseAnimacao = 'parado' | 'executando' | 'concluido';

export interface Coordenadas {
  lat: number;
  lng: number;
}

export interface CidadeSelecionada {
  nome: string;
  nomeCompleto: string;
  lat: number;
  lng: number;
  pais?: string;
  estado?: string;
  escopo?: 'cidade' | 'estado';
  bbox?: [number, number, number, number];
}

export interface OrigemSelecionada {
  lat: number;
  lng: number;
  nome: string;
}

export interface CuriosidadeCidade {
  titulo: string;
  texto: string;
}

export interface DiaPlanejado {
  numero: number;
  data: string; // YYYY-MM-DD
  rotulo: string; // ex: "Qui, 31 dez"
  tipoDia: 'unico' | 'chegada' | 'cheio' | 'partida';
  horaInicio: string; // HH:MM
  horaFim: string; // HH:MM
  orcamentoMin: number;
}

export interface EventoFixo {
  data: string; // YYYY-MM-DD
  inicioMin: number; // minutos desde 00:00 no fuso local do destino
  duracaoMin: number;
  tipo: 'esporte' | 'show' | 'teatro' | 'evento';
  liga?: string;
  arena?: string;
  url?: string;
}

export interface POI {
  id: string;
  nome: string;
  categoria: string;
  subtipo: string;
  grupo?: 'atracao' | 'gastronomia';
  lat: number;
  lng: number;
  endereco: string;
  tempoVisitaMin: number;
  abre?: string;
  fecha?: string;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  fonte?: 'osm' | 'mapbox';
  destaque?: number;
  potencialJoia?: boolean;
  iconePrincipal?: boolean;
  regiaoId?: string;
  regiaoNome?: string;
  papel?: string;
  motivo?: string;
  isHiddenGem?: boolean;
  refeicao?: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
  conferirHorarioFeriado?: boolean;
  inicioSugeridoMin?: number;
  obrigatoria?: boolean;
  eventoFixo?: EventoFixo;
}

export interface PassoAnimacao {
  id: number;
  tipo: 'explorando' | 'selecionado' | 'otimizando' | 'concluido';
  de: string;
  para: string;
  distanciaM: number;
  tempoMin: number;
  ordem?: number;
}

export interface ParadaComHorario {
  poiId: string;
  nome: string;
  categoria: string;
  grupo?: 'atracao' | 'gastronomia';
  endereco: string;
  lat: number;
  lng: number;
  ordem: number;
  chegadaMin: number;
  saidaMin: number;
  chegadaFormatada: string;
  saidaFormatada: string;
  tempoVisitaMin: number;
  tempoDeslocamentoMin: number;
  distanciaTrechoM: number;
  deslocamento?: import('../lib/travelComparison').ComparativoDeslocamento;
  abre?: string;
  fecha?: string;
  papel?: string;
  motivo?: string;
  isHiddenGem?: boolean;
  refeicao?: 'almoco' | 'jantar' | 'cafe' | 'nenhuma';
  conferirHorarioFeriado?: boolean;
  openingHoursRaw?: string;
  pais?: string;
  estado?: string;
  horarioDesconhecido?: boolean;
  obrigatoria?: boolean;
  eventoFixo?: EventoFixo;
}

export interface TrechoRota {
  indice: number;
  de: string;
  para: string;
  isRetorno: boolean;
  coordinates: Array<[number, number]>;
}

export interface ResultadoRota {
  id: string;
  numeroDia: number;
  data: string;
  rotuloDia: string;
  tipoDia: 'unico' | 'chegada' | 'cheio' | 'partida';
  horaInicio: string;
  horaFim: string;
  titulo: string;
  resumo: string;
  curadoPorIA: boolean;
  modeloIA?: string;
  paradasOrdenadas: string[];
  tempoTotalMin: number;
  tempoDeslocamentoTotalMin: number;
  tempoVisitaTotalMin: number;
  distanciaTotalM: number;
  tempoRetornoMin: number;
  distanciaRetornoM: number;
  retornoDeslocamento?: import('../lib/travelComparison').ComparativoDeslocamento;
  retornaOrigem: boolean;
  passos: PassoAnimacao[];
  polyline: Coordenadas[];
  rotaViaria: Array<[number, number]> | null;
  trechos?: TrechoRota[];
  paradasComHorario: ParadaComHorario[];
  tempoLivre?: Array<{ inicioMin: number; fimMin: number }>;
  clima?: import('../lib/weatherPlanning').PrevisaoDia;
  sugestaoClima?: import('../lib/weatherPlanning').SugestaoTrocaClima | null;
  fontePois: 'osm' | 'mapbox';
  fonteTrajeto: 'ors_directions' | 'estimativa_linear';
}

export interface ResultadoViagem {
  id: string;
  tituloViagem: string;
  resumoViagem: string;
  curadoPorIA: boolean;
  modeloIA?: string;
  fontePois: 'osm' | 'mapbox';
  aviso?: string;
  dias: ResultadoRota[];
}

export interface SugestaoLugar {
  id: string;
  titulo: string;
  nome: string;
  contexto: string;
  cidade: string;
  coordenadas: [number, number];
  tipo: string;
  tipoRaw: string;
  pais?: string;
  estado?: string;
  bbox?: [number, number, number, number];
}
