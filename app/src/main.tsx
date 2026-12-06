/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The interface of `datalayer cells serve`, three views read from the address:
 *
 * - `/`: the workbooks of the store, and a new one;
 * - `/cells/<id>`: one workbook in the grid with its toolbar, formula bar and
 *   sheet tabs, saved back through the API as it changes;
 * - `/cells/<id>/print?sheet=&theme=&mode=`: every sheet (or the one asked)
 *   drawn whole and read-only, one page each, what `datalayer cells pdf` and
 *   `collage` capture. The root carries `data-ready="true"` once drawn.
 */

import {
  type CellsModel,
  CellsProvider,
  type CellsWorkbook,
  type ColorMode,
  createCellsModel,
  DEFAULT_LIMITS,
  Spreadsheet,
} from '@datalayer/cells';
import { CellsChartsPlugin } from '@datalayer/cells/charts';
import { FormulaBar, SheetTabs, Toolbar } from '@datalayer/cells/chrome';
import { SvgCellArtifact } from '@datalayer/design';
import {
  Box,
  Card,
  DatalayerThemeProvider,
  type ThemeVariant,
  themeConfigs,
  themeVariants,
  useColorPalette,
} from '@datalayer/primer-addons';
import { HomeIcon, TrashIcon } from '@primer/octicons-react';
import { BaseStyles, Button, Flash, Heading, IconButton, Text, useConfirm } from '@primer/react';
import { StrictMode, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import starterWorkbook from '../../datalayer_cells/starter_workbook.json';
import './app.css';

interface WorkbookRecord {
  readonly id: string;
  readonly collection: string;
  readonly slug: string;
  readonly workbook: CellsWorkbook;
}

type CellsSheet = CellsWorkbook['sheets'][number];

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** The print view draws at most this many pixels of a sheet each way: a PDF page and a canvas both stop. */
const PRINT_MAX_PX = 14000;

const query = new URLSearchParams(window.location.search);
// Metal, dark, unless the address asks otherwise (the print view does).
const requestedTheme = query.get('theme');
const theme: ThemeVariant = themeVariants.find((variant) => variant === requestedTheme) ?? 'metal';
const colorMode = (query.get('mode') ?? 'dark') as ColorMode;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: JSON_HEADERS });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? `${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}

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

function newModel(workbook: CellsWorkbook, readOnly = false): CellsModel {
  return createCellsModel({ data: workbook, readOnly, plugins: [CellsChartsPlugin] });
}

// ── The store ──────────────────────────────────────────────────────────────

/**
 * What *New workbook* creates: the workbook `datalayer cells new` writes (six months, a profit by
 * formula, totals, a column chart). The CLI's `starter_workbook` writes this file; a test keeps it equal.
 */
const STARTER = starterWorkbook as unknown as CellsWorkbook;

/** The measure the front page is set against, as on datalayer.design. */
const FRONT_PAGE_WIDTH = 1200;

const LABEL = {
  fontFamily: 'mono',
  fontSize: '11px',
  fontWeight: 'bold',
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
  color: 'accent.fg',
} as const;

/** The small label that names a band, after a rule so it is not a stray line. */
function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <Box display="flex" alignItems="center" gap={2} mb={3}>
      <Box width={24} height="1px" bg="accent.fg" opacity={0.5} />
      <Text sx={LABEL}>{children}</Text>
    </Box>
  );
}

/** What Cells is, over its artwork: the hero card of the front page. */
function Hero() {
  const palette = useColorPalette();
  return (
    <Card variant="subtle" border shadow="none" position="relative" overflow="hidden">
      {/* Decorative: the copy says what the drawing shows. */}
      <Box
        aria-hidden="true"
        position="absolute"
        top={0}
        bottom={0}
        right={0}
        left={[0, 0, '40%']}
        display="flex"
        alignItems="center"
        justifyContent="center"
        opacity={0.9}
        sx={{ '& svg': { maxHeight: '100% !important' } }}
      >
        <SvgCellArtifact />
      </Box>
      {/* The wash under the words, the artwork left alone above them. */}
      <Box
        position="absolute"
        inset={0}
        background={`linear-gradient(to top, ${palette.bg} 6%, ${palette.bg}D9 34%, ${palette.bg}00 78%)`}
      />
      <Box
        position="relative"
        p={[4, 5]}
        minHeight={[340, 420, 460]}
        display="flex"
        flexDirection="column"
        justifyContent="flex-end"
      >
        <Text sx={{ ...LABEL, mb: 3 }}>Datalayer Cells</Text>
        <Text
          as="h1"
          sx={{
            fontSize: [5, 6, 7],
            lineHeight: 1.05,
            letterSpacing: '-0.03em',
            mt: 0,
            mb: 3,
            maxWidth: 880,
            color: 'fg.default',
          }}
        >
          Spreadsheets,
          <br />
          kept as data
        </Text>
        <Text
          as="p"
          sx={{ fontSize: [2, 3], lineHeight: 1.55, maxWidth: 720, color: 'fg.muted', m: 0 }}
        >
          Every workbook is a document — sheets, cells, formulas and charts — so it can be
          versioned, generated, reviewed and recomputed like any other piece of data.
        </Text>
      </Box>
    </Card>
  );
}

function WorkbookList() {
  const [records, setRecords] = useState<readonly WorkbookRecord[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<WorkbookRecord[]>('/cells').then(setRecords, (e: Error) => setError(e.message));
  }, []);
  const confirm = useConfirm();
  const remove = async (id: string) => {
    const sure = await confirm({
      title: `Delete ${id}?`,
      content: 'The workbook is removed from the store. This cannot be undone.',
      confirmButtonContent: 'Delete',
      confirmButtonType: 'danger',
    });
    if (!sure) return;
    const response = await fetch(`/cells/${id}`, { method: 'DELETE', headers: JSON_HEADERS });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(body.detail ?? `${response.status} ${response.statusText}`);
      return;
    }
    setRecords((current) => (current ?? []).filter((r) => r.id !== id));
  };
  const create = async () => {
    const taken = new Set((records ?? []).map((r) => r.id));
    let n = 1;
    while (taken.has(`untitled-${n}`)) n += 1;
    try {
      const made = await api<WorkbookRecord>('/cells', {
        method: 'POST',
        body: JSON.stringify({ collection: '', slug: `untitled-${n}`, workbook: STARTER }),
      });
      window.location.assign(`/cells/${made.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Box as="main" className="cells-app-list" px={[3, 4]} py={[4, 5]}>
      <Box maxWidth={FRONT_PAGE_WIDTH} mx="auto">
        <Hero />
        <Box py={[4, 5]}>
          <Eyebrow>Your workbooks</Eyebrow>
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            gap={3}
            mb={3}
          >
            <Heading as="h2" sx={{ fontSize: 4, letterSpacing: '-0.02em', m: 0 }}>
              Workbooks
            </Heading>
            <Button variant="primary" onClick={create}>
              New workbook
            </Button>
          </Box>
          {error && <Flash variant="danger">{error}</Flash>}
          {records === null && !error && <Text sx={{ color: 'fg.muted' }}>Loading…</Text>}
          {records !== null && records.length === 0 && (
            <Text sx={{ color: 'fg.muted' }}>No workbooks yet; start a new one.</Text>
          )}
          {records !== null && records.length > 0 && (
            <Box as="ul" listStyle="none" p={0} m={0}>
              {records.map((record) => (
                <Box
                  as="li"
                  key={record.id}
                  // The whole row opens the workbook: the link's box is stretched over it,
                  // the delete button sits above that box.
                  sx={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 3,
                    px: 2,
                    py: 2,
                    borderTop: '1px solid',
                    borderColor: 'border.subtle',
                    borderRadius: 2,
                    '&:hover, &:focus-within': { bg: 'canvas.subtle' },
                  }}
                >
                  <Box
                    as="a"
                    href={`/cells/${record.id}`}
                    sx={{
                      fontWeight: 'bold',
                      color: 'accent.fg',
                      textDecoration: 'none',
                      '&::after': { content: '""', position: 'absolute', inset: 0 },
                      '&:focus-visible': { outline: 'none' },
                      '&:focus-visible::after': {
                        outline: '2px solid',
                        outlineColor: 'accent.fg',
                        borderRadius: 2,
                      },
                    }}
                  >
                    {record.id}
                  </Box>
                  <Text sx={{ color: 'fg.muted', fontSize: 1, flex: 1, minWidth: 0 }}>
                    {record.workbook.sheets.map((s) => s.name).join(', ')}
                  </Text>
                  <IconButton
                    icon={TrashIcon}
                    variant="invisible"
                    size="small"
                    aria-label={`Delete ${record.id}`}
                    sx={{ position: 'relative', zIndex: 1 }}
                    onClick={() => void remove(record.id)}
                  />
                </Box>
              ))}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}

// ── One workbook ───────────────────────────────────────────────────────────

function Editor({ record }: { record: WorkbookRecord }) {
  const model = useMemo(() => newModel(record.workbook), [record]);
  const [status, setStatus] = useState('Saved');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const save = async () => {
      setStatus('Saving…');
      try {
        await api(`/cells/${record.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            collection: record.collection,
            slug: record.slug,
            workbook: model.toJSON(),
          }),
        });
        setStatus('Saved');
      } catch (e) {
        setStatus(`Not saved: ${(e as Error).message}`);
      }
    };
    const unsubscribe = model.subscribe(() => {
      setStatus('Edited');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(save, 800);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer.current);
    };
  }, [model, record]);
  return (
    <CellsProvider model={model}>
      <div className="cells-app">
        <div className="cells-app-header">
          <h1>{record.id}</h1>
          <span role="status">{status}</span>
          <Button as="a" href={`/cells/${record.id}/print`} target="_blank">
            Print
          </Button>
          <Button as="a" href="/" leadingVisual={HomeIcon} aria-label="Home: the workbooks">
            Home
          </Button>
        </div>
        <Toolbar />
        <FormulaBar />
        <div className="cells-app-grid">
          <Spreadsheet model={model} theme={theme} colorMode={colorMode} aria-label={record.id} />
        </div>
        <SheetTabs />
      </div>
    </CellsProvider>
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
  const model = useMemo(() => newModel(workbook, true), [workbook]);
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

// ── The address ────────────────────────────────────────────────────────────

function Page() {
  const path = window.location.pathname.replace(/\/+$/, '');
  const match = /^\/cells\/(.+?)(\/print)?$/.exec(path);
  const [record, setRecord] = useState<WorkbookRecord | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (match)
      api<WorkbookRecord>(`/cells/${match[1]}`).then(setRecord, (e: Error) => setError(e.message));
  }, [match?.[1]]);
  if (!match) return <WorkbookList />;
  if (error) return <Flash variant="danger">{error}</Flash>;
  if (record === null) return <p>Loading…</p>;
  return match[2] ? <Print record={record} /> : <Editor record={record} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Themed>
      <Page />
    </Themed>
  </StrictMode>,
);
