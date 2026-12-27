/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The rooms of the spreadsheets of the Datalayer spaces: what a host gives
 * the plugin (`spaces`) for a spreadsheet opened from the reader's spaces to
 * be edited in its room, with whoever else has it open.
 *
 * A spreadsheet of a Datalayer space has a `spreadsheet` room on Spacer,
 * behind the door the Datalayer editor asks:
 * `GET <spacer>/api/spacer/v1/sync/spreadsheet/<spreadsheet uid>` as the
 * person signed in, answered as every door answers ({@link askRoomDoor}).
 * Somebody the spreadsheet is shared with to view joins read-only; somebody
 * who may update it joins as an editor; anybody else is refused, said.
 *
 * What it costs: nothing until a spreadsheet of a space is opened; then one
 * call per connection (and one more by the room at each reconnection).
 *
 * @module plugin/spaceRooms
 */

import type { SpreadsheetRoomOptions } from '../collab/room.js';
import { askRoomDoor, RoomDoorRefusal, type SpaceWorkbookRooms } from './store.js';

/** The source of the Datalayer spaces, as the spaces plugin names it. */
export const DATALAYER_SOURCE = 'datalayer';

/** The Datalayer session a host reads its rooms with, each read when a door is asked. */
export interface DatalayerRoomsSession {
  /** Spacer's origin. */
  readonly spacerUrl: () => string | undefined;
  /** The token of the person signed in. */
  readonly token: () => string | undefined;
  /** Who they are in a room. */
  readonly user: () => SpreadsheetRoomOptions['user'] | undefined;
  /** Told when Spacer says the session has ended (401). */
  readonly signedOut?: () => void;
}

/** Where Spacer's doors are: `<this>/spreadsheet/<uid>` is a spreadsheet's. */
export const datalayerRoomDoors = (spacerUrl: string): string =>
  `${spacerUrl.replace(/\/+$/, '')}/api/spacer/v1/sync`;

/** What a refusal of Spacer's door means, in a sentence. */
const refusalOf = (refusal: RoomDoorRefusal): RoomDoorRefusal => {
  switch (refusal.status) {
    case 401:
      return new RoomDoorRefusal(
        'Your Datalayer session has ended: sign in again to open this spreadsheet.',
        401,
      );
    case 403:
      return new RoomDoorRefusal(
        'This spreadsheet is not shared with you: its room is open to who may view or update it.',
        403,
      );
    case 404:
      return new RoomDoorRefusal(
        'This spreadsheet is no longer in its space, or has no room to be edited in.',
        404,
      );
    default:
      return new RoomDoorRefusal(
        `The room of this spreadsheet was refused (${refusal.status}): ${refusal.message}`,
        refusal.status,
      );
  }
};

/**
 * The rooms of the spreadsheets of the Datalayer spaces, for the person the
 * session says is signed in. A door that refuses rejects with a
 * {@link RoomDoorRefusal} saying why; one that cannot be reached says so.
 */
export const datalayerWorkbookRooms = (session: DatalayerRoomsSession): SpaceWorkbookRooms => ({
  source: DATALAYER_SOURCE,
  user: session.user,
  door: async (artifact) => {
    const token = session.token()?.trim();
    if (!token)
      throw new RoomDoorRefusal('Sign in to Datalayer to open this spreadsheet in its room.', 401);
    const spacerUrl = session.spacerUrl()?.trim();
    if (!spacerUrl)
      throw new Error(
        'This page was given no address for the Datalayer spaces: the room of this spreadsheet cannot be found.',
      );
    try {
      return await askRoomDoor(datalayerRoomDoors(spacerUrl), artifact, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (failure) {
      if (failure instanceof RoomDoorRefusal) {
        if (failure.status === 401) session.signedOut?.();
        throw refusalOf(failure);
      }
      // `fetch` rejects with a TypeError when nothing answered.
      if (failure instanceof TypeError)
        throw new Error(`The room of this spreadsheet cannot be reached: ${failure.message}`);
      throw failure;
    }
  },
});
