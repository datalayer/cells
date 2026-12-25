/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * `@datalayer/cells/editor`: the spreadsheet editor as one component, usable
 * with no backend.
 *
 * @module editor
 */

export {
  SpreadsheetEditor,
  type SpreadsheetEditorHandle,
  type SpreadsheetEditorNotice,
  type SpreadsheetEditorProps,
  type SpreadsheetEditorState,
} from './SpreadsheetEditor.js';
export {
  StatusBar,
  type StatusBarProps,
  ZOOM_STEPS,
  selectionSummary,
  stepZoom,
} from './StatusBar.js';
export { localStorageWorkbookStore, memoryWorkbookStore, type WorkbookStore } from './stores.js';
export {
  CELLS_FILE_EXTENSION,
  CELLS_FILE_MEDIA_TYPE,
  isCellsFileName,
  parseCellsFile,
  serializeCellsFile,
} from '../core/file.js';
