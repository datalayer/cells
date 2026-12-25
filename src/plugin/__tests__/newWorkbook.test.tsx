/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

// @vitest-environment jsdom

import { buildReactorFromPlugins } from '@datalayer/reactor';
import { registerReactor } from '@datalayer/reactor/react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { validateWorkbook } from '../../core/format.js';
import {
  beginNewWorkbook,
  CELLS_COMMANDS,
  CELLS_EXAMPLE_WORKBOOKS,
  CELLS_WORKBOOK_TOOLS,
  cellsShellPlugins,
  configureWorkbookExamples,
  getWorkbookExamples,
  getWorkbooksState,
  NewWorkbookDialog,
  resetWorkbooks,
  startWorkbook,
  workbookModel,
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

function shell(examples = CELLS_EXAMPLE_WORKBOOKS) {
  const platform = buildReactorFromPlugins(cellsShellPlugins({ examples }));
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
});

const byId = (id: string) => CELLS_EXAMPLE_WORKBOOKS.find((e) => e.id === id)!;

describe('the example workbooks', () => {
  it('are three workbooks Cells reads, each named and described', () => {
    expect(CELLS_EXAMPLE_WORKBOOKS.map((e) => e.id)).toEqual([
      'monthly-budget',
      'sales-pipeline',
      'project-tracker',
    ]);
    for (const example of CELLS_EXAMPLE_WORKBOOKS) {
      expect(example.name).not.toBe('');
      expect(example.description).not.toBe('');
      expect(() => validateWorkbook(example.data)).not.toThrow();
      // Small: they ship with the page.
      expect(JSON.stringify(example.data).length).toBeLessThan(6000);
    }
  });

  it('compute: the totals, the pipeline by stage, the share done', () => {
    const platform = shell();
    const budget = workbookModel(startWorkbook({ example: 'monthly-budget' }), platform);
    expect(budget.value('s1', 7, 1)).toBe(3000);
    expect(budget.value('s1', 7, 3)).toBe(3000 - 3089);
    const pipeline = workbookModel(startWorkbook({ example: 'sales-pipeline' }), platform);
    expect(pipeline.value('s1', 12, 1)).toBe(23500);
    expect(pipeline.value('s1', 13, 2)).toBe(18000);
    expect(pipeline.sheet('s1').charts.size).toBe(1);
    const tracker = workbookModel(startWorkbook({ example: 'project-tracker' }), platform);
    expect(tracker.value('s1', 7, 1)).toBe(2);
    expect(tracker.value('s1', 8, 1)).toBeCloseTo(0.56);
  });
});

describe('New workbook', () => {
  it('reaches the store through the plugin config; two examples with one id are refused', () => {
    shell();
    expect(getWorkbookExamples()).toBe(CELLS_EXAMPLE_WORKBOOKS);
    const one = byId('monthly-budget');
    expect(() => configureWorkbookExamples([one, one])).toThrow(
      "Two examples have the id 'monthly-budget'.",
    );
  });

  it('from the palette, opens the dialog; with an argument, creates', async () => {
    const platform = shell();
    expect(await platform.executeCommand(CELLS_COMMANDS.create)).toEqual({
      ok: true,
      dialog: true,
    });
    expect(getWorkbooksState()).toEqual({ workbooks: [], open: null, creating: true });
    const made = (await platform.executeCommand(CELLS_COMMANDS.create, { title: 'Scratch' })) as {
      id: string;
    };
    // The command's workbook is empty without an example.
    expect(workbookModel(made.id, platform).toJSON().sheets[0].rows).toEqual({});
  });

  it('makes a copy of an example under the name given, the example left as it is', async () => {
    const platform = shell();
    const before = JSON.stringify(byId('monthly-budget').data);
    const made = (await platform.executeCommand(CELLS_COMMANDS.create, {
      title: 'Budget, January',
      example: 'monthly-budget',
    })) as { id: string };
    expect(getWorkbooksState().workbooks).toEqual([{ id: made.id, title: 'Budget, January' }]);
    expect(getWorkbooksState().open).toBe(made.id);
    const model = workbookModel(made.id, platform);
    expect(model.value('s1', 1, 0)).toBe('Rent');
    model.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 1, col: 0 }, cells: [['Home']] });
    expect(model.value('s1', 1, 0)).toBe('Home');
    expect(JSON.stringify(byId('monthly-budget').data)).toBe(before);
    // Without a name, the example's.
    startWorkbook({ example: 'project-tracker' });
    expect(getWorkbooksState().workbooks.map((w) => w.title)).toContain('Project tracker');
  });

  it('refuses an example the page does not offer', async () => {
    const platform = shell();
    await expect(
      platform.executeCommand(CELLS_COMMANDS.create, { title: 'X', example: 'nope' }),
    ).rejects.toThrow(
      "There is no example 'nope'; there are 'monthly-budget', 'sales-pipeline', 'project-tracker'.",
    );
    resetWorkbooks();
    shell([]);
    expect(() => startWorkbook({ example: 'monthly-budget' })).toThrow(
      "There is no example 'monthly-budget': this page offers none.",
    );
    expect(getWorkbooksState().workbooks).toEqual([]);
  });

  it('gives the agent an optional example on its create tool', () => {
    const create = CELLS_WORKBOOK_TOOLS.commands.find((c) => c.name === 'cells_create_workbook')!;
    const parameters = create.parameters as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(Object.keys(parameters.properties)).toEqual(['title', 'example']);
    expect(parameters.required).toEqual(['title']);
  });

  it('the dialog: an empty sheet by default, then an example chosen, named and created', () => {
    shell();
    const div = document.createElement('div');
    document.body.append(div);
    root = createRoot(div);
    act(() => root!.render(<NewWorkbookDialog />));
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    act(() => beginNewWorkbook());
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('New workbook');
    const radios = [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual([
      '',
      'monthly-budget',
      'sales-pipeline',
      'project-tracker',
    ]);
    expect(radios[0].checked).toBe(true);
    expect(dialog.textContent).toContain('An empty sheet');
    expect(dialog.textContent).toContain(byId('sales-pipeline').description);
    act(() => radios[2].click());
    const name = dialog.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
    expect(name.placeholder).toBe('Sales pipeline');
    const create = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Create')!;
    act(() => create.click());
    expect(getWorkbooksState().creating).toBeUndefined();
    expect(getWorkbooksState().workbooks).toEqual([{ id: 'workbook-1', title: 'Sales pipeline' }]);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});
