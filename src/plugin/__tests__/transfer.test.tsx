/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

// @vitest-environment jsdom

import { buildReactorFromPlugins } from '@datalayer/reactor';
import { registerReactor } from '@datalayer/reactor/react';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { serializeCellsFile } from '../../core/file.js';
import type { CellsWorkbook } from '../../core/format.js';
import { createCellsModel } from '../../core/model.js';
import {
  appendSheets,
  CELLS_AGENT_COMMANDS,
  CELLS_EXAMPLE_WORKBOOKS,
  cellsShellPlugins,
  configureWorkbookExamples,
  exampleOfWorkbook,
  getWorkbooksState,
  importWorkbookFile,
  openWorkbookExample,
  readWorkbookFile,
  removeWorkbook,
  renameWorkbook,
  resetWorkbooks,
  sheetFileName,
  sheetYaml,
  startWorkbook,
  workbookFileName,
  workbookModel,
  WorkbookList,
  WorkbookView,
  workbookYaml,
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

function shell() {
  const platform = buildReactorFromPlugins(
    cellsShellPlugins({ examples: CELLS_EXAMPLE_WORKBOOKS }),
  );
  platform.start();
  registerReactor(platform);
  return platform;
}

let root: Root | undefined;
beforeEach(() => resetWorkbooks());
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

const BUDGET = CELLS_EXAMPLE_WORKBOOKS[0];

/** A workbook of two sheets, `Data` and `Sum`, the second's formula reading the first. */
const TWO: CellsWorkbook = {
  version: 1,
  styles: [{}, { italic: true }],
  sheets: [
    { id: 's1', name: 'Data', rows: { 0: { cells: { 0: { v: 5, s: 1 } } } } },
    { id: 's2', name: 'Sum', rows: { 0: { cells: { 0: { f: 'Data!A1*2' } } } } },
  ],
};

describe('an example opened as itself', () => {
  it('is shown read-only, outside the list, and nothing in it changes', async () => {
    const platform = shell();
    const id = openWorkbookExample('monthly-budget');
    expect(id).toBe('example/monthly-budget');
    expect(getWorkbooksState()).toMatchObject({
      workbooks: [],
      open: id,
      example: 'monthly-budget',
    });
    expect(exampleOfWorkbook(id)).toBe(BUDGET);
    const model = workbookModel(id, platform);
    expect(model.readOnly).toBe(true);
    expect(model.value('s1', 1, 0)).toBe('Rent');
    const refused = model.dispatch({
      type: 'SET_CELLS',
      sheet: 's1',
      at: { row: 1, col: 0 },
      cells: [['Home']],
    });
    expect(refused.ok).toBe(false);
    expect(model.dispatch({ type: 'ADD_SHEET' } as never).ok).toBe(false);
    expect(() => model.startEdit()).toThrow('read-only');
    expect(() => renameWorkbook(id, 'Mine')).toThrow('make a copy to rename it');
    expect(() => removeWorkbook(id)).toThrow('nothing to delete');
    // The agent's writing tools are refused; reading is not.
    await expect(
      platform.executeCommand(CELLS_AGENT_COMMANDS.writeRange, { range: 'A2', values: [['x']] }),
    ).rejects.toThrow('read-only');
    expect(
      await platform.executeCommand(CELLS_AGENT_COMMANDS.readRange, { range: 'A2' }),
    ).toMatchObject({ values: [['Rent']] });
    expect(model.value('s1', 1, 0)).toBe('Rent');
    expect(() => importWorkbookFile(model, workbookYaml(TWO), 'replace')).toThrow(
      'read-only: make a copy',
    );
  });

  it('is copied to edit: the copy joins the list, editable, the example as it was', () => {
    const platform = shell();
    openWorkbookExample('monthly-budget');
    const copy = startWorkbook({ example: 'monthly-budget' });
    expect(getWorkbooksState().workbooks).toEqual([{ id: copy, title: 'Monthly budget' }]);
    expect(getWorkbooksState().example).toBeUndefined();
    const model = workbookModel(copy, platform);
    expect(model.readOnly).toBe(false);
    expect(
      model.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 1, col: 0 }, cells: [['Home']] })
        .ok,
    ).toBe(true);
    expect(workbookModel('example/monthly-budget', platform).value('s1', 1, 0)).toBe('Rent');
  });

  it('leaves when the examples change', () => {
    shell();
    openWorkbookExample('sales-pipeline');
    configureWorkbookExamples([BUDGET]);
    expect(getWorkbooksState().open).toBeNull();
    expect(() => openWorkbookExample('sales-pipeline')).toThrow(
      "There is no example 'sales-pipeline'",
    );
  });

  it('is listed under Examples, opens read-only: no toolbar, no import, a copy one press away', () => {
    shell();
    const list = mount(<WorkbookList />);
    const examples = list.querySelector('[data-cells-workbook-examples]')!;
    expect([...examples.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Monthly budget',
      'Sales pipeline',
      'Project tracker',
    ]);
    act(() => button(list, 'Monthly budget')!.click());
    act(() => root!.unmount());
    root = undefined;
    const view = mount(<WorkbookView />);
    expect(view.querySelector('[data-cells-read-only]')?.textContent).toContain('read-only');
    expect(view.querySelector('[data-cells-toolbar]')).toBeNull();
    expect(view.querySelector('[data-cells-formula-bar]')).toBeNull();
    expect(button(view, 'Add a sheet')).toBeUndefined();
    expect(button(view, 'Import')!.disabled).toBe(true);
    expect(button(view, 'Export')!.disabled).toBe(false);
    act(() => button(view, 'Make a copy')!.click());
    expect(getWorkbooksState().example).toBeUndefined();
    expect(view.querySelector('[data-cells-read-only]')).toBeNull();
    expect(view.querySelector('[data-cells-toolbar]')).not.toBeNull();
    expect(button(view, 'Import')!.disabled).toBe(false);
  });
});

