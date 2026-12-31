/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A model in a room (§3.9): `@datalayer/loro-sync`'s generic rooms carry the
 * document and the presence; this module binds a `CellsModel` to one.
 *
 * - **One socket.** A room is one WebSocket: the document's updates and the
 *   presence travel on it. Nothing here opens another, and nothing asks a
 *   server anything per edit.
 * - **The document.** Once the room is synced, a {@link LoroBinding} is made
 *   on its document: an empty room is seeded with the model's workbook, any
 *   other replaces it. Until then the model is read-only, so nothing typed
 *   meanwhile is lost to what the room holds.
 * - **Access.** A room that only lets this peer view (`access: 'view'`)
 *   makes the model read-only for as long; it writes nothing, the seed included.
 * - **Presence.** The local selection, the cell being edited and the selected
 *   chart are published in id form, at most once per {@link PRESENCE_MS}; the
 *   other peers' come back as the model's `remotePresence`, which only the
 *   overlay canvas draws.
 *
 * @module collab/room
 */

import {
  type JoinRoomOptions,
  joinRoom,
  type PresenceState,
  type Room,
  type RoomError,
} from '@datalayer/loro-sync';
import type { LoroDoc } from 'loro-crdt';
import type { CellsModel, CollaborationState, RemotePeer } from '../core/model.js';
import { LoroBinding, type PresenceIds } from './binding.js';

/** A spreadsheet room of `@datalayer/loro-sync`. */
export type SpreadsheetRoom = Room<'spreadsheet'>;

/**
 * Where and as whom to join a spreadsheet room: `joinRoom`'s options less
 * the kind (a spreadsheet), the document (the room's own) and the seed (the
 * binding's). The room is at `<url>/spreadsheet/<id>?token=<token>`.
 */
export type SpreadsheetRoomOptions = Omit<JoinRoomOptions<'spreadsheet'>, 'kind' | 'doc' | 'seed'>;

/**
 * The collaboration of a spreadsheet: a room the host joined and owns, or
 * the options to join one for as long as the spreadsheet is shown.
 */
export type Collaboration = SpreadsheetRoom | SpreadsheetRoomOptions;

/** What a peer publishes as its presence's `selection`: where it is, in id form. */
export interface SpreadsheetPresence extends PresenceIds {
  /** The cell being edited: [rowId, colId]. */
  readonly editing?: readonly [string, string];
  /** The selected chart's id. */
  readonly chart?: string;
}

/** The least time between two computations of the local presence, ms: the room's own throttle. */
export const PRESENCE_MS = 50;

/** A model bound to a room. */
export interface RoomBinding {
  readonly room: SpreadsheetRoom;
  /** The binding on the room's document: `null` until the room's first sync. */
  readonly binding: LoroBinding | null;
  /** Resolves once the model holds what the room holds; rejects when the room stops first. */
  whenBound(): Promise<LoroBinding>;
  /** Say whether the grid has the focus: the other peers dim a collaborator who looks elsewhere. */
  setFocused(focused: boolean): void;
  /** Unbind the model. A room joined from options is left; a room the host passed stays open. */
  dispose(): void;
}

/** Whether a collaboration is a joined room rather than the options to join one. */
export function isRoom(collaboration: Collaboration): collaboration is SpreadsheetRoom {
  return 'doc' in collaboration && 'presence' in collaboration;
}

/** Join a spreadsheet room: `joinRoom` with the kind said. One WebSocket, reconnecting by itself. */
export function joinSpreadsheetRoom(options: SpreadsheetRoomOptions): SpreadsheetRoom {
  return joinRoom({ ...options, kind: 'spreadsheet' });
}

/**
 * Bind a model to a room, now and until `dispose()`: the document once the
 * room is synced, undo and redo per peer, the presence both ways, and the
 * room's state as `model.collaboration`.
 */
export function bindRoom(model: CellsModel, collaboration: Collaboration): RoomBinding {
  const owned = !isRoom(collaboration);
  const room = isRoom(collaboration) ? collaboration : joinSpreadsheetRoom(collaboration);
  if (room.kind !== 'spreadsheet') {
    throw new Error(`A spreadsheet binds to a spreadsheet room: this one is a ${room.kind}.`);
  }
  if (model.collaboration !== null) {
    if (owned) room.close();
    throw new Error('This model is in a room already: dispose that binding first.');
  }

  let binding: LoroBinding | null = null;
  let stopPresence: (() => void) | undefined;
  let error: RoomError | null = null;
  let disposed = false;
  let focused = true;

  const report = () => {
    const state: CollaborationState = {
      status: room.status,
      synced: room.synced,
      // Nothing is typed before the first sync: the room's content would replace it.
      readOnly: room.readOnly || binding === null,
      ...(error !== null ? { error: error.message } : {}),
    };
    model.setCollaboration(state);
  };

  const bind = () => {
    if (disposed || binding !== null || !room.synced) return;
    // The room's access is known before the sync ends (its first frame says it).
    model.setCollaboration({
      status: room.status,
      synced: true,
      readOnly: room.readOnly,
    });
    binding = new LoroBinding(model, room.doc as LoroDoc, {
      peer: room.peerId,
      seed: !room.readOnly,
    });
    model.setHistory(binding);
    stopPresence = publishPresence(model, room, binding, () => focused);
  };

  const offs = [
    room.on('status', report),
    room.on('synced', (synced) => {
      if (synced) {
        error = null;
        bind();
      }
      report();
    }),
    room.on('readOnly', (readOnly) => {
      report();
      // A peer that could only view an empty room, and may now write, seeds it.
      if (!readOnly && room.synced) binding?.seedIfEmpty();
    }),
    room.on('error', (roomError) => {
      error = roomError;
      report();
    }),
  ];
  report();
  bind();
  report();

  return {
    room,
    get binding() {
      return binding;
    },
    whenBound: async () => {
      if (binding === null) await room.whenSynced();
      if (binding === null) throw new Error('The room binding was disposed before it synced.');
      return binding;
    },
    setFocused: (next) => {
      focused = next;
      if (binding !== null) room.presence.setLocal({ focused });
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const off of offs) off();
      stopPresence?.();
      binding?.dispose();
      binding = null;
      model.setHistory(null);
      model.setCollaboration(null);
      if (owned) room.close();
    },
  };
}

