/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The open workbook's bar, as a plugin: every button of it is a Reactor
 * command (so a palette, a keyboard or an agent runs it too) and an entry
 * of the `datalayer.cells.workbookAction` point, which the bar draws.
 * Another plugin adds its own button the same way; this one off, the bar is
 * empty of them.
 *
 * - *Export*: the workbook as its `.cells` file, or the sheet shown alone;
 * - *Import*: a file in place of the workbook, its sheets added, or a sheet
 *   added;
 * - *Make a copy*, for an example shown as itself, read-only.
 *
 * Each command acts on the workbook that is open.
 *
 * @module plugin/workbookBar
 */

import { contribution, definePlugin } from '@datalayer/reactor';
import { CELLS_FILE_MEDIA_TYPE, serializeCellsFile } from '../core/file.js';
import type { CellsModel } from '../core/model.js';
import { WorkbookActions, type WorkbookActionResult } from './points.js';
import { exampleOfWorkbook, getWorkbooksState, openWorkbookModel, startWorkbook } from './store.js';
import {
  importWorkbookFile,
  sheetFileName,
  sheetYaml,
  type WorkbookImportWay,
  workbookFileName,
} from './transfer.js';

/** The name of the plugin of the open workbook's bar. */
export const CELLS_WORKBOOK_BAR_PLUGIN_NAME = '@datalayer/cells/workbook-bar';

/** The commands of the open workbook's bar. */
export const CELLS_WORKBOOK_BAR_COMMANDS = {
  exportWorkbook: 'cells.workbook.export',
  exportSheet: 'cells.workbook.exportSheet',
  importWorkbook: 'cells.workbook.import',
  importSheets: 'cells.workbook.importSheets',
  importSheet: 'cells.workbook.importSheet',
  copyExample: 'cells.workbook.copyExample',
} as const;

/** What an import reads: a workbook's `.cells` file, or a YAML or JSON spec. */
export const WORKBOOK_IMPORT_ACCEPT = '.cells,.yaml,.yml,.json,application/yaml,application/json';

/** A file handed to an import command: its name, and its text. */
export interface WorkbookImportFile {
  readonly name: string;
  readonly text: string;
}

const IMPORTED: Record<WorkbookImportWay, string> = {
  replace: 'loaded in place of the workbook',
  sheets: 'its sheets added',
  sheet: 'its sheet added',
};

/** The workbook that is open, and its model; refused when none is. */
function opened(): { id: string; model: CellsModel } {
  const id = getWorkbooksState().open;
  const model = openWorkbookModel();
  if (id === null || model === undefined) throw new Error('No workbook is open.');
  return { id, model };
}

/** Hand the browser a text file to save. */
function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Ask for a file; nothing when the picker is closed without one. */
function pickFile(): Promise<WorkbookImportFile | undefined> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = WORKBOOK_IMPORT_ACCEPT;
    input.addEventListener('cancel', () => resolve(undefined));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file === undefined) resolve(undefined);
      else file.text().then((text) => resolve({ name: file.name, text }), reject);
    });
    input.click();
  });
}

/** Import a file into the open workbook one way: the file handed in, or one asked for. */
async function importAs(
  way: WorkbookImportWay,
  argument: { file?: WorkbookImportFile } | undefined,
): Promise<WorkbookActionResult> {
  const { model } = opened();
  const file = argument?.file ?? (await pickFile());
  if (file === undefined) return { ok: true };
  try {
    importWorkbookFile(model, file.text, way);
  } catch (failure) {
    throw new Error(
      `${file.name}: ${failure instanceof Error ? failure.message : String(failure)}`,
    );
  }
  return { ok: true, message: `${file.name}: ${IMPORTED[way]}.` };
}

/** Whether the open workbook takes changes. */
const editable = (): boolean => !opened().model.readOnly;

type ImportArgument = { file?: WorkbookImportFile } | undefined;

/**
 * The plugin of the open workbook's bar: its commands, and their entries at
 * `datalayer.cells.workbookAction`.
 */
