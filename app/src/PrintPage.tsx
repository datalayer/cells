/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The print view, bare: no shell and no reactor. Every sheet of a workbook
 * (or the one asked) drawn whole and read-only, one page each, what
 * `datalayer cells pdf` and `collage` capture. The root carries
 * `data-ready="true"` once drawn.
 */

import {
  type CellsWorkbook,
  type ColorMode,
  createCellsModel,
  DEFAULT_LIMITS,
  Spreadsheet,
} from '@datalayer/cells';
import { CellsChartsPlugin } from '@datalayer/cells/charts';
import {
  DatalayerThemeProvider,
  type ThemeVariant,
  themeConfigs,
  themeVariants,
} from '@datalayer/primer-addons';
import { BaseStyles, Flash } from '@primer/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

interface WorkbookRecord {
  readonly id: string;
  readonly workbook: CellsWorkbook;
}

type CellsSheet = CellsWorkbook['sheets'][number];

/** The print view draws at most this many pixels of a sheet each way: a PDF page and a canvas both stop. */
const PRINT_MAX_PX = 14000;

const query = new URLSearchParams(window.location.search);
// Metal, dark, unless the address asks otherwise (the print view does).
const requestedTheme = query.get('theme');
const theme: ThemeVariant = themeVariants.find((variant) => variant === requestedTheme) ?? 'metal';
const colorMode = (query.get('mode') ?? 'dark') as ColorMode;

function Themed({ children }: { children: ReactNode }) {
  const config = themeConfigs[theme];
  return (
    <DatalayerThemeProvider
      colorMode={colorMode}
      theme={config.primerTheme}
      themeStyles={config.themeStyles}
    >
      <BaseStyles>{children}</BaseStyles>
    </DatalayerThemeProvider>
  );
}

// ── The print view ─────────────────────────────────────────────────────────

interface Extent {
  readonly width: number;
  readonly height: number;
  readonly rows: number;
  readonly cols: number;
  readonly usedRows: number;
  readonly usedCols: number;
}

/** How many rows and columns a sheet uses (its cells, merges and charts), and the pixels they take. */
function extent(sheet: CellsSheet): Extent {
  let rows = 0;
  let cols = 0;
  for (const [r, row] of Object.entries(sheet.rows)) {
    for (const c of Object.keys(row.cells)) {
      rows = Math.max(rows, Number(r) + 1);
      cols = Math.max(cols, Number(c) + 1);
    }
  }
  for (const merge of sheet.merges ?? []) {
    rows = Math.max(rows, merge.bottom + 1);
    cols = Math.max(cols, merge.right + 1);
  }
  const rowSize = (r: number) =>
    sheet.hidden?.rows?.includes(r) ? 0 : (sheet.sizes?.rows?.[r] ?? DEFAULT_LIMITS.rowHeight);
  const colSize = (c: number) =>
    sheet.hidden?.cols?.includes(c) ? 0 : (sheet.sizes?.cols?.[c] ?? DEFAULT_LIMITS.colWidth);
  // Charts can sit beyond the cells: grow the extent to their anchors, in pixels.
  let chartRight = 0;
  let chartBottom = 0;
  const offset = (count: number, size: (i: number) => number) => {
    let px = 0;
    for (let i = 0; i < count; i += 1) px += size(i);
    return px;
  };
  for (const chart of Object.values(sheet.charts ?? {})) {
    const anchor = chart.anchor as unknown as Record<string, any>;
    if (anchor.kind === 'absolute') {
      chartRight = Math.max(chartRight, anchor.x + anchor.width);
      chartBottom = Math.max(chartBottom, anchor.y + anchor.height);
    } else if (anchor.kind === 'cell') {
      chartRight = Math.max(chartRight, offset(anchor.from.col, colSize) + anchor.width);
      chartBottom = Math.max(chartBottom, offset(anchor.from.row, rowSize) + anchor.height);
    } else {
      rows = Math.max(rows, anchor.to.row);
      cols = Math.max(cols, anchor.to.col);
    }
  }
  rows = Math.max(rows, 1);
  cols = Math.max(cols, 1);
  let width = 0;
  let shownCols = 0;
  while (shownCols < cols && width + colSize(shownCols) <= PRINT_MAX_PX)
    width += colSize(shownCols++);
  let height = 0;
  let shownRows = 0;
  while (shownRows < rows && height + rowSize(shownRows) <= PRINT_MAX_PX)
    height += rowSize(shownRows++);
  return {
    width: Math.min(Math.max(width, chartRight), PRINT_MAX_PX),
    height: Math.min(Math.max(height, chartBottom), PRINT_MAX_PX),
    rows: shownRows,
    cols: shownCols,
    usedRows: rows,
    usedCols: cols,
  };
}

function PrintSheet({ workbook, sheet }: { workbook: CellsWorkbook; sheet: CellsSheet }) {
  const model = useMemo(
    () => createCellsModel({ data: workbook, readOnly: true, plugins: [CellsChartsPlugin] }),
    [workbook],
  );
  const size = extent(sheet);
  const cut = size.rows < size.usedRows || size.cols < size.usedCols;
  return (
    <section className="cells-print-sheet" data-sheet={sheet.name}>
      <h2>{sheet.name}</h2>
      <div style={{ position: 'relative', width: size.width, height: size.height }}>
        <Spreadsheet
          model={model}
          sheet={sheet.id}
          onSheetChange={() => undefined}
          showHeaders={false}
          showSelection={false}
          theme={theme}
          colorMode={colorMode}
          aria-label={sheet.name}
        />
      </div>
      {cut && (
        <p>
          The first {size.rows} rows and {size.cols} columns of {size.usedRows} by {size.usedCols}.
        </p>
      )}
    </section>
  );
}

function Print({ record }: { record: WorkbookRecord }) {
  const asked = query.get('sheet')?.toLowerCase();
  const sheets = record.workbook.sheets.filter((s) => !asked || s.name.toLowerCase() === asked);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Two frames: the grids lay out, then paint their canvases.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        setReady(true);
        window.print();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);
  // One sheet a page: the page is as large as the largest sheet, plus the margins and title.
  const sizes = sheets.map(extent);
  const pageWidth = Math.max(...sizes.map((s) => s.width)) + 64;
  const pageHeight = Math.max(...sizes.map((s) => s.height)) + 120;
  return (
    <div className="cells-print" data-ready={ready ? 'true' : 'false'}>
      <style>{`@page { size: ${pageWidth}px ${pageHeight}px; margin: 0; }`}</style>
      {sheets.map((sheet) => (
        <PrintSheet key={sheet.id} workbook={record.workbook} sheet={sheet} />
      ))}
    </div>
  );
}

/** The print view of the workbook at `id`, once the server has answered with it. */
export function PrintPage({ id }: { id: string }) {
  const [record, setRecord] = useState<WorkbookRecord | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void (async () => {
      const response = await fetch(`/cells/${id}`, { headers: { Accept: 'application/json' } });
      const body = await response.json().catch(() => ({}));
      if (response.ok) setRecord(body as WorkbookRecord);
      else setError(body.detail ?? `${response.status} ${response.statusText}`);
    })().catch((e: Error) => setError(e.message));
  }, [id]);
  return (
    <Themed>
      {error ? (
        <Flash variant="danger">{error}</Flash>
      ) : record ? (
        <Print record={record} />
      ) : (
        <p>Loading…</p>
      )}
    </Themed>
  );
}
