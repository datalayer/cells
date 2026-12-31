/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import react from '@vitejs/plugin-react';
import wasm from 'vite-plugin-wasm';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * JupyterLab and jupyter-react (through the agent's chat) import text the way webpack
 * reads it: a `?text` query on the JupyterLite service worker, and `.raw.css`
 * stylesheets as strings. Vite's spelling of both is `?raw`.
 */
function textQuery(): Plugin {
  return {
    name: 'cells-app-text-query',
    enforce: 'pre',
    async resolveId(source, importer) {
      const raw = source.includes('?text')
        ? source.replace('?text', '?raw')
        : source.endsWith('.raw.css')
          ? `${source}?raw`
          : undefined;
      if (raw === undefined) return null;
      const resolved = await this.resolve(raw, importer, { skipSelf: true });
      return resolved?.id ?? null;
    },
  };
}

/**
 * The interface `datalayer cells server` serves at `/`: built on the package's
 * source, as the examples are, into `app/dist` (`make build-app`), where
 * `datalayer_cells.host.ui_directory` finds it. `npm run dev:app` serves it on
 * :3078 against a `datalayer cells server` on :8798.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), wasm(), textQuery()],
  optimizeDeps: { exclude: ['loro-crdt', '@datalayer/loro-sync'] },
  define: { global: 'globalThis', __webpack_public_path__: '""', 'process.env': {} },
  worker: { format: 'es' },
  assetsInclude: ['**/*.whl'],
  resolve: {
    dedupe: ['react', 'react-dom', 'styled-components', '@primer/react'],
    alias: [
      // JupyterLab's stylesheets import each other with webpack's `~` prefix.
      { find: /^~(.*)$/, replacement: '$1' },
      {
        find: /^@datalayer\/cells\/plugin$/,
        replacement: fileURLToPath(new URL('../src/plugin/index.ts', import.meta.url)),
      },
      {
        find: /^@datalayer\/cells$/,
        replacement: fileURLToPath(new URL('../src/index.ts', import.meta.url)),
      },
      {
        find: /^@datalayer\/cells\/chrome$/,
        replacement: fileURLToPath(new URL('../src/chrome/index.ts', import.meta.url)),
      },
      {
        find: /^@datalayer\/cells\/charts$/,
        replacement: fileURLToPath(new URL('../src/charts/index.ts', import.meta.url)),
      },
    ],
  },
  server: {
    port: 3078,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/cells': 'http://127.0.0.1:8798',
      '/config': 'http://127.0.0.1:8798',
      // The workbooks' rooms: their door, and their websocket.
      '/api/cells': { target: 'http://127.0.0.1:8798', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'esnext',
    commonjsOptions: { transformMixedEsModules: true },
  },
});
