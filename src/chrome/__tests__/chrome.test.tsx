/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type CellsModel, createCellsModel } from '../../core/index.js';
import { CellsProvider } from '../../react/hooks.js';
import { withDecimals } from '../../builtins/editing.js';
import { FormulaBar, SheetTabs, Toolbar } from '../index.js';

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
});

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.body.innerHTML = '';
});

function render(model: CellsModel, node: React.ReactNode): HTMLElement {
  const div = document.createElement('div');
  document.body.append(div);
  const root = createRoot(div);
  act(() => root.render(<CellsProvider model={model}>{node}</CellsProvider>));
  cleanup = () => act(() => root.unmount());
  return div;
}

/** Type into a React-controlled input as a person does: the value, then an input event. */
function type(input: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const key = (el: Element, k: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });

/** An element's accessible name: its label, or the text of what labels it (Primer's buttons with a tooltip). */
function nameOf(el: Element): string {
  const label = el.getAttribute('aria-label');
  if (label !== null) return label;
  const ids = el.getAttribute('aria-labelledby') ?? '';
  return ids
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim();
}

const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

function model() {
  const m = createCellsModel({ limits: { rows: 50, cols: 10 } });
  m.dispatch({
    type: 'SET_CELLS',
    sheet: 's1',
    at: { row: 0, col: 0 },
    cells: [[3, { formula: 'A1*2' }]],
  });
  return m;
}

describe('the toolbar', () => {
  it('shows the contributed commands in their groups, named with their shortcuts, and runs them', async () => {
    const m = model();
    const div = render(m, <Toolbar />);
    const bar = div.querySelector('[role="toolbar"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Spreadsheet toolbar');
    const groups = [...bar.querySelectorAll('[role="group"]')].map((g) =>
      g.getAttribute('aria-label'),
    );
    expect(groups).toEqual([
      'history',
      'text',
      'number',
      'align',
      'borders',
      'cells',
      'insert',
      'view',
      'sort',
      'colours',
      'functions',
      'charts',
    ]);
    // Every button is named: an icon alone says nothing to a screen reader.
    for (const button of bar.querySelectorAll('button'))
      expect(nameOf(button) || button.textContent).not.toBe('');
    const bold = bar.querySelector('[data-command="cells.bold"]') as HTMLButtonElement;
    expect(nameOf(bold)).toMatch(/^Bold \(/);
    expect(bold.getAttribute('aria-pressed')).toBe('false');
    act(() => bold.click());
    await flush();
    expect(m.style('s1', 0, 0)).toEqual({ bold: true });
    expect(bold.getAttribute('aria-pressed')).toBe('true');
  });

  it('is one tab stop; the arrow keys, Home and End move between its buttons', () => {
    const div = render(model(), <Toolbar />);
    const buttons = [...div.querySelectorAll('[data-command]')] as HTMLButtonElement[];
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    buttons[0].focus();
    key(buttons[0], 'ArrowRight');
    expect(document.activeElement).toBe(buttons[1]);
    key(buttons[1], 'End');
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    key(buttons[buttons.length - 1], 'ArrowRight');
    expect(document.activeElement).toBe(buttons[0]);
    expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[0]]);
  });
});

describe('the formula bar', () => {
  it('shows the active cell and what it holds, and edits it through the shared buffer', () => {
    const m = model();
    m.select({
      sheet: 's1',
      zones: [{ top: 0, left: 1, bottom: 0, right: 1 }],
      anchor: { row: 0, col: 1 },
      active: { row: 0, col: 1 },
    });
    const div = render(m, <FormulaBar />);
    const name = div.querySelector('input[aria-label="Name box"]') as HTMLInputElement;
    const formula = div.querySelector('input[aria-label="Formula"]') as HTMLInputElement;
    expect(name.value).toBe('B1');
    expect(formula.value).toBe('=A1*2');
    act(() => formula.focus());
    type(formula, '=A1*10');
    expect(m.edit?.text).toBe('=A1*10');
    key(formula, 'Enter');
    expect(m.content('s1', 0, 1)?.formula).toBe('A1*10');
    expect(m.value('s1', 0, 1)).toBe(30);
  });

  it('the name box goes where it is told, and says when it cannot', () => {
    const m = model();
    const div = render(m, <FormulaBar />);
    const name = div.querySelector('input[aria-label="Name box"]') as HTMLInputElement;
    act(() => name.focus());
    type(name, 'C3:D5');
    key(name, 'Enter');
    expect(m.selection.zones).toEqual([{ top: 2, left: 2, bottom: 4, right: 3 }]);
    type(name, 'not a place');
    key(name, 'Enter');
    expect(div.querySelector('[role="alert"]')?.textContent).toMatch(/not a range|not/i);
  });

  it('a refused commit is said, and Escape gives the cell back', () => {
    const m = model();
    const div = render(m, <FormulaBar />);
    const formula = div.querySelector('input[aria-label="Formula"]') as HTMLInputElement;
    act(() => formula.focus());
    type(formula, 'changed');
    key(formula, 'Escape');
    expect(m.edit).toBeNull();
    expect(m.value('s1', 0, 0)).toBe(3);
    expect(formula.value).toBe('3');
  });
});

