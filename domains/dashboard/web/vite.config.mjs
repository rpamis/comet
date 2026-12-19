import { fileURLToPath } from 'node:url';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { demoAgentPlatforms } from './demo-agent-platforms.mjs';
import { dashboardFontScaleCss } from './src/font-scale.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  define: { 'globalThis.__COMET_DEMO_AGENT_PLATFORMS__': demoAgentPlatforms },
  publicDir: path.join(here, 'public'),
  plugins: [react(), tailwindcss()],
  css: { postcss: { plugins: [dashboardFontScaleCss()] } },
  build: {
    outDir: path.resolve(here, '../../../dist/domains/dashboard/web'),
    emptyOutDir: true,
    rollupOptions: {
      // jsdom is Node-only fallback for Vitest; never ship it in the dashboard bundle.
      external: ['jsdom'],
    },
  },
  optimizeDeps: {
    exclude: ['jsdom'],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:4399',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq, req) => {
            // Forward only the dev UI's own origin as the backend origin.
            if (req.headers.origin === `http://${req.headers.host}`) {
              proxyReq.setHeader('origin', 'http://localhost:4399');
            }
          });
        },
      },
    },
  },
});
