import fs from 'fs';
import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload muito grande'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function localApiPlugin(): Plugin {
  return {
    name: 'rotaboa-local-api',
    configureServer(server: ViteDevServer) {
      const env = loadEnv(server.config.mode, process.cwd(), '');
      for (const [key, value] of Object.entries(env)) {
        if (process.env[key] === undefined) {
          process.env[key] = value;
        }
      }

      const routes: Record<string, string> = {
        '/api/places': '/api/places.ts',
        '/api/geocode': '/api/geocode.ts',
        '/api/pois': '/api/pois.ts',
        '/api/route': '/api/route.ts',
        '/api/matrix': '/api/matrix.ts',
        '/api/weather': '/api/weather.ts',
        '/api/curate': '/api/curate.ts',
        '/api/curiosities': '/api/curiosities.ts',
        '/api/trips': '/api/trips.ts',
        '/api/events': '/api/events.ts',
      };

      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        if (!req.url) return next();
        const url = new URL(req.url, 'http://localhost');

        // Serve o worker ESM do MapLibre v6 sem injeção de `/@vite/client` em dev
        // (mantém `?url` passando pelo Vite para retornar `export default "/node_modules/..."`)
        if (
          url.pathname === '/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs' &&
          !url.searchParams.has('url')
        ) {
          const workerPath = path.resolve(
            __dirname,
            'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs',
          );
          if (fs.existsSync(workerPath)) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(workerPath).pipe(res);
            return;
          }
        }

        const modulePath = routes[url.pathname];
        if (!modulePath) return next();

        try {
          const mod = await server.ssrLoadModule(modulePath);
          const handler = mod.default as (r: unknown, s: unknown) => Promise<void>;

          const query: Record<string, string> = {};
          url.searchParams.forEach((value, key) => {
            query[key] = value;
          });

          const method = req.method || 'GET';
          const body = method === 'POST' || method === 'PUT' ? await readJsonBody(req) : undefined;

          let statusCode = 200;
          const mockRes = {
            status(code: number) {
              statusCode = code;
              return mockRes;
            },
            json(payload: unknown) {
              res.statusCode = statusCode;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(payload));
              return mockRes;
            },
          };

          await handler({ method, query, body, headers: req.headers }, mockRes);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Erro interno na API local' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApiPlugin()],
  server: {
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/maplibre-gl')) return 'maplibre';
          if (id.includes('node_modules/opening_hours') || id.includes('node_modules/@photostructure/tz-lookup')) {
            return 'geo-hours';
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/@tanstack/') ||
            id.includes('node_modules/zustand/')
          ) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/lucide-react') || id.includes('node_modules/@ui-sdk/')) {
            return 'ui-vendor';
          }
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
