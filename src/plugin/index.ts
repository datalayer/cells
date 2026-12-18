/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * `@datalayer/cells/plugin`: workbooks in any Reactor shell, after
 * `@datalayer/decks/plugin`. The plugin adds a list of workbooks (sidebar
 * slot, with New, rename and delete), the open workbook with its toolbar,
 * formula bar and sheet tabs (main slot, and a "Spreadsheets" view in the
 * shell's selector), and commands to list, create, open, rename and delete
 * workbooks. The grids it opens run on the shell's own platform: a plugin
 * installed in the shell (a function, a command, a cell type) reaches every
 * open grid. `cellsShellPlugins()` is what a shell installs: the Cells core,
 * the built-ins and this plugin.
 *
 * @module plugin
 */

import {
  AgentTools,
  ArtifactOpeners,
  configurePlugin,
  contribution,
  definePlugin,
  type ArtifactOpener,
  type PlatformInput,
} from '@datalayer/reactor';
import type { ReactorReactOutput } from '@datalayer/reactor/react';
import type { JSX } from 'react';
import { CellsCorePlugin, cellsBuiltins } from '../core/reactor.js';
import type { CellsWorkbook } from '../core/format.js';
import {
  CELLS_WORKBOOK_COMMANDS,
  CELLS_WORKBOOK_TOOLS,
  cellsAgentToolsPlugin,
} from './agentTools.js';
import { ShellView, WorkbookCatalog } from './points.js';
import {
  closeWorkbook,
  configureWorkbooksBackend,
  createWorkbook,
  getWorkbooksState,
  loadWorkbooks,
  openSpaceWorkbook,
  openWorkbook,
  openWorkbookModel,
  removeWorkbook,
  renameWorkbook,
} from './store.js';
import { WorkbookList, WorkbookView } from './views.js';

/** The name of the Reactor shell plugin `CellsPlugin`. */
export const CELLS_PLUGIN_NAME = '@datalayer/cells';

/**
 * What `CellsPlugin` opens of the reader's spaces: their spreadsheets, as
 * workbooks of the list, their edits saved back to the space. Contributed to
 * the reactor's `ArtifactOpeners` point, which the spaces plugin hands an
 * artifact to.
 */
export const CELLS_ARTIFACT_OPENER: ArtifactOpener = {
  types: ['spreadsheet'],
  label: 'Open in Cells',
  octicon: 'table',
  open: async (request) => {
    await openSpaceWorkbook(request);
  },
};

/** The shell commands of `CellsPlugin`: list, create, open, rename and delete workbooks. */
export const CELLS_COMMANDS = {
  list: 'cells.workbooks.list',
  create: 'cells.workbooks.create',
  open: 'cells.workbooks.open',
  rename: 'cells.workbooks.rename',
  remove: 'cells.workbooks.remove',
} as const;

/** How `CellsPlugin` is configured in a shell. */
export interface CellsPluginConfig {
  /** Where the list renders. */
  listSlot: string;
  listOrder: number;
  /** Where the open workbook renders. */
  slot: string;
  /** Whether to contribute a "Spreadsheets" view to the shell's selector, and where. */
  shellView: boolean;
  shellViewOrder: number;
  /** The origin serving `/cells` (`datalayer cells serve`), where the workbooks are kept; the page alone without it. */
  backendUrl?: string;
  /** What *New workbook* starts from, with a backend; an empty sheet without it. The create command's is always empty. */
  starter?: CellsWorkbook;
}

const text = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`${what} is a non-empty string.`);
  return v;
};

