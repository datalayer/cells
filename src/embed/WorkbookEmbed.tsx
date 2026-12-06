/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A workbook embedded in another page: the formula bar, the grid and the
 * sheet tabs in a framed card, in the host's theme and colour mode. It
 * starts from a workbook (the starter one when none is given: six months,
 * a profit by formula, totals and a column chart). Nothing is saved: a
 * reader may try the formulas, and the page keeps the workbook it was given.
 *
 * @module embed/WorkbookEmbed
 */

import { Box, Card } from '@datalayer/primer-addons';
import { useMemo, type ReactElement } from 'react';
import { CellsChartsPlugin } from '../charts/index.js';
import { FormulaBar } from '../chrome/FormulaBar.js';
import { SheetTabs } from '../chrome/SheetTabs.js';
import { createCellsModel } from '../core/index.js';
import type { CellsWorkbook } from '../core/index.js';
import { CellsProvider } from '../react/hooks.js';
import { Spreadsheet } from '../react/Spreadsheet.js';
import starter from './starterWorkbook.json' with { type: 'json' };

/** The workbook *New workbook* and `cells new` create, and the embed shows by default. */
export const STARTER_WORKBOOK = starter as unknown as CellsWorkbook;

/** The props of {@link WorkbookEmbed}. */
export interface WorkbookEmbedProps {
  /** The workbook to show; the starter workbook when absent. */
  readonly workbook?: CellsWorkbook;
  /** How tall the grid is, in CSS. */
  readonly height?: string;
  /** Show it, but let nobody change it. */
  readonly readOnly?: boolean;
  /** What a screen reader calls the grid. */
  readonly label?: string;
}

/** A workbook in a page: formula bar, grid and sheet tabs, in the host's theme. */
export function WorkbookEmbed({
  workbook,
  height = '420px',
  readOnly = false,
  label = 'Workbook',
}: WorkbookEmbedProps): ReactElement {
  const model = useMemo(
    () =>
      createCellsModel({
        data: workbook ?? STARTER_WORKBOOK,
        readOnly,
        plugins: [CellsChartsPlugin],
      }),
    [workbook, readOnly],
  );
  return (
    <Card border shadow="none" variant="default" sx={{ p: 0, overflow: 'hidden' }}>
      <CellsProvider model={model}>
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
          {!readOnly && <FormulaBar />}
          <Box sx={{ position: 'relative', height }}>
            <Spreadsheet model={model} theme="auto" colorMode="auto" aria-label={label} />
          </Box>
          <SheetTabs />
        </Box>
      </CellsProvider>
    </Card>
  );
}
