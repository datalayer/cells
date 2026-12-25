/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A workbook as a file: `<name>.cells`, the workbook's JSON. It is what the
 * store of `datalayer cells` keeps, what *Export* downloads and what an
 * editor in a desktop or an IDE opens: one extension, one content.
 *
 * @module core/file
 */

import { validateWorkbook, type CellsWorkbook } from './format.js';

/** The extension of a workbook file. */
export const CELLS_FILE_EXTENSION = '.cells';

/** The media type of a workbook file's content. */
export const CELLS_FILE_MEDIA_TYPE = 'application/json';

/** Whether a file is a workbook, by its name. */
export const isCellsFileName = (name: string): boolean =>
  name.toLowerCase().endsWith(CELLS_FILE_EXTENSION);

/**
 * The workbook a `.cells` file holds: its text read as JSON and checked
 * against the format. A text that is not JSON, or not a workbook, is refused
 * with a sentence saying why.
 */
export function parseCellsFile(text: string): CellsWorkbook {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `This is not a workbook file: its text is not JSON (${(error as Error).message}).`,
    );
  }
  return validateWorkbook(data);
}

/** A workbook as the text of its `.cells` file, as `datalayer cells` writes it. */
export const serializeCellsFile = (workbook: CellsWorkbook): string =>
  `${JSON.stringify(workbook, null, 2)}\n`;