/** The Reactor shell plugin (C7-05): the workbook list in the sidebar, the open workbook in the main slot, and the workbook commands. */
export const CellsPlugin = definePlugin<CellsPluginConfig, unknown, ReactorReactOutput>({
  name: CELLS_PLUGIN_NAME,
  version: '1.0.0',
  displayName: 'Spreadsheets',
  description: 'Workbooks in the shell: list them, open one, make a new one.',
  octicon: 'table',
  config: {
    listSlot: 'sidebar',
    listOrder: 10,
    slot: 'main',
    shellView: true,
    shellViewOrder: 45,
    backendUrl: undefined,
    starter: undefined,
  },
  dependencies: [CellsCorePlugin],
  contributionPoints: [WorkbookCatalog],
  contributes: [
    contribution(AgentTools, CELLS_WORKBOOK_TOOLS, { id: 'cells-workbooks' }),
    contribution(ArtifactOpeners, CELLS_ARTIFACT_OPENER, { id: 'cells' }),
  ],
  register: ({ registerCommand }) => {
    const undo = [
      registerCommand({
        id: CELLS_WORKBOOK_COMMANDS.list,
        name: 'Which workbooks there are',
        description: 'Every workbook, and the one open, which stays open',
        category: 'Spreadsheets',
        execute: () => ({
          workbooks: getWorkbooksState().workbooks,
          open: getWorkbooksState().open,
        }),
      }),
      registerCommand({
        id: CELLS_COMMANDS.list,
        name: 'Show the workbooks',
        description: 'Close the open workbook and list them all',
        category: 'Spreadsheets',
        execute: () => {
          closeWorkbook();
          return { ok: true, workbooks: getWorkbooksState().workbooks };
        },
      }),
      registerCommand<{ title?: string } | undefined, { ok: true; id: string }>({
        id: CELLS_COMMANDS.create,
        name: 'New workbook',
        description: 'An empty workbook, opened',
        category: 'Spreadsheets',
        execute: (argument) => ({ ok: true as const, id: createWorkbook(argument?.title) }),
      }),
      registerCommand<{ id: string } | undefined, { ok: true }>({
        id: CELLS_COMMANDS.open,
        name: 'Open a workbook',
        description: 'Show a workbook, by id',
        category: 'Spreadsheets',
        execute: (argument) => {
          openWorkbook(text(argument?.id, 'The id'));
          return { ok: true as const };
        },
      }),
      registerCommand<{ id: string; title: string } | undefined, { ok: true; id: string }>({
        id: CELLS_COMMANDS.rename,
        name: 'Rename a workbook',
        description: 'A new title for a workbook, by id',
        category: 'Spreadsheets',
        execute: (argument) => ({
          ok: true as const,
          id: renameWorkbook(text(argument?.id, 'The id'), text(argument?.title, 'The title')),
        }),
      }),
      registerCommand<{ id: string } | undefined, { ok: true }>({
        id: CELLS_COMMANDS.remove,
        name: 'Delete a workbook',
        description: 'Remove a workbook from the list, by id',
        category: 'Spreadsheets',
        execute: (argument) => {
          removeWorkbook(text(argument?.id, 'The id'));
          return { ok: true as const };
        },
      }),
    ];
    return () => undo.forEach((fn) => fn());
  },
  build: ({ config, contribute }) => {
    if (config.shellView)
      contribute(
        ShellView,
        { id: 'spreadsheets', title: 'Spreadsheets', order: config.shellViewOrder },
        { id: 'spreadsheets-view' },
      );
    if (config.backendUrl !== undefined) {
      configureWorkbooksBackend({ url: config.backendUrl, starter: config.starter });
      void loadWorkbooks();
    }
    return {
      components: [
        {
          id: 'cells-workbook-list',
          slot: config.listSlot,
          order: config.listOrder,
          Component: WorkbookList as () => JSX.Element,
        },
        {
          id: 'cells-workbook-view',
          slot: config.slot,
          Component: WorkbookView as () => JSX.Element,
        },
      ],
    };
  },
});

/**
 * What a shell installs for spreadsheets: the Cells core, the built-ins, the
 * shell plugin, and the agent tools on the open workbook's grid (the `cells`
 * bundle of the reactor's `AgentTools` point, see `agentTools.ts`).
 */
export function cellsShellPlugins(config: Partial<CellsPluginConfig> = {}): PlatformInput[] {
  return [
    CellsCorePlugin,
    ...cellsBuiltins(),
    configurePlugin(CellsPlugin, config),
    cellsAgentToolsPlugin({ model: openWorkbookModel }),
  ];
}

export * from './agentTools.js';
export { ShellView, WorkbookCatalog } from './points.js';
export * from './store.js';
export { WorkbookList, WorkbookView } from './views.js';
export default CellsPlugin;
