/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

// @vitest-environment jsdom

import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type CellsWorkbook, createCellsModel } from '../../core/index.js';
import {
  memoryWorkbookStore,
  selectionSummary,
  SpreadsheetEditor,
  type SpreadsheetEditorHandle,
  type SpreadsheetEditorState,
  stepZoom,
} from '../index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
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
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  // jsdom draws nothing: the grid's canvas gets no context, which it takes as "not drawn yet".
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.body.innerHTML = '';
});

function render(node: React.ReactNode): HTMLElement {
  const div = document.createElement('div');
  document.body.append(div);
  const root = createRoot(div);
  act(() => root.render(node));
  cleanup = () => act(() => root.unmount());
  return div;
}

const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

function workbook(): CellsWorkbook {
  const m = createCellsModel({ limits: { rows: 50, cols: 10 } });
  m.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: [[1, 2, 'x']] });
  return m.toJSON();
}

describe('the spreadsheet editor', () => {
  it('edits a workbook with no backend: dirty on a change, saved through onSave, said to the host', async () => {
    const saved: CellsWorkbook[] = [];
    const states: SpreadsheetEditorState[] = [];
    const ref = createRef<SpreadsheetEditorHandle>();
    const div = render(
      <SpreadsheetEditor
        ref={ref}
        defaultValue={workbook()}
        onSave={(w) => void saved.push(w)}
        onStateChange={(s) => states.push(s)}
      />,
    );
    expect(div.querySelector('[data-cells-spreadsheet-editor]')).not.toBeNull();
    // The grid ignores pointer events that start inside `[data-cells-editor]` (the in-cell
    // textarea): the editor's own wrapper must not carry that attribute, or the mouse does nothing.
    expect(
      div.querySelector('[data-cells-spreadsheet-editor]')!.matches('[data-cells-editor]'),
    ).toBe(false);
    expect(div.querySelector('[role="toolbar"][aria-label="Spreadsheet toolbar"]')).not.toBeNull();
    expect(div.querySelector('[data-cells-formula-bar]')).not.toBeNull();
    expect(div.querySelector('[data-cells-status-bar]')).not.toBeNull();
    const save = () => div.querySelector('[data-cells-save]') as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    expect(save().textContent).toBe('Saved');
    act(() => {
      ref.current!.model().dispatch({
        type: 'SET_CELLS',
        sheet: 's1',
        at: { row: 1, col: 0 },
        cells: [[7]],
      });
    });
    expect(save().disabled).toBe(false);
    expect(states[states.length - 1]).toEqual({ dirty: true, saving: false });
    act(() => save().click());
    await flush();
    expect(saved).toHaveLength(1);
    expect(save().textContent).toBe('Saved');
    expect(div.querySelector('[data-cells-notice="success"]')!.textContent).toBe(
      'The spreadsheet is saved.',
    );
    expect(states[states.length - 1]).toEqual({ dirty: false, saving: false });
  });

  it('saves on Ctrl+S, and says a refused save as it was refused', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('The disk is full.');
    });
    const notices: string[] = [];
    const ref = createRef<SpreadsheetEditorHandle>();
    render(
      <SpreadsheetEditor
        ref={ref}
        defaultValue={workbook()}
        onSave={onSave}
        onNotice={(n) => notices.push(`${n.variant}: ${n.message}`)}
      />,
    );
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
      await Promise.resolve();
    });
    await flush();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(notices).toEqual(['error: Unable to save the spreadsheet: The disk is full.']);
    expect(await ref.current!.save()).toBe(false);
  });

  it('loads from a store and saves to it', async () => {
    const store = memoryWorkbookStore(workbook());
    const ref = createRef<SpreadsheetEditorHandle>();
    const div = render(<SpreadsheetEditor ref={ref} store={store} />);
    expect(div.querySelector('[aria-busy="true"]')).not.toBeNull();
    await flush();
    expect(div.querySelector('[data-cells-spreadsheet-editor]')).not.toBeNull();
    act(() => {
      ref.current!.model().dispatch({
        type: 'SET_CELLS',
        sheet: 's1',
        at: { row: 0, col: 0 },
        cells: [[42]],
      });
    });
    let ok = false;
    await act(async () => {
      ok = await ref.current!.save();
    });
    expect(ok).toBe(true);
    const kept = createCellsModel({ data: store.current() });
    expect(kept.value('s1', 0, 0)).toBe(42);
  });

  it('has no Save without somewhere to save, and no toolbar on a read-only workbook', () => {
    const div = render(<SpreadsheetEditor defaultValue={workbook()} readOnly />);
    expect(div.querySelector('[data-cells-save]')).toBeNull();
    expect(div.querySelector('[aria-label="Spreadsheet toolbar"]')).toBeNull();
    expect(div.querySelector('[data-cells-file-menu]')).not.toBeNull();
  });

  it("shows the people of the room at the end of its first row, just before the host's buttons, and not in the toolbar", () => {
    const m = createCellsModel({ data: workbook() });
    const div = render(
      <SpreadsheetEditor model={m} actions={<button data-host-share="">Share</button>} />,
    );
    const row = div.querySelector('[aria-label="Spreadsheet editor"]')!;
    // A local spreadsheet has no room: nobody is shown.
    expect(div.querySelector('[data-cells-collaboration]')).toBeNull();
    act(() => m.setCollaboration({ status: 'connected', synced: true, readOnly: false }));
    const people = div.querySelectorAll('[data-cells-collaboration]');
    expect(people.length).toBe(1);
    expect(row.contains(people[0])).toBe(true);
    expect(people[0].nextElementSibling?.hasAttribute('data-host-share')).toBe(true);
    expect(row.lastElementChild?.hasAttribute('data-host-share')).toBe(true);
    expect(
      div.querySelector('[aria-label="Spreadsheet toolbar"] [data-cells-collaboration]'),
    ).toBeNull();
    // View only: the toolbar goes, the people and the reason stay in the first row.
    act(() => m.setCollaboration({ status: 'connected', synced: true, readOnly: true }));
    expect(div.querySelector('[aria-label="Spreadsheet toolbar"]')).toBeNull();
    expect(
      row
        .querySelector('[data-cells-collaboration-notice]')
        ?.getAttribute('data-cells-collaboration-notice'),
    ).toBe('view');
  });

  it('takes the host model as it is, and marks it saved when told', () => {
    const model = createCellsModel({ data: workbook() });
    const ref = createRef<SpreadsheetEditorHandle>();
    const states: SpreadsheetEditorState[] = [];
    render(
      <SpreadsheetEditor
        ref={ref}
        model={model}
        onSave={() => undefined}
        hideSave
        onStateChange={(s) => states.push(s)}
      />,
    );
    expect(ref.current!.model()).toBe(model);
    act(() => {
      model.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 2, col: 0 }, cells: [[1]] });
    });
    expect(states[states.length - 1].dirty).toBe(true);
    act(() => ref.current!.markSaved());
    expect(states[states.length - 1].dirty).toBe(false);
  });

  it('zooms by steps from named buttons', () => {
    const div = render(<SpreadsheetEditor defaultValue={workbook()} />);
    const zoom = () => div.querySelector('[data-cells-zoom]') as HTMLButtonElement;
    expect(zoom().textContent).toBe('100%');
    act(() => (div.querySelector('[data-cells-zoom-in]') as HTMLButtonElement).click());
    expect(zoom().textContent).toBe('110%');
    act(() => zoom().click());
    expect(zoom().textContent).toBe('100%');
    expect(stepZoom(4, 1)).toBe(4);
    expect(stepZoom(0.5, -1)).toBe(0.5);
    expect(stepZoom(1, -1)).toBe(0.9);
  });

  it('adds up the numbers of a selection of more than one cell', () => {
    const rows = () => [[1, 2, 'x', null]];
    expect(selectionSummary(rows, [{ top: 0, left: 0, bottom: 0, right: 3 }])).toEqual({
      sum: 3,
      average: 1.5,
      count: 2,
    });
    expect(selectionSummary(rows, [{ top: 0, left: 0, bottom: 0, right: 0 }])).toBeUndefined();
  });
});
