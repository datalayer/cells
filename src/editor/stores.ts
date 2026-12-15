/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * Where a workbook is kept, as `SpreadsheetEditor` sees it: something that
 * loads the workbook and saves it. Two that need nothing but the page are
 * here; a host writes its own over whatever it stores workbooks in.
 *
 * @module editor/stores
 */

import type { CellsWorkbook } from '../core/index.js';

/** Where one workbook is loaded from and saved to. */
export interface WorkbookStore {
  /** The workbook. Rejects with an `Error` whose message is shown as it is. */
  load(): Promise<CellsWorkbook> | CellsWorkbook;
  /** Keep the workbook. Rejects with an `Error` whose message is shown as it is. */
  save(workbook: CellsWorkbook): Promise<void> | void;
}

/** A workbook kept for the page's life: what a demo or a test edits. */
export function memoryWorkbookStore(
  initial: CellsWorkbook,
): WorkbookStore & { current(): CellsWorkbook } {
  let held = initial;
  return {
    load: () => held,
    save: (workbook) => {
      held = workbook;
    },
    current: () => held,
  };
}

/** A workbook kept in this browser, under `key`: `initial` until one was saved. */
export function localStorageWorkbookStore(key: string, initial: CellsWorkbook): WorkbookStore {
  return {
    load: () => {
      const text = window.localStorage.getItem(key);
      if (text === null) return initial;
      try {
        return JSON.parse(text) as CellsWorkbook;
      } catch (error) {
        throw new Error(
          `What this browser holds under ${key} is not a workbook: ${(error as Error).message}`,
        );
      }
    },
    save: (workbook) => {
      window.localStorage.setItem(key, JSON.stringify(workbook));
    },
  };
}
