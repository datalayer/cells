/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The status bar under the grid: what the selection adds up to (sum, average
 * and count of its numbers, once it holds more than one cell) and the zoom.
 *
 * @module editor/StatusBar
 */

import { DashIcon, PlusIcon } from '@primer/octicons-react';
import { Button, IconButton } from '@primer/react';
import { useCells, useSelection } from '../react/hooks.js';
import { numberToText } from '../formula/values.js';

/** The zoom levels the buttons step through; the grid takes 0.5 to 4. */
export const ZOOM_STEPS: readonly number[] = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3, 4];

/** The next zoom step up or down from `zoom`, kept within the steps. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0)
    return ZOOM_STEPS.find((z) => z > zoom + 1e-9) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-9) ?? ZOOM_STEPS[0];
}

/** Past this many cells a selection is not added up: a whole sheet selected stays instant. */
const SUMMARY_LIMIT = 200_000;

/** The sum, average and count of the numbers in the selection; `undefined` for one cell or too many. */
export function selectionSummary(
  rows: (zone: { top: number; left: number; bottom: number; right: number }) => unknown[][],
  zones: readonly { top: number; left: number; bottom: number; right: number }[],
): { sum: number; average: number; count: number } | undefined {
  const cells = zones.reduce((n, z) => n + (z.bottom - z.top + 1) * (z.right - z.left + 1), 0);
  if (cells < 2 || cells > SUMMARY_LIMIT) return undefined;
  let sum = 0;
  let count = 0;
  for (const zone of zones)
    for (const row of rows(zone))
      for (const value of row)
        if (typeof value === 'number' && Number.isFinite(value)) {
          sum += value;
          count += 1;
        }
  return count === 0 ? undefined : { sum, average: sum / count, count };
}

/** The props of `<StatusBar>`. */
export interface StatusBarProps {
  readonly zoom: number;
  readonly onZoom: (zoom: number) => void;
}

/** The selection's summary on the left, the zoom on the right. */
export function StatusBar({ zoom, onZoom }: StatusBarProps) {
  const model = useCells();
  const selection = useSelection();
  const summary = selectionSummary((zone) => model.toRows(zone, selection.sheet), selection.zones);
  return (
    <div
      data-cells-status-bar=""
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        padding: '2px 8px',
        fontSize: 12,
        borderTop: '1px solid var(--borderColor-muted, #d0d7de)',
      }}
    >
      <span role="status" aria-live="polite" data-cells-summary="" style={{ opacity: 0.8 }}>
        {summary
          ? `Sum ${numberToText(summary.sum)} · Average ${numberToText(summary.average)} · Count ${summary.count}`
          : ''}
      </span>
      <div role="group" aria-label="Zoom" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <IconButton
          icon={DashIcon}
          aria-label="Zoom out"
          size="small"
          variant="invisible"
          disabled={zoom <= ZOOM_STEPS[0]}
          onClick={() => onZoom(stepZoom(zoom, -1))}
          data-cells-zoom-out=""
        />
        <Button
          size="small"
          variant="invisible"
          aria-label={`Zoom ${Math.round(zoom * 100)}%, reset to 100%`}
          onClick={() => onZoom(1)}
          data-cells-zoom=""
        >
          {Math.round(zoom * 100)}%
        </Button>
        <IconButton
          icon={PlusIcon}
          aria-label="Zoom in"
          size="small"
          variant="invisible"
          disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
          onClick={() => onZoom(stepZoom(zoom, 1))}
          data-cells-zoom-in=""
        />
      </div>
    </div>
  );
}
