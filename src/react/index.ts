/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The React surface of Cells.
 *
 * @module react
 */

export * from './hooks.js';
export {
  accessibleName,
  Cells,
  type CellRef,
  type CellsHandle,
  MIRROR_CAP,
  Spreadsheet,
  type SpreadsheetProps,
} from './Spreadsheet.js';
export {
  autoTheme,
  type ColorMode,
  PRIMER_VARIABLES,
  themeFromVariables,
  variantTheme,
} from './theme.js';
export {
  announce,
  type CollaborationNotice,
  collaborationNotice,
  MESSAGES,
  type Messages,
  READ_ONLY_SENTENCE,
} from './messages.js';
export { navigationFor } from './keys.js';
export { CORE_EXPORTS, MODEL_MEMBERS, type Surface } from './parity.js';