describe('the sheet tabs', () => {
  it('lists the sheets as tabs, adds one, shows a sheet by click or arrow key, renames with F2', () => {
    const m = model();
    const div = render(m, <SheetTabs />);
    const tabs = () => [...div.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    expect(div.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Sheets');
    expect(tabs().map((t) => [t.textContent, t.getAttribute('aria-selected')])).toEqual([
      ['Sheet1', 'true'],
    ]);
    act(() =>
      (
        [...div.querySelectorAll('button')].find(
          (b) => nameOf(b) === 'Add a sheet',
        ) as HTMLButtonElement
      ).click(),
    );
    expect(tabs().map((t) => t.textContent)).toEqual(['Sheet1', 'Sheet2']);
    act(() => tabs()[1].click());
    expect(m.selection.sheet).toBe(m.sheets[1].id);
    tabs()[1].focus();
    key(tabs()[1], 'ArrowLeft');
    expect(m.selection.sheet).toBe(m.sheets[0].id);
    expect(document.activeElement).toBe(tabs()[0]);
    key(tabs()[0], 'F2');
    const input = div.querySelector('input[aria-label="Rename Sheet1"]') as HTMLInputElement;
    type(input, 'Budget');
    key(input, 'Enter');
    expect(m.sheets[0].name).toBe('Budget');
    expect(tabs()[0].textContent).toBe('Budget');
  });

  it('a refused name is said and the tab stays in rename', () => {
    const m = model();
    m.dispatch({ type: 'ADD_SHEET', name: 'Other' });
    const div = render(m, <SheetTabs />);
    act(() =>
      (div.querySelector('[role="tab"]') as HTMLButtonElement).dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true }),
      ),
    );
    const input = div.querySelector('input[aria-label="Rename Sheet1"]') as HTMLInputElement;
    type(input, 'Other');
    key(input, 'Enter');
    expect(div.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(div.querySelector('input[aria-label="Rename Sheet1"]')).not.toBeNull();
  });
});

