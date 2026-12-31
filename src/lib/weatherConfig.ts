export interface WeatherThresholds {
  chuva: {
    /** Probabilidade mínima de chuva (%) para considerar a hora chuvosa. */
    probabilidadeMin: number;
    /** Precipitação mínima (mm/h) para considerar a hora chuvosa. */
    precipitacaoMmMin: number;
  };
  calorForte: {
    /** Temperatura do ar (°C) considerada calor forte no meio do dia. */
    temperaturaCMin: number;
    /** Sensação térmica (°C) considerada calor forte no meio do dia. */
    sensacaoCMin: number;
    /** Início da janela de pico solar em minutos desde 00:00 (11:30 = 690). */
    meioDiaInicioMin: number;
    /** Fim da janela de pico solar em minutos desde 00:00 (15:30 = 930). */
    meioDiaFimMin: number;
  };
  muitoNublado: {
    /** Nebulosidade mínima (%) para tentar mover mirantes. */
    nebulosidadeMin: number;
  };
}

export const DEFAULT_WEATHER_THRESHOLDS: WeatherThresholds = {
  chuva: {
    probabilidadeMin: 60,
    precipitacaoMmMin: 1.0,
  },
  calorForte: {
    temperaturaCMin: 33,
    sensacaoCMin: 35,
    meioDiaInicioMin: 11 * 60 + 30, // 11:30
    meioDiaFimMin: 15 * 60 + 30, // 15:30
  },
  muitoNublado: {
    nebulosidadeMin: 80,
  },
};

export const OPEN_METEO_MAX_DAYS = 16;
export const OPEN_METEO_HOURLY_VARS = [
  'temperature_2m',
  'apparent_temperature',
  'precipitation_probability',
  'precipitation',
  'cloud_cover',
  'weather_code',
] as const;

export const OPEN_METEO_ATTRIBUTION_TEXT = 'Dados meteorológicos por Open-Meteo.com';
export const OPEN_METEO_ATTRIBUTION_URL = 'https://open-meteo.com/';
export const OPEN_METEO_TERMS_URL = 'https://open-meteo.com/en/terms';
