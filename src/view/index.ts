/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The drawing of a spreadsheet's page (`ui://datalayer-cells/view.html`):
 * what `scripts/view.mjs` bundles into `datalayer_cells/view/view.js`, the
 * one script the page runs beside the frame's own.
 *
 * One sheet at a time, as a table: the values `spreadsheet_show` answered
 * (a formula as its result, computed by the server), each shown under its
 * number format by the grid's own formatter (`render/numberFormat`), with
 * the cell's weight, colours and alignment. No grid engine and no framework:
 * nothing is edited or computed here. Another sheet or another run of rows
 * is one call of the tool, asked of the host.
 *
 * @module view
 */

import { columnLetters } from '../core/zone.js';
import type { CellValue } from '../core/values.js';
import { display } from '../render/numberFormat.js';
import type { DatalayerView, ViewHost } from './host.js';

/** What of a cell's style the page draws. */
export type ShownStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
  align?: string;
  wrap?: boolean;
  format?: string;
};

/** What `spreadsheet_show` answers, for this page. */
export type SpreadsheetShownData = {
  /** The sheets of the workbook, in tab order. */
  sheets: { id: string; name: string }[];
  /** The sheet shown. */
  sheet: { id: string; name: string };
  /** The smallest range holding the sheet's content; null for an empty sheet. */
  used_range: string | null;
  /** The first row and column of `rows`, from 0. */
  top: number;
  left: number;
  /** The values, row by row: a formula as its result. */
  rows: CellValue[][];
  /** The first row of the used range, from 0, and how many rows it has. */
  first_row: number;
  total_rows: number;
  /** The styles of the cells that have one, by `row,column` from 0 in the sheet. */
  styles: Record<string, ShownStyle>;
  query: { room_id: string; sheet?: string; row?: number; max_rows?: number };
};

/** A colour as a cell's style may say it: a name, a hex, an rgb() or hsl(). */
const COLOUR = /^(#[0-9a-f]{3,8}|[a-z]{3,30}|(rgb|hsl)a?\([\d\s.,%/]+\))$/i;
const ALIGNMENTS = new Set(['left', 'center', 'right']);

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text != null) made.textContent = text;
  return made;
};

const button = (label: string, disabled: boolean, press: () => void): HTMLButtonElement => {
  const made = el('button', undefined, label);
  made.type = 'button';
  made.disabled = disabled;
  made.addEventListener('click', press);
  return made;
};

/** One cell: its value under its format, in its style. */
const cell = (value: CellValue, style: ShownStyle | undefined): HTMLTableCellElement => {
  const box = el('td');
  let shown;
  try {
    shown = display(value, style?.format || 'General');
  } catch {
    // A format the formatter refuses: the value as General shows it.
    shown = display(value);
  }
  box.textContent = shown.text;
  box.style.textAlign = style?.align && ALIGNMENTS.has(style.align) ? style.align : shown.align;
  if (shown.kind === 'error') box.className = 'dla-cells-error';
  const colour = style?.color ?? shown.color;
  if (colour && COLOUR.test(colour)) box.style.color = colour;
  if (style?.fill && COLOUR.test(style.fill)) box.style.backgroundColor = style.fill;
  if (style?.bold) box.style.fontWeight = '600';
  if (style?.italic) box.style.fontStyle = 'italic';
  const lines = [style?.underline ? 'underline' : '', style?.strike ? 'line-through' : '']
    .filter(Boolean)
    .join(' ');
  if (lines) box.style.textDecoration = lines;
  if (style?.wrap) box.style.whiteSpace = 'pre-wrap';
  return box;
};

const render = (root: HTMLElement, data: SpreadsheetShownData, host: ViewHost): void => {
  const { rows, top, left, total_rows: total } = data;
  const off = host.busy;
  const bar = el('div', 'dla-bar');
  bar.append(el('h1', undefined, data.sheet.name), el('span', 'dla-grow'));
  bar.append(
    el(
      'span',
      'dla-dim',
      rows.length
        ? `Rows ${top + 1} to ${top + rows.length}${
            data.used_range ? ` of ${data.used_range}` : ''
          }`
        : 'This sheet is empty',
    ),
  );
  if (host.calls) {
    const step = data.query.max_rows ?? Math.max(rows.length, 1);
    if (rows.length < total) {
      bar.append(
        button(
          'Previous',
          off || top <= data.first_row,
          () => void host.show({ row: Math.max(data.first_row, top - step) + 1 }),
        ),
        button(
          'Next',
          off || top + rows.length >= data.first_row + total,
          () => void host.show({ row: top + step + 1 }),
        ),
      );
    }
    bar.append(button('Refresh', off, () => void host.show()));
  }

  const scroll = el('div', 'dla-cells');
  if (rows.length) {
    const table = el('table');
    const head = el('tr');
    head.append(el('th'));
    const width = Math.max(...rows.map((row) => row.length));
    for (let column = 0; column < width; column++) {
      head.append(el('th', undefined, columnLetters(left + column)));
    }
    const thead = el('thead');
    thead.append(head);
    const body = el('tbody');
    rows.forEach((row, at) => {
      const line = el('tr');
      line.append(el('th', undefined, String(top + at + 1)));
      for (let column = 0; column < width; column++) {
        line.append(cell(row[column] ?? null, data.styles[`${top + at},${left + column}`]));
      }
      body.append(line);
    });
    table.append(thead, body);
    scroll.append(table);
  }

  const tabs = el('div', 'dla-bar dla-cells-tabs');
  if (data.sheets.length > 1) {
    for (const sheet of data.sheets) {
      const tab = button(
        sheet.name,
        off || !host.calls || sheet.id === data.sheet.id,
        () => void host.show({ sheet: sheet.id, row: null }),
      );
      if (sheet.id === data.sheet.id) tab.setAttribute('aria-current', 'true');
      tabs.append(tab);
    }
  }
  root.replaceChildren(bar, scroll, tabs);
};

const view: DatalayerView<SpreadsheetShownData> = { render };

window.datalayerView = view as DatalayerView<never>;