describe('Export', () => {
  it('writes the whole workbook as YAML, and one sheet alone', () => {
    expect(parse(workbookYaml(TWO))).toEqual(TWO);
    const one = parse(sheetYaml(TWO, 's2'));
    expect(one).toEqual({ version: 1, sheet: TWO.sheets[1], styles: TWO.styles });
    expect(() => sheetYaml(TWO, 's9')).toThrow("There is no sheet 's9'");
    expect(readWorkbookFile(sheetYaml(TWO, 's2'))).toEqual({
      kind: 'sheet',
      workbook: { version: 1, styles: TWO.styles, sheets: [TWO.sheets[1]] },
    });
  });

  it('names its files after the workbook and the sheet', () => {
    expect(workbookFileName('example/monthly-budget')).toBe('monthly-budget.cells');
    expect(workbookFileName('workbook-1')).toBe('workbook-1.cells');
    expect(sheetFileName('notes/plan', 'Q1 Sales')).toBe('plan-q1-sales.sheet.yaml');
  });

  it('downloads from the bar, an example included', async () => {
    const platform = shell();
    const id = openWorkbookExample('monthly-budget');
    const texts: string[] = [];
    const names: string[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      // jsdom's Blob has no text(): read as a page would.
      const reader = new FileReader();
      reader.onload = () => texts.push(reader.result as string);
      reader.readAsText(blob);
      return 'blob:x';
    }) as never;
    URL.revokeObjectURL = vi.fn() as never;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    const view = mount(<WorkbookView />);
    act(() => button(view, 'Export')!.click());
    await vi.waitFor(() => expect(texts).toHaveLength(1));
    expect(names).toEqual(['monthly-budget.cells']);
    // What the grid holds, as it writes it.
    expect(parse(texts[0])).toEqual(workbookModel(id, platform).toJSON());
    expect(parse(texts[0]).sheets[0].name).toBe('Budget');
  });
});