export const CellsWorkbookBarPlugin = definePlugin({
  name: CELLS_WORKBOOK_BAR_PLUGIN_NAME,
  version: '1.0.0',
  displayName: 'Spreadsheets: workbook bar',
  description: 'Export, Import and Make a copy, above the open workbook.',
  octicon: 'download',
  commands: [
    {
      id: CELLS_WORKBOOK_BAR_COMMANDS.exportWorkbook,
      name: 'Export the workbook',
      description: 'Every sheet, as a .cells file',
      octicon: 'download',
      category: 'Spreadsheets',
      execute: (): WorkbookActionResult => {
        const { id, model } = opened();
        download(workbookFileName(id), CELLS_FILE_MEDIA_TYPE, serializeCellsFile(model.toJSON()));
        return { ok: true };
      },
    },
    {
      id: CELLS_WORKBOOK_BAR_COMMANDS.exportSheet,
      name: 'Export this sheet',
      description: 'The sheet shown alone, as a YAML spec',
      octicon: 'download',
      category: 'Spreadsheets',
      execute: (): WorkbookActionResult => {
        const { id, model } = opened();
        const sheet = model.selection.sheet;
        download(
          sheetFileName(id, model.sheet(sheet).name),
          'application/yaml',
          sheetYaml(model.toJSON(), sheet),
        );
        return { ok: true };
      },
    },
    {
      id: CELLS_WORKBOOK_BAR_COMMANDS.importWorkbook,
      name: 'Import a workbook',
      description: 'In place of the whole workbook',
      octicon: 'upload',
      category: 'Spreadsheets',
      isEnabled: editable,
      execute: (argument: ImportArgument) => importAs('replace', argument),
    },
    {
      id: CELLS_WORKBOOK_BAR_COMMANDS.importSheets,
      name: "Import a workbook's sheets",
      description: 'Every sheet of a workbook, after these',
      octicon: 'upload',
      category: 'Spreadsheets',
      isEnabled: editable,
      execute: (argument: ImportArgument) => importAs('sheets', argument),
    },
    {
      id: CELLS_WORKBOOK_BAR_COMMANDS.importSheet,
      name: 'Import a sheet',
      description: 'The sheet of a one-sheet export, after these',
      octicon: 'upload',
      category: 'Spreadsheets',
      isEnabled: editable,
      execute: (argument: ImportArgument) => importAs('sheet', argument),
    },
    {
      id: CELLS_WORKBOOK_BAR_COMMANDS.copyExample,
      name: 'Make a copy of the example',
      description: 'A workbook of the list, started from the example shown, to edit',
      octicon: 'copy',
      category: 'Spreadsheets',
      isEnabled: () => exampleOfWorkbook(opened().id) !== undefined,
      execute: (): WorkbookActionResult => {
        const example = exampleOfWorkbook(opened().id);
        if (example === undefined) throw new Error('The open workbook is not an example.');
        startWorkbook({ example: example.id });
        return { ok: true };
      },
    },
  ],
  contributes: [
    contribution(
      WorkbookActions,
      {
        command: CELLS_WORKBOOK_BAR_COMMANDS.copyExample,
        label: 'Make a copy',
        primary: true,
        side: 'start',
        shown: (workbook) => workbook.example !== undefined,
      },
      { id: 'copy-example', order: 10 },
    ),
    contribution(
      WorkbookActions,
      { command: CELLS_WORKBOOK_BAR_COMMANDS.exportWorkbook, menu: 'Export' },
      { id: 'export-workbook', order: 20 },
    ),
    contribution(
      WorkbookActions,
      { command: CELLS_WORKBOOK_BAR_COMMANDS.exportSheet, menu: 'Export' },
      { id: 'export-sheet', order: 21 },
    ),
    contribution(
      WorkbookActions,
      {
        command: CELLS_WORKBOOK_BAR_COMMANDS.importWorkbook,
        menu: 'Import',
        file: { accept: WORKBOOK_IMPORT_ACCEPT, label: 'The workbook file to import' },
      },
      { id: 'import-workbook', order: 30 },
    ),
    contribution(
      WorkbookActions,
      {
        command: CELLS_WORKBOOK_BAR_COMMANDS.importSheets,
        menu: 'Import',
        label: 'Add its sheets',
        file: { accept: WORKBOOK_IMPORT_ACCEPT, label: 'The workbook file to import' },
      },
      { id: 'import-sheets', order: 31 },
    ),
    contribution(
      WorkbookActions,
      {
        command: CELLS_WORKBOOK_BAR_COMMANDS.importSheet,
        menu: 'Import',
        label: 'Add a sheet',
        file: { accept: WORKBOOK_IMPORT_ACCEPT, label: 'The workbook file to import' },
      },
      { id: 'import-sheet', order: 32 },
    ),
  ],
});
