/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

// @vitest-environment jsdom

import { buildReactorFromPlugins, contribution, definePlugin } from '@datalayer/reactor';
import { registerReactor } from '@datalayer/reactor/react';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeCellsFile } from '../../core/file.js';
import type { CellsWorkbook } from '../../core/format.js';
import { CellsCorePlugin, cellsBuiltins } from '../../core/reactor.js';
import {
  CELLS_EXAMPLE_WORKBOOKS,
  CELLS_WORKBOOK_BAR_COMMANDS,
  CELLS_WORKBOOK_BAR_PLUGIN_NAME,
  CellsPlugin,
  cellsShellPlugins,
  getWorkbooksState,
  openWorkbookExample,
  resetWorkbooks,
  startWorkbook,
  WorkbookActions,
  type WorkbookActionResult,
  workbookModel,
  WorkbookView,
} from '../index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as never;
});

/** A plugin of another package: a button of its own in the bar, and one more entry in *Export*. */
const stamped: string[] = [];
const StampPlugin = definePlugin({
  name: '@acme/stamp',
  commands: [
    {
      id: 'acme.stamp',
      name: 'Stamp the workbook',
      description: 'Mark the workbook as reviewed',
      execute: (): WorkbookActionResult => {
        stamped.push(getWorkbooksState().open ?? '');
        return { ok: true, message: 'Stamped.' };
      },
    },
    {
      id: 'acme.exportPdf',
      name: 'Export as PDF',
      description: 'Every sheet on a page',
      octicon: 'download',
      execute: (): never => {
        throw new Error('No printer here.');
      },
    },
  ],
  contributes: [
    contribution(
      WorkbookActions,
      { command: 'acme.stamp', label: 'Stamp' },
      { id: 'stamp', order: 5 },
    ),
    contribution(
      WorkbookActions,
      { command: 'acme.exportPdf', menu: 'Export' },
      { id: 'export-pdf', order: 25 },
    ),
    // Names a command nobody registered: left out of the bar.
    contribution(WorkbookActions, { command: 'acme.absent' }, { id: 'absent' }),
  ],
});

function shell(...more: Parameters<typeof buildReactorFromPlugins>[0]) {
  const platform = buildReactorFromPlugins([
    ...cellsShellPlugins({ examples: CELLS_EXAMPLE_WORKBOOKS }),
    ...more,
  ]);
  platform.start();
  registerReactor(platform);
  return platform;
}

let root: Root | undefined;
beforeEach(() => {
  resetWorkbooks();
  stamped.length = 0;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const mount = (element: JSX.Element) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host);
    root.render(element);
  });
  return host;
};

const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name,
  );

const bar = (host: HTMLElement) => host.querySelector('[data-cells-workbook-bar]') as HTMLElement;

const TWO: CellsWorkbook = {
  version: 1,
  sheets: [
    { id: 's1', name: 'Data', rows: { 0: { cells: { 0: { v: 5 } } } } },
    { id: 's2', name: 'Sum', rows: { 0: { cells: { 0: { f: 'Data!A1*2' } } } } },
  ],
};

describe('datalayer.cells.workbookAction', () => {
  it("holds the bar's entries, each naming a command of the bar's plugin", () => {
    const platform = shell();
    const entries = platform.getContributions(WorkbookActions);
    expect(entries.map((e) => e.id)).toEqual([
      'copy-example',
      'export-workbook',
      'export-sheet',
      'import-workbook',
      'import-sheets',
      'import-sheet',
    ]);
    expect(entries.map((e) => e.value.command).sort()).toEqual(
      Object.values(CELLS_WORKBOOK_BAR_COMMANDS).sort(),
    );
    for (const entry of entries)
      expect(platform.getCommand(entry.value.command)?.plugin).toBe(CELLS_WORKBOOK_BAR_PLUGIN_NAME);
    // The point is the shell plugin's, listed with no contributor too.
    expect(platform.getManifest(CellsPlugin.name)).toBeDefined();
  });

  it("draws another plugin's entries: a button of its own, and one more in a menu", async () => {
    const platform = shell(StampPlugin);
    const id = startWorkbook({ example: 'monthly-budget' });
    const view = mount(<WorkbookView />);
    expect(button(bar(view), 'Export')).toBeDefined();
    expect(button(bar(view), 'Import')).toBeDefined();
    expect(bar(view).querySelector('[data-command="acme.absent"]')).toBeNull();
    // Not an example: no copy to make.
    expect(button(bar(view), 'Make a copy')).toBeUndefined();
    await act(async () => button(bar(view), 'Stamp')!.click());
    await vi.waitFor(() =>
      expect(view.querySelector('[role=status]')?.textContent).toBe('Stamped.'),
    );
    expect(stamped).toEqual([id]);
    // What a command refuses is said under the bar.
    await expect(platform.executeCommand('acme.exportPdf')).rejects.toThrow('No printer here.');
    // Its plugin off, its entries leave the bar; the bar's own stay.
    act(() => platform.disable('@acme/stamp'));
    expect(button(bar(view), 'Stamp')).toBeUndefined();
    expect(button(bar(view), 'Export')).toBeDefined();
  });

  it("is empty of buttons without the bar's plugin: the view draws what is contributed", () => {
    const platform = buildReactorFromPlugins([CellsCorePlugin, ...cellsBuiltins(), CellsPlugin]);
    platform.start();
    registerReactor(platform);
    startWorkbook();
    const view = mount(<WorkbookView />);
    expect(platform.getContributions(WorkbookActions)).toEqual([]);
    expect(bar(view).querySelectorAll('button')).toHaveLength(0);
    // The grid and its own toolbar are there all the same.
    expect(view.querySelector('[data-cells-toolbar]')).not.toBeNull();
  });

  it('runs from the registry as from the bar: a file handed in, a read-only example refused', async () => {
    const platform = shell();
    const id = startWorkbook();
    // The grid's model is made when the workbook is first shown.
    workbookModel(id, platform);
    const said = await platform.executeCommand<unknown, WorkbookActionResult>(
      CELLS_WORKBOOK_BAR_COMMANDS.importWorkbook,
      { file: { name: 'two.cells', text: serializeCellsFile(TWO) } },
    );
    expect(said).toEqual({ ok: true, message: 'two.cells: loaded in place of the workbook.' });
    expect(workbookModel(id, platform).value('s2', 0, 0)).toBe(10);
    await expect(
      platform.executeCommand(CELLS_WORKBOOK_BAR_COMMANDS.importSheet, {
        file: { name: 'two.cells', text: serializeCellsFile(TWO) },
      }),
    ).rejects.toThrow('two.cells: This file is a whole workbook (2 sheets)');
    // Not an example: there is no copy to make.
    await expect(platform.executeCommand(CELLS_WORKBOOK_BAR_COMMANDS.copyExample)).rejects.toThrow(
      'not available',
    );

    const example = openWorkbookExample('monthly-budget');
    workbookModel(example, platform);
    await expect(
      platform.executeCommand(CELLS_WORKBOOK_BAR_COMMANDS.importWorkbook, {
        file: { name: 'two.cells', text: serializeCellsFile(TWO) },
      }),
    ).rejects.toThrow('not available');
    const view = mount(<WorkbookView />);
    expect(view.querySelector('[data-cells-read-only]')).not.toBeNull();
    expect((button(bar(view), 'Import') as HTMLButtonElement).disabled).toBe(true);
    act(() => button(bar(view), 'Make a copy')!.click());
    await vi.waitFor(() => expect(getWorkbooksState().workbooks).toHaveLength(2));
    expect(getWorkbooksState().open).not.toBe(example);
  });
});
