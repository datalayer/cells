/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * What the polite live region says after a change: a sentence per command,
 * from a table a host can translate (`messages` prop).
 *
 * @module react/messages
 */

import type { CollaborationState, Transaction } from '../core/model.js';
import { toA1, zoneToA1 } from '../core/zone.js';

import type { CoreCommand } from '../core/commands.js';

/** A sentence per command type; a command is passed as it was dispatched. */
export type Messages = Readonly<Record<string, (command: { readonly type: string }) => string>>;

type Of<T extends CoreCommand['type']> = Extract<CoreCommand, { type: T }>;
/** A message for one core command type, typed by it. */
const say =
  <T extends CoreCommand['type']>(_type: T, f: (c: Of<T>) => string) =>
  (c: { readonly type: string }) =>
    f(c as Of<T>);

const axisWord = (c: { axis: string; n?: number }) =>
  c.axis === 'rows' ? (c.n === 1 ? 'row' : 'rows') : c.n === 1 ? 'column' : 'columns';

/** The live region's sentences by command type, to translate or override through the `messages` prop. */
export const MESSAGES: Messages = {
  SET_CELLS: say('SET_CELLS', (c) => `Edited ${toA1(c.at)}`),
  SET_STYLE: say('SET_STYLE', (c) => `Formatted ${zoneToA1(c.zone)}`),
  CLEAR: say('CLEAR', (c) => `Cleared ${zoneToA1(c.zone)}`),
  INSERT_AXIS: say('INSERT_AXIS', (c) => `Inserted ${c.n} ${axisWord(c)} at ${c.at + 1}`),
  DELETE_AXIS: say('DELETE_AXIS', (c) => `Deleted ${c.n} ${axisWord(c)} at ${c.at + 1}`),
  MOVE_AXIS: say('MOVE_AXIS', (c) => `Moved ${c.n} ${axisWord(c)}`),
  RESIZE_AXIS: say(
    'RESIZE_AXIS',
    (c) => `Resized ${axisWord({ axis: c.axis, n: c.to - c.from + 1 })}`,
  ),
  HIDE_AXIS: say(
    'HIDE_AXIS',
    (c) => `${c.hidden ? 'Hid' : 'Showed'} ${axisWord({ axis: c.axis, n: c.to - c.from + 1 })}`,
  ),
  MERGE: say('MERGE', (c) => `Merged ${zoneToA1(c.zone)}`),
  UNMERGE: say('UNMERGE', (c) => `Unmerged ${zoneToA1(c.zone)}`),
  ADD_SHEET: say('ADD_SHEET', (c) => `Added sheet ${c.name ?? ''}`.trim()),
  DELETE_SHEET: say('DELETE_SHEET', () => 'Deleted a sheet'),
  RENAME_SHEET: say('RENAME_SHEET', (c) => `Renamed the sheet to ${c.name}`),
  MOVE_SHEET: say('MOVE_SHEET', () => 'Moved a sheet'),
  FREEZE: say('FREEZE', (c) => `Froze ${c.rows} rows and ${c.cols} columns`),
  // Charts (§3.12).
  INSERT_CHART: (c) =>
    `Inserted a ${(c as unknown as { chart: { type: string } }).chart.type} chart`,
  UPDATE_CHART: () => 'Changed the chart',
  MOVE_CHART: () => 'Moved the chart',
  RESIZE_CHART: () => 'Resized the chart',
  DELETE_CHART: () => 'Deleted the chart',
};

/** What a model in a room says of it: why nothing can be typed, or that it is offline. */
export interface CollaborationNotice {
  readonly text: string;
  /** `waiting`: it will pass; `view`: this peer may only read; `error`: the room stopped. */
  readonly tone: 'waiting' | 'view' | 'offline' | 'error';
}

/** The sentence a typed key gets on a read-only spreadsheet. */
export const READ_ONLY_SENTENCE = 'This spreadsheet is read-only: nothing was changed.';

/** What to say of a model's room, or `null` when there is nothing to say (no room, or all is well). */
export function collaborationNotice(state: CollaborationState | null): CollaborationNotice | null {
  if (state === null) return null;
  if (state.status === 'closed')
    return {
      text: state.error ?? 'The room closed: reload to join it again.',
      tone: 'error',
    };
  if (!state.synced && state.readOnly)
    return state.status === 'disconnected'
      ? { text: 'Offline: waiting for the room.', tone: 'offline' }
      : { text: 'Joining the room…', tone: 'waiting' };
  if (state.readOnly)
    return { text: 'View only: you can read this spreadsheet, not change it.', tone: 'view' };
  if (state.status !== 'connected')
    return { text: 'Offline: your changes are sent when the room is back.', tone: 'offline' };
  return null;
}

/** The sentence for a transaction; a plugin's command without a message says its label. */
export function announce(tx: Transaction, messages: Messages = MESSAGES): string {
  const human = tx.label.toLowerCase().replace(/_/g, ' ');
  if (tx.origin === 'undo') return `Undo: ${human}`;
  if (tx.origin === 'redo') return `Redo: ${human}`;
  if (tx.commands.length === 1) {
    const say = messages[tx.commands[0].type];
    if (say) return say(tx.commands[0] as never);
  }
  return tx.label;
}
