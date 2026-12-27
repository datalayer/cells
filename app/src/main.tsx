/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The interface of `datalayer cells server`, two views read from the address:
 *
 * - `/` and `/cells/<id>`: the shell (`App.tsx`), the workbooks of the store
 *   or the open one, saved back through the API as it changes;
 * - `/cells/<id>/print?sheet=&theme=&mode=`: the print view (`PrintPage.tsx`).
 */

import { ThemedProvider, useThemeStore } from '@datalayer/primer-addons';
import * as Reactor from '@datalayer/reactor';
import { setReactorSharedModules } from '@datalayer/reactor';
import * as ReactorReact from '@datalayer/reactor/react';
import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import type { WorkbooksSync } from '@datalayer/cells/plugin';
import App, { type CellsHostConfig } from './App';
import { PrintPage } from './PrintPage';
import {
  readPageAgentMcpServer,
  readPageAgentSandbox,
} from '@datalayer/agent-runtimes/lib/agents/plugins/page-agent/index.js';

/** What an extension installed beside the server may borrow: one React for the page, whose hooks work. */
setReactorSharedModules({
  react: React,
  '@datalayer/reactor': Reactor,
  '@datalayer/reactor/react': ReactorReact,
});

/** Metal, dark, until the reader picks another theme: applied once, then the choice is theirs (as Decks and Docs). */
const DEFAULT_THEME_APPLIED = 'datalayer-cells-default-theme';

function applyDefaultTheme(): void {
  if (window.localStorage.getItem(DEFAULT_THEME_APPLIED) === 'metal-dark') return;
  const store = useThemeStore.getState();
  store.setTheme('metal', false);
  store.setColorMode('dark');
  window.localStorage.setItem(DEFAULT_THEME_APPLIED, 'metal-dark');
}

/**
 * The rooms as `/config` describes them: `{door, kind, user: {id, name, color}}`. The user is the
 * one the server was started as; `?as=Name` in the address claims another name for this window
 * (two people on one server, or one person trying it in two windows). Nothing checks a name here.
 */
function readSync(described: unknown): WorkbooksSync {
  const sync = described as {
    door?: unknown;
    user?: { id?: unknown; name?: unknown; color?: unknown };
  };
  const user = sync.user;
  if (
    typeof sync.door !== 'string' ||
    typeof user?.id !== 'string' ||
    typeof user.name !== 'string' ||
    typeof user.color !== 'string'
  )
    throw new Error('The server described its rooms in a way this page cannot read.');
  const claimed = new URLSearchParams(window.location.search).get('as')?.trim();
  if (!claimed)
    return { door: sync.door, user: { id: user.id, name: user.name, color: user.color } };
  const slug = claimed.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  let hash = 0;
  for (const ch of claimed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return {
    door: sync.door,
    user: {
      id: `local:${slug}`,
      name: claimed,
      color: CLAIMED_COLORS[hash % CLAIMED_COLORS.length],
    },
  };
}

/** The colours a claimed name gets one of: the server's own palette. */
const CLAIMED_COLORS = [
  '#0969da',
  '#1a7f37',
  '#9a6700',
  '#bc4c00',
  '#cf222e',
  '#bf3989',
  '#8250df',
  '#1b7c83',
];

/** Where the inference service is, as the server was started: asked first, because the reactor is built once. */
async function hostConfig(): Promise<CellsHostConfig> {
  let body: { ai_inference_url?: unknown; sandbox?: unknown; mcp_server?: unknown; sync?: unknown };
  try {
    const response = await fetch('/config', {
      headers: { Accept: 'application/json' },
      // The page waits for this answer: not for one that never comes.
      signal: AbortSignal.timeout(3000),
    });
    body = (await response.json()) as typeof body;
  } catch {
    return {};
  }
  return {
    ...(typeof body.ai_inference_url === 'string' ? { aiInferenceUrl: body.ai_inference_url } : {}),
    // The agent's code sandbox, which `cells server` runs: a description this
    // page cannot read fails here, said, rather than leaving the agent without it.
    sandbox: readPageAgentSandbox(body.sandbox),
    // The agent's MCP server, which `cells server` serves at /mcp: the file
    // tools of its folder. A description this page cannot read fails here.
    mcpServer: readPageAgentMcpServer(body.mcp_server),
    // The workbooks' rooms: a description this page cannot read fails here, said.
    ...(body.sync !== undefined && body.sync !== null ? { sync: readSync(body.sync) } : {}),
  };
}

const root = createRoot(document.getElementById('root')!);
const print = /^\/cells\/(.+?)\/print\/?$/.exec(window.location.pathname);

if (print) {
  root.render(
    <StrictMode>
      <PrintPage id={print[1]} />
    </StrictMode>,
  );
} else {
  applyDefaultTheme();
  void hostConfig().then((config) =>
    root.render(
      <StrictMode>
        <ThemedProvider useStore={useThemeStore}>
          <App config={config} />
        </ThemedProvider>
      </StrictMode>,
    ),
  );
}
