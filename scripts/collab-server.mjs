/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The rooms server of the collaboration example and of the two-page tests:
 * the Node relay of `@datalayer/loro-sync` (`@datalayer/loro-sync/server`),
 * which keeps rooms in memory and seeds no spreadsheet, so the first peer of
 * a room seeds it.
 *
 *     node scripts/collab-server.mjs            # ws://127.0.0.1:1236/spreadsheet/<id>
 *     PORT=1240 HOST=0.0.0.0 node scripts/collab-server.mjs
 *
 * Then open the examples (`make examples`), the Collaboration page, and
 * connect both panes to ws://127.0.0.1:1236; or open the page in two windows.
 * `datalayer cells server` serves its workbooks' rooms itself, kept on disk.
 */

import { register } from 'node:module';

// loro-sync's `lib/` imports its own modules without an extension
// (`from './relay'`), which bundlers resolve and plain Node refuses
// (ERR_MODULE_NOT_FOUND): a relative specifier without one is retried with `.js`,
// and one that names a folder (`from './notebook'`, ERR_UNSUPPORTED_DIR_IMPORT)
// with the folder's `index.js`.
register(
  'data:text/javascript,' +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (error?.code === 'ERR_MODULE_NOT_FOUND' && relative && !specifier.endsWith('.js'))
      return next(specifier + '.js', context);
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT' && relative)
      return next(specifier.replace(/\\/+$/, '') + '/index.js', context);
    throw error;
  }
}`),
);
const { startRelayServer } = await import('@datalayer/loro-sync/server');

/** Start the relay; resolves with `{ url, close(), relay }`. */
export function startRoomsServer({ port = 1236, host = '127.0.0.1' } = {}) {
  return startRelayServer({ port, host });
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const { url } = await startRoomsServer({
    port: Number(process.env.PORT ?? 1236),
    host: process.env.HOST ?? '127.0.0.1',
  });
  console.log(`Datalayer Cells rooms: ${url}/spreadsheet/<id>`);
}
