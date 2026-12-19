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
  publicDir: false,
  plugins: [react(), tailwindcss()],
  css: { postcss: { plugins: [dashboardFontScaleCss()] } },
  define: {
    'globalThis.__COMET_DEMO_AGENT_PLATFORMS__': demoAgentPlatforms,
    'globalThis.__COMET_DASHBOARD_EMBED__': 'true',
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    outDir: path.resolve(here, '../../../website/assets/dashboard-website-demo'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(here, 'src/website-demo-entry.jsx'),
      name: 'CometDashboardWebsiteBundle',
      formats: ['iife'],
      fileName: () => 'dashboard-website-demo.js',
    },
    rollupOptions: {
      external: ['jsdom'],
      output: {
        inlineDynamicImports: true,
        assetFileNames: (assetInfo) =>
          assetInfo.names?.some((name) => name.endsWith('.css'))
            ? 'dashboard-website-demo.css'
            : '[name][extname]',
      },
    },
  },
});
