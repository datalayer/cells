/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import react from '@vitejs/plugin-react';
import wasm from 'vite-plugin-wasm';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * The interface `datalayer cells serve` serves at `/`: built on the package's
 * source, as the examples are, into `app/dist` (`make build-app`), where
 * `datalayer_cells.host.ui_directory` finds it. `npm run dev:app` serves it on
 * :3078 against a `datalayer cells serve` on :8798.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), wasm()],
  define: { global: 'globalThis', 'process.env': {} },
  worker: { format: 'es' },
  resolve: {
    alias: [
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
    proxy: { '/cells': 'http://127.0.0.1:8798', '/config': 'http://127.0.0.1:8798' },
  },
  build: { outDir: 'dist', emptyOutDir: true, target: 'esnext' },
});
