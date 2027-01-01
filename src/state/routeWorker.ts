import { calcularRotaOtima, type AlgoritmoEntrada } from '@/lib/routeCore';

self.onmessage = (e: MessageEvent<AlgoritmoEntrada>) => {
  try {
    const resultado = calcularRotaOtima(e.data);
    self.postMessage({ type: 'sucesso', payload: resultado });
  } catch (error) {
    self.postMessage({
      type: 'erro',
      payload: error instanceof Error ? error.message : String(error),
    });
  }
};
