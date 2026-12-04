import type { ServerResponse } from 'node:http';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the frontend calls /api on its own origin and Vite proxies to the backend,
// so no CORS is needed. Set VITE_API_BASE_URL only when the API lives on another origin.
const API_TARGET = process.env.VITE_DEV_API_PROXY ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: false,
        configure: (proxy) => {
          // When the backend is down or still starting, answer with a clear JSON error instead of an empty 500,
          // so the UI can show "waiting for server" and retry.
          proxy.on('error', (_err, _req, res) => {
            const r = res as ServerResponse;
            if (r.headersSent || typeof r.writeHead !== 'function') return;
            r.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '2' });
            r.end(
              JSON.stringify({
                error: {
                  code: 'BACKEND_UNAVAILABLE',
                  message: `The VaultDrop server isn’t reachable at ${API_TARGET}. Start it with "npm run dev:backend".`,
                },
              }),
            );
          });
        },
      },
    },
  },
  build: { sourcemap: false },
});
