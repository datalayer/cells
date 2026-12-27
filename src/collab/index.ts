/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * `@datalayer/cells/collab`: real-time collaboration over Loro, in the
 * generic rooms of `@datalayer/loro-sync`.
 *
 * @module collab
 */

export {
  AxisOrder,
  type AxisEntry,
  implicitId,
  implicitIndex,
  insert,
  move,
  remove,
} from './axis.js';
export { type BindingOptions, LoroBinding, type PresenceIds } from './binding.js';
export {
  bindRoom,
  bridgeDocs,
  type Collaboration,
  isRoom,
  joinSpreadsheetRoom,
  PRESENCE_MS,
  publishPresence,
  type RoomBinding,
  type SpreadsheetPresence,
  type SpreadsheetRoom,
  type SpreadsheetRoomOptions,
} from './room.js';
