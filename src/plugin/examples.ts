/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The example workbooks a page can start a new workbook from: a monthly
 * budget, a sales pipeline with a table ready to chart, and a project
 * tracker. A host hands them to `CellsPlugin` (its `examples` setting), and
 * *New workbook* offers them beside the starter; a new workbook made from one
 * holds a copy, under its own name.
 *
 * @module plugin/examples
 */

import type { ChartSpec } from '../core/charts.js';
import type { CellsCell, CellsSheet, CellsWorkbook } from '../core/format.js';
import type { WorkbookExample } from './store.js';

/** A cell as written here: a value, a formula (`=…`), or either with a style index. */
type Cell = string | number | null | readonly [string | number, number];

const PLAIN = 0;
const BOLD = 1;
const PROGRESS = 2;
const PERCENT = 3;
const BOLD_PERCENT = 4;

/** The styles every example's cells refer to, by index. */
const STYLES = [
  {},
  { bold: true },
  { type: 'progress' },
  { format: '0%' },
  { bold: true, format: '0%' },
];

const cell = (written: Cell): CellsCell | undefined => {
  if (written === null) return undefined;
  const [content, style] = typeof written === 'object' ? written : [written, PLAIN];
  const at = style === PLAIN ? {} : { s: style };
  return typeof content === 'string' && content.startsWith('=')
    ? { f: content.slice(1), ...at }
    : { v: content, ...at };
};

/** A sheet from its rows; the first row is its header, in bold. */
const sheet = (
  name: string,
  rows: readonly (readonly Cell[])[],
  charts?: Readonly<Record<string, ChartSpec>>,
): CellsSheet => {
  const out: Record<string, { cells: Record<string, CellsCell> }> = {};
  rows.forEach((row, r) =>
    row.forEach((written, c) => {
      const header = r === 0 && written !== null && typeof written !== 'object';
      const made = cell(header ? [written, BOLD] : written);
      if (made !== undefined) (out[r] ??= { cells: {} }).cells[c] = made;
    }),
  );
  return { id: 's1', name, rows: out, ...(charts ? { charts } : {}) };
};

const workbook = (one: CellsSheet): CellsWorkbook => ({
  version: 1,
  sheets: [one],
  styles: STYLES,
});

const MONTHLY_BUDGET = workbook(
  sheet('Budget', [
    ['Category', 'Planned', 'Spent', 'Left'],
    ['Rent', 1400, 1400, '=B2-C2'],
    ['Groceries', 450, 512, '=B3-C3'],
    ['Transport', 120, 96, '=B4-C4'],
    ['Utilities', 180, 171, '=B5-C5'],
    ['Leisure', 250, 310, '=B6-C6'],
    ['Savings', 600, 600, '=B7-C7'],
    [
      ['Total', BOLD],
      ['=SUM(B2:B7)', BOLD],
      ['=SUM(C2:C7)', BOLD],
      ['=SUM(D2:D7)', BOLD],
    ],
  ]),
);

const PIPELINE_CHART: ChartSpec = {
  id: 'chart1',
  type: 'column',
  anchor: {
    kind: 'cells',
    from: { row: 9, col: 4, dx: 0, dy: 0 },
    to: { row: 24, col: 10, dx: 0, dy: 0 },
  },
  data: {
    series: [
      {
        values: 'Pipeline!$B$11:$B$14',
        name: 'Pipeline!$B$10',
        categories: 'Pipeline!$A$11:$A$14',
      },
      {
        values: 'Pipeline!$C$11:$C$14',
        name: 'Pipeline!$C$10',
        categories: 'Pipeline!$A$11:$A$14',
      },
    ],
    by: 'columns',
    headers: { row: true, column: true },
    blanks: 'gap',
  },
  legend: 'bottom',
  title: 'Value by stage',
};

const SALES_PIPELINE = workbook(
  sheet(
    'Pipeline',
    [
      ['Deal', 'Stage', 'Value', 'Chance', 'Weighted'],
      ['Northwind renewal', 'Won', 18000, [1, PERCENT], '=C2*D2'],
      ['Harbor Labs pilot', 'Proposal', 9500, [0.6, PERCENT], '=C3*D3'],
      ['Alder & Co', 'Qualified', 22000, [0.3, PERCENT], '=C4*D4'],
      ['Riverside clinic', 'Lead', 6000, [0.1, PERCENT], '=C5*D5'],
      ['Summit Foods', 'Proposal', 14000, [0.5, PERCENT], '=C6*D6'],
      ['Granite Works', 'Qualified', 11000, [0.3, PERCENT], '=C7*D7'],
      ['Bluebird School', 'Lead', 4500, [0.1, PERCENT], '=C8*D8'],
      [],
      [
        ['Stage', BOLD],
        ['Value', BOLD],
        ['Weighted', BOLD],
      ],
      ['Lead', '=SUMIF(B2:B8,A11,C2:C8)', '=SUMIF(B2:B8,A11,E2:E8)'],
      ['Qualified', '=SUMIF(B2:B8,A12,C2:C8)', '=SUMIF(B2:B8,A12,E2:E8)'],
      ['Proposal', '=SUMIF(B2:B8,A13,C2:C8)', '=SUMIF(B2:B8,A13,E2:E8)'],
      ['Won', '=SUMIF(B2:B8,A14,C2:C8)', '=SUMIF(B2:B8,A14,E2:E8)'],
    ],
    { chart1: PIPELINE_CHART },
  ),
);

const PROJECT_TRACKER = workbook(
  sheet('Tasks', [
    ['Task', 'Owner', 'Due', 'Status', 'Progress'],
    ['Write the brief', 'Ana', '2027-01-15', 'Done', [1, PROGRESS]],
    ['Collect the data', 'Ben', '2027-01-29', 'Done', [1, PROGRESS]],
    ['Build the model', 'Chen', '2027-02-12', 'In progress', [0.6, PROGRESS]],
    ['Review with the team', 'Ana', '2027-02-19', 'In progress', [0.2, PROGRESS]],
    ['Publish the report', 'Ben', '2027-03-05', 'To do', [0, PROGRESS]],
    [],
    [['Done', BOLD], '=COUNTIF(D2:D6,"Done")'],
    [
      ['Overall', BOLD],
      ['=SUM(E2:E6)/5', BOLD_PERCENT],
    ],
  ]),
);

/** The example workbooks of `cells server`'s page: what a host passes as `CellsPlugin`'s `examples`. */
export const CELLS_EXAMPLE_WORKBOOKS: readonly WorkbookExample[] = [
  {
    id: 'monthly-budget',
    name: 'Monthly budget',
    description: 'What was planned and spent per category, with what is left and the totals.',
    data: MONTHLY_BUDGET,
  },
  {
    id: 'sales-pipeline',
    name: 'Sales pipeline',
    description:
      'Deals by stage, weighted by their chance to close, and a chart of value by stage.',
    data: SALES_PIPELINE,
  },
  {
    id: 'project-tracker',
    name: 'Project tracker',
    description: 'Tasks with owners, due dates, a status and a progress bar, and how much is done.',
    data: PROJECT_TRACKER,
  },
];
