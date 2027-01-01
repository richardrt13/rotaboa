import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/styles/globals.css';
import App from './App';

// Recupera automaticamente de chunks JS obsoletos após um novo deploy (ex.: Safari iOS "Importing a module script failed.")
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    const guardKey = 'rotaboa-chunk-reload-once';
    if (window.sessionStorage.getItem(guardKey)) return;
    window.sessionStorage.setItem(guardKey, '1');
    event.preventDefault();
    window.location.reload();
  });
}

const queryClient = new QueryClient();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
);