/**
 * Presence (§3.9): the local selection, the cell being edited and the
 * selected chart go out as the presence's `selection`, in id form, computed
 * at most once per {@link PRESENCE_MS} (the last move always going out); the
 * other peers' states come back as the model's `remotePresence`, at this
 * peer's positions. Returns the function that stops it.
 */
export function publishPresence(
  model: CellsModel,
  room: SpreadsheetRoom,
  binding: LoroBinding,
  focused: () => boolean = () => true,
): () => void {
  const presence = room.presence;
  let last = '';
  let lastAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const publish = () => {
    timer = null;
    lastAt = Date.now();
    const edit = model.edit;
    const ids = binding.selectionToIds(model.selection);
    const selection: SpreadsheetPresence = {
      ...ids,
      ...(edit !== null && edit.sheet === model.selection.sheet
        ? {
            editing: binding.selectionToIds({
              ...model.selection,
              active: { row: edit.row, col: edit.col },
            }).active,
          }
        : {}),
      ...(model.selectedChart !== null ? { chart: model.selectedChart } : {}),
    };
    const key = JSON.stringify(selection);
    if (key === last) return;
    last = key;
    presence.setLocal({ selection, focused: focused() });
  };
  /** A move: published at once when the last one is old enough, else once at the end of the wait. */
  const local = () => {
    if (timer !== null) return;
    const wait = lastAt + PRESENCE_MS - Date.now();
    if (wait <= 0) publish();
    else timer = setTimeout(publish, wait);
  };

  let shown = 0;
  const remote = () => {
    const peers: RemotePeer[] = [];
    const self = presence.getUser().id;
    for (const [peerId, state] of presence.states() as Map<
      string,
      PresenceState<SpreadsheetPresence>
    >) {
      if (peerId === room.peerId) continue;
      const cells = state.selection;
      if (cells === null || cells === undefined || state.kind !== 'spreadsheet') continue;
      const selection = binding.selectionFromIds(cells);
      if (selection === undefined) continue;
      const editing =
        cells.editing === undefined
          ? undefined
          : binding.selectionFromIds({
              sheet: cells.sheet,
              zones: cells.zones,
              active: cells.editing,
            })?.active;
      peers.push({
        id: peerId,
        user: {
          id: state.user.id,
          name: state.user.name,
          color: state.user.color,
          ...(state.user.avatarUrl ? { avatarUrl: state.user.avatarUrl } : {}),
        },
        sheet: selection.sheet,
        zones: selection.zones,
        active: selection.active,
        ...(editing !== undefined ? { editing } : {}),
        ...(cells.chart !== undefined ? { chart: cells.chart } : {}),
        focused: state.focused !== false,
        self: state.user.id === self,
      });
    }
    // Nobody before, nobody now: nothing to tell the overlay.
    if (peers.length === 0 && shown === 0) return;
    shown = peers.length;
    peers.sort((a, b) => (a.id < b.id ? -1 : 1));
    model.setRemotePresence(peers);
  };

  publish();
  const stops = [
    model.subscribeSelection(local),
    model.subscribeEdit(local),
    // Rows and columns moved by anyone move where the peers are.
    model.subscribe(() => {
      if (shown > 0) remote();
    }),
    presence.subscribe((event) => {
      if (!event.local) remote();
    }),
  ];
  remote();
  return () => {
    if (timer !== null) clearTimeout(timer);
    for (const s of stops) s();
    model.setRemotePresence([]);
  };
}

/**
 * Two documents in one page, each other's peer with no server: every local
 * update of one is imported into the other. For the example and for tests;
 * returns the function that stops it.
 */
export function bridgeDocs(a: LoroDoc, b: LoroDoc): () => void {
  const stopA = a.subscribeLocalUpdates((update) => b.import(update));
  const stopB = b.subscribeLocalUpdates((update) => a.import(update));
  b.import(a.export({ mode: 'update' }));
  a.import(b.export({ mode: 'update' }));
  return () => {
    stopA();
    stopB();
  };
}
