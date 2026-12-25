/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import { describe, expect, it } from 'vitest';
import {
  CELLS_FILE_EXTENSION,
  isCellsFileName,
  parseCellsFile,
  serializeCellsFile,
} from '../file.js';
import { fromRows } from '../format.js';

describe('a workbook file', () => {
  it('is named .cells, and nothing else is one', () => {
    expect(CELLS_FILE_EXTENSION).toBe('.cells');
    expect(isCellsFileName('budget.cells')).toBe(true);
    expect(isCellsFileName('Q3 Budget.CELLS')).toBe(true);
    expect(isCellsFileName('budget.cells.json')).toBe(false);
    expect(isCellsFileName('budget.cells.yaml')).toBe(false);
    expect(isCellsFileName('budget.json')).toBe(false);
  });

  it('holds the workbook as JSON, read back as it was written', () => {
    const workbook = fromRows([
      ['Rent', 900],
      ['Food', 300],
    ]);
    const text = serializeCellsFile(workbook);
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(workbook);
    expect(parseCellsFile(text)).toEqual(workbook);
  });

  it('refuses a text that is not JSON, or not a workbook', () => {
    expect(() => parseCellsFile('version: 1\nsheets: []\n')).toThrow(
      'This is not a workbook file: its text is not JSON',
    );
    expect(() => parseCellsFile('{"version": 2, "sheets": []}')).toThrow();
  });
});
