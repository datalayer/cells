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
 * workbooks. The bar above the open workbook draws what plugins contribute
 * to `WorkbookActions` (`CellsWorkbookBarPlugin` brings Export, Import and
 * Make a copy). The grids it opens run on the shell's own platform: a plugin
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
import { ShellView, WorkbookActions, WorkbookCatalog } from './points.js';
import { CellsWorkbookBarPlugin } from './workbookBar.js';
import {
  beginNewWorkbook,
  closeWorkbook,
  configureSpaceWorkbookRooms,
  configureWorkbookExamples,
  configureWorkbooksBackend,
  createWorkbook,
  getWorkbooksState,
  loadWorkbooks,
  openSpaceWorkbook,
  openWorkbook,
  openWorkbookModel,
  removeWorkbook,
  renameWorkbook,
  startWorkbook,
  type SpaceWorkbookRooms,
  type WorkbookExample,
  type WorkbooksSync,
} from './store.js';
import { NewWorkbookDialog, WorkbookList, WorkbookView } from './views.js';

/** The name of the Reactor shell plugin `CellsPlugin`. */
export const CELLS_PLUGIN_NAME = '@datalayer/cells';

/**
 * What `CellsPlugin` opens of the reader's spaces: their spreadsheets, as
 * workbooks of the list, each in its room when the plugin was given the
 * spaces' rooms (`spaces`), their edits saved back to the space. Contributed to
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
  /** The origin serving `/cells` (`datalayer cells server`), where the workbooks are kept; the page alone without it. */
  backendUrl?: string;
  /** What *New workbook* starts from, with a backend; an empty sheet without it. The create command's is empty unless it names an example. */
  starter?: CellsWorkbook;
  /** The backend's rooms (their door, and who this page is in them): its workbooks are then edited by every page showing them. */
  sync?: WorkbooksSync;
  /**
   * The rooms of the spreadsheets of a space (`datalayerWorkbookRooms` for the Datalayer
   * spaces): a spreadsheet of that source then opens in its room, edited with whoever else
   * has it open, or not at all. Without it, it is a copy saved back to its space.
   */
  spaces?: SpaceWorkbookRooms;
  /** The examples *New workbook* offers beside the starter, such as `CELLS_EXAMPLE_WORKBOOKS`; none by default. */
  examples: readonly WorkbookExample[];
  /** Where the *New workbook* dialog mounts: a slot the host renders once, at the root. */
  dialogSlot: string;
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
    sync: undefined,
    spaces: undefined,
    examples: [],
    dialogSlot: 'root',
  },
  dependencies: [CellsCorePlugin],
  contributionPoints: [WorkbookCatalog, WorkbookActions],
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
      registerCommand<
        { title?: string; example?: string } | undefined,
        { ok: true; id: string } | { ok: true; dialog: true }
      >({
        id: CELLS_COMMANDS.create,
        name: 'New workbook',
        description:
          'Choose a name and what to start from; with an argument, an empty workbook, or a copy of the example named, opened',
        category: 'Spreadsheets',
        execute: (argument) => {
          // From the palette: the dialog asks for the name and what to start from.
          if (argument === undefined) {
            beginNewWorkbook();
            return { ok: true as const, dialog: true as const };
          }
          const title =
            argument.title === undefined ? undefined : text(argument.title, 'The title');
          return {
            ok: true as const,
            id:
              argument.example === undefined
                ? createWorkbook(title)
                : startWorkbook({ title, example: text(argument.example, 'The example') }),
          };
        },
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
    configureWorkbookExamples(config.examples);
    configureSpaceWorkbookRooms(config.spaces);
    if (config.backendUrl !== undefined) {
      configureWorkbooksBackend({
        url: config.backendUrl,
        starter: config.starter,
        ...(config.sync !== undefined ? { sync: config.sync } : {}),
      });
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
        {
          id: 'cells-new-workbook-dialog',
          slot: config.dialogSlot,
          Component: NewWorkbookDialog as () => JSX.Element | null,
        },
      ],
    };
  },
});

/**
 * What a shell installs for spreadsheets: the Cells core, the built-ins, the
 * shell plugin, the open workbook's bar (its buttons, as commands and entries
 * of `WorkbookActions`), and the agent tools on the open workbook's grid (the `cells`
 * bundle of the reactor's `AgentTools` point, see `agentTools.ts`).
 */
export function cellsShellPlugins(config: Partial<CellsPluginConfig> = {}): PlatformInput[] {
  return [
    CellsCorePlugin,
    ...cellsBuiltins(),
    configurePlugin(CellsPlugin, config),
    CellsWorkbookBarPlugin,
    cellsAgentToolsPlugin({ model: openWorkbookModel }),
  ];
}

export * from './agentTools.js';
export { CELLS_EXAMPLE_WORKBOOKS } from './examples.js';
export {
  ShellView,
  WorkbookActions,
  WorkbookCatalog,
  type WorkbookAction,
  type WorkbookActionResult,
  type WorkbookBarTarget,
} from './points.js';
export * from './workbookBar.js';
export * from './store.js';
export * from './spaceRooms.js';
export * from './transfer.js';
export { NewWorkbookDialog, WorkbookBar, WorkbookList, WorkbookView } from './views.js';
export default CellsPlugin;