describe('Import', () => {
  const model = () => createCellsModel({ data: BUDGET.data });

  it('replaces the whole workbook, from YAML or JSON', () => {
    const m = model();
    importWorkbookFile(m, workbookYaml(TWO), 'replace');
    expect(m.toJSON().sheets.map((s) => s.name)).toEqual(['Data', 'Sum']);
    expect(m.value('s2', 0, 0)).toBe(10);
    const again = model();
    importWorkbookFile(again, JSON.stringify(TWO), 'replace');
    expect(again.value('s2', 0, 0)).toBe(10);
  });

  it("adds a workbook's sheets after these: a clashing name renamed, its references and styles following", () => {
    const m = model();
    importWorkbookFile(m, workbookYaml(TWO), 'sheets');
    importWorkbookFile(m, workbookYaml(TWO), 'sheets');
    const sheets = m.toJSON().sheets;
    expect(sheets.map((s) => s.name)).toEqual(['Budget', 'Data', 'Sum', 'Data 2', 'Sum 2']);
    const sum2 = sheets[4];
    expect(sum2.rows[0].cells[0].f).toBe("'Data 2'!A1*2");
    expect(m.value(sum2.id, 0, 0)).toBe(10);
    // The italic style is appended once, and both Data sheets point at it.
    const styles = m.toJSON().styles!;
    const italic = styles.findIndex((s) => (s as { italic?: boolean }).italic === true);
    expect(styles.filter((s) => (s as { italic?: boolean }).italic === true)).toHaveLength(1);
    expect(sheets[1].rows[0].cells[0].s).toBe(italic);
    expect(sheets[3].rows[0].cells[0].s).toBe(italic);
    // The budget's own sheet is as it was.
    expect(m.value('s1', 7, 1)).toBe(3000);
    expect(new Set(sheets.map((s) => s.id)).size).toBe(5);
  });

  it('adds the sheet of a one-sheet export', () => {
    const m = model();
    importWorkbookFile(m, sheetYaml(BUDGET.data, 's1'), 'sheet');
    const sheets = m.toJSON().sheets;
    expect(sheets.map((s) => s.name)).toEqual(['Budget', 'Budget 2']);
    expect(m.value(sheets[1].id, 7, 3)).toBe(3000 - 3089);
  });

  it('refuses a file that does not fit the way, or that Cells does not read, and changes nothing', () => {
    const m = model();
    const before = JSON.stringify(m.toJSON());
    expect(() => importWorkbookFile(m, workbookYaml(TWO), 'sheet')).toThrow(
      'This file is a whole workbook (2 sheets), not a one-sheet export',
    );
    expect(() => importWorkbookFile(m, sheetYaml(TWO, 's1'), 'replace')).toThrow(
      "This file is one sheet ('Data'), not a workbook: add it as a sheet.",
    );
    expect(() => importWorkbookFile(m, sheetYaml(TWO, 's1'), 'sheets')).toThrow('not a workbook');
    expect(() => importWorkbookFile(m, 'sheets: [unclosed', 'replace')).toThrow(
      'This file is neither YAML nor JSON',
    );
    expect(() => importWorkbookFile(m, 'version: 2\nsheets: []\n', 'replace')).toThrow(
      'This file is not a workbook Cells reads: ',
    );
    expect(() =>
      importWorkbookFile(m, 'version: 1\nsheet: { id: s1, rows: {} }\n', 'sheet'),
    ).toThrow('This file is not a workbook Cells reads: ');
    expect(JSON.stringify(m.toJSON())).toBe(before);
  });

  it('appends without touching what it adds to', () => {
    const merged = appendSheets(BUDGET.data, TWO);
    expect(merged.sheets[0]).toBe(BUDGET.data.sheets[0]);
    expect(merged.sheets.map((s) => s.name)).toEqual(['Budget', 'Data', 'Sum']);
  });

  it('loads an uploaded file from the bar, and says a refusal', async () => {
    const platform = shell();
    const id = startWorkbook({ example: 'monthly-budget' });
    const view = mount(<WorkbookView />);
    const input = view.querySelector('input[type=file]') as HTMLInputElement;
    const upload = async (text: string, name: string) => {
      const file = new File([text], name);
      Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    await upload(sheetYaml(TWO, 's1'), 'data.sheet.yaml');
    await vi.waitFor(() =>
      expect(view.querySelector('[role=alert]')?.textContent).toContain('not a workbook'),
    );
    await upload(serializeCellsFile(TWO), 'two.cells');
    await vi.waitFor(() =>
      expect(view.querySelector('[role=status]')?.textContent).toContain(
        'two.cells: loaded in place of the workbook.',
      ),
    );
    expect(workbookModel(id, platform).value('s2', 0, 0)).toBe(10);
  });
});