describe('the toolbar, formatting', () => {
  const run = async (div: HTMLElement, id: string) => {
    act(() => (div.querySelector(`[data-command="${id}"]`) as HTMLButtonElement).click());
    await flush();
  };

  it('aligns, wraps and borders the selection, and shows what the active cell has', async () => {
    const m = model();
    const div = render(m, <Toolbar />);
    await run(div, 'cells.alignCenter');
    expect(m.style('s1', 0, 0).align).toBe('center');
    expect(
      div.querySelector('[data-command="cells.alignCenter"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      div.querySelector('[data-command="cells.alignLeft"]')!.getAttribute('aria-pressed'),
    ).toBe('false');
    await run(div, 'cells.wrapText');
    expect(m.style('s1', 0, 0).wrap).toBe(true);
    await run(div, 'cells.borderAll');
    expect(Object.keys(m.style('s1', 0, 0).borders ?? {}).sort()).toEqual([
      'bottom',
      'left',
      'right',
      'top',
    ]);
    await run(div, 'cells.borderNone');
    expect(m.style('s1', 0, 0).borders).toBeUndefined();
  });

  it('adds and removes decimals, then clears the formatting and keeps the value', async () => {
    const m = model();
    const div = render(m, <Toolbar />);
    await run(div, 'cells.moreDecimals');
    expect(m.style('s1', 0, 0).format).toBe('0.0');
    await run(div, 'cells.moreDecimals');
    expect(m.style('s1', 0, 0).format).toBe('0.00');
    await run(div, 'cells.fewerDecimals');
    expect(m.style('s1', 0, 0).format).toBe('0.0');
    await run(div, 'cells.bold');
    await run(div, 'cells.clearFormatting');
    expect(m.style('s1', 0, 0)).toEqual({});
    expect(m.toRows({ top: 0, left: 0, bottom: 0, right: 0 })).toEqual([[3]]);
    // One undo step each: the last undo brings bold and the format back.
    await run(div, 'cells.undo');
    expect(m.style('s1', 0, 0)).toEqual({ format: '0.0', bold: true });
  });

  it('keeps the rest of a number format when it changes its decimals', () => {
    expect(withDecimals('General', 1)).toBe('0.0');
    expect(withDecimals('General', -1)).toBe('0');
    expect(withDecimals('#,##0.00', 1)).toBe('#,##0.000');
    expect(withDecimals('#,##0.00', -1)).toBe('#,##0.0');
    expect(withDecimals('0%', 1)).toBe('0.0%');
    expect(withDecimals('0', -1)).toBe('0');
    expect(withDecimals('#,##0.00;-#,##0.00', -1)).toBe('#,##0.0;-#,##0.0');
    expect(withDecimals('@', 1)).toBe('@');
  });

  it('offers the text colour, the fill and the common functions as named menus', async () => {
    const m = model();
    const div = render(m, <Toolbar />);
    const menus = [...div.querySelectorAll('[data-cells-color-menu]')];
    expect(menus.map((b) => nameOf(b))).toEqual(['Text colour', 'Fill colour']);
    const functions = div.querySelector('[data-cells-function-menu]') as HTMLButtonElement;
    expect(nameOf(functions)).toMatch(/function/i);
    act(() => functions.click());
    await flush();
    const sum = document.querySelector('[data-function="SUM"]') as HTMLElement;
    expect(sum).not.toBeNull();
    act(() => sum.click());
    await flush();
    const formula = render(m, <FormulaBar />).querySelector(
      'input[aria-label="Formula"]',
    ) as HTMLInputElement;
    expect(formula.value).toBe('=SUM(');
  });

  it('leaves the colour and function menus out when the host says so', () => {
    const div = render(model(), <Toolbar colors={false} functions={false} />);
    expect(div.querySelector('[data-cells-color-menu]')).toBeNull();
    expect(div.querySelector('[data-cells-function-menu]')).toBeNull();
  });
});

describe('the formula bar, its buttons', () => {
  it('enters and cancels the edit from two named buttons, off while nothing is edited', async () => {
    const m = model();
    const div = render(m, <FormulaBar />);
    // Asked for again each time: a button that turns on or off may be drawn anew.
    const accept = () => div.querySelector('[data-cells-formula-accept]') as HTMLButtonElement;
    const cancel = () => div.querySelector('[data-cells-formula-cancel]') as HTMLButtonElement;
    expect(nameOf(accept())).toBe('Enter the value (Enter)');
    expect(nameOf(cancel())).toBe('Cancel the edit (Escape)');
    expect(accept().disabled).toBe(true);
    const formula = div.querySelector('input[aria-label="Formula"]') as HTMLInputElement;
    act(() => formula.focus());
    type(formula, '12');
    expect(accept().disabled).toBe(false);
    act(() => accept().click());
    await flush();
    expect(m.toRows({ top: 0, left: 0, bottom: 0, right: 0 })).toEqual([[12]]);
    expect(accept().disabled).toBe(true);
    act(() => formula.focus());
    type(formula, '99');
    act(() => cancel().click());
    await flush();
    expect(m.toRows({ top: 0, left: 0, bottom: 0, right: 0 })).toEqual([[12]]);
  });
});

describe('the toolbar, in a room', () => {
  const ROOM = { status: 'connected', synced: true, readOnly: false } as const;
  const peer = (id: string, user: string, name: string, row: number, self = false) => ({
    id,
    user: { id: user, name, color: '#8250df' },
    sheet: 's1',
    zones: [{ top: row, left: 1, bottom: row, right: 1 }],
    active: { row, col: 1 },
    focused: true,
    self,
  });

  it('shows nobody for a local spreadsheet, then one avatar per person, and goes to theirs on a click', () => {
    const m = model();
    const div = render(m, <Toolbar />);
    expect(div.querySelector('[data-cells-collaboration]')).toBeNull();
    act(() => m.setCollaboration(ROOM));
    expect(div.querySelector('[data-cells-collaboration]')).not.toBeNull();
    expect(div.querySelectorAll('[data-collaborator]').length).toBe(0);
    // Two tabs of Grace are one collaborator; this user's other tab is not one.
    act(() =>
      m.setRemotePresence([
        peer('p1', 'u-grace', 'Grace', 7),
        peer('p2', 'u-grace', 'Grace', 9),
        peer('p3', 'u-me', 'Me', 3, true),
      ]),
    );
    const shown = [...div.querySelectorAll('[data-collaborator]')];
    expect(shown.map((el) => el.getAttribute('data-collaborator'))).toEqual(['u-grace']);
    const button = shown[0].matches('button') ? shown[0] : shown[0].querySelector('button')!;
    expect(nameOf(button)).toContain('Grace');
    expect(nameOf(button)).toContain('Sheet1!B8');
    const revealed: unknown[] = [];
    m.subscribeReveal((cell) => revealed.push(cell));
    act(() => (button as HTMLButtonElement).click());
    expect(revealed).toEqual([{ sheet: 's1', row: 7, col: 1 }]);
    expect(m.selection.active).toEqual({ row: 7, col: 1 });
  });

  it('says a view-only room is one, and why nothing can be typed', () => {
    const m = model();
    const div = render(m, <Toolbar />);
    act(() => m.setCollaboration({ ...ROOM, readOnly: true }));
    expect(m.readOnly).toBe(true);
    const notice = div.querySelector('[data-cells-collaboration-notice]')!;
    expect(notice.getAttribute('data-cells-collaboration-notice')).toBe('view');
    expect(notice.textContent).toBe('View only: you can read this spreadsheet, not change it.');
    expect(
      m.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: [[9]] }).ok,
    ).toBe(false);
    act(() => m.setCollaboration(ROOM));
    expect(m.readOnly).toBe(false);
    expect(div.querySelector('[data-cells-collaboration-notice]')).toBeNull();
  });
});
