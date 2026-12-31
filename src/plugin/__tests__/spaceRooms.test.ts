/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The rooms of the spreadsheets of the Datalayer spaces: where the door is,
 * as whom it is asked, and what each refusal says: not shared, signed out,
 * gone, unreachable. Nothing is asked without a session.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DATALAYER_SOURCE,
  datalayerRoomDoors,
  datalayerWorkbookRooms,
  RoomDoorRefusal,
  type DatalayerRoomsSession,
} from '../index.js';

const USER = { id: 'u-ada', name: 'Ada Lovelace', color: '#8250df' };
const SPACER = 'https://core.example.org/';

const answer = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const session = (over: Partial<DatalayerRoomsSession> = {}): DatalayerRoomsSession => ({
  spacerUrl: () => SPACER,
  token: () => 'iam-token',
  user: () => USER,
  ...over,
});

const fetching = (reply: () => Promise<Response>) => {
  const fetched = vi.fn(async (_url: string, _init?: RequestInit) => reply());
  vi.stubGlobal('fetch', fetched);
  return fetched;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the door of a space’s spreadsheet', () => {
  it('is on Spacer, under the spreadsheet uid, asked as the person signed in', async () => {
    expect(datalayerRoomDoors(SPACER)).toBe('https://core.example.org/api/spacer/v1/sync');
    const fetched = fetching(async () =>
      answer({
        endpoint: '/api/spacer/v1/sync/ws',
        kind: 'spreadsheet',
        token: 'room-token',
        access: 'view',
      }),
    );
    const rooms = datalayerWorkbookRooms(session());
    expect(rooms.source).toBe(DATALAYER_SOURCE);
    expect(rooms.user()).toEqual(USER);
    expect(await rooms.door('01J/SHEET')).toEqual({
      endpoint: 'wss://core.example.org/api/spacer/v1/sync/ws',
      kind: 'spreadsheet',
      token: 'room-token',
      access: 'view',
    });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0][0]).toBe(
      'https://core.example.org/api/spacer/v1/sync/spreadsheet/01J%2FSHEET',
    );
    expect(fetched.mock.calls[0][1]).toMatchObject({
      headers: { Accept: 'application/json', Authorization: 'Bearer iam-token' },
    });
  });

  it('says a spreadsheet that is not shared with the person', async () => {
    fetching(async () =>
      answer({ success: false, message: 'Not authorized to access this item.' }, 403),
    );
    const refused = datalayerWorkbookRooms(session()).door('01JSHEET');
    await expect(refused).rejects.toBeInstanceOf(RoomDoorRefusal);
    await expect(refused).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/not shared with you/),
    });
  });

  it('says a spreadsheet that is gone', async () => {
    fetching(async () => answer({ detail: 'No item [01JSHEET].' }, 404));
    await expect(datalayerWorkbookRooms(session()).door('01JSHEET')).rejects.toMatchObject({
      status: 404,
      message: expect.stringMatching(/no longer in its space/),
    });
  });

  it('ends a session Spacer no longer knows, and says to sign in again', async () => {
    fetching(async () => answer({}, 401));
    const signedOut = vi.fn();
    await expect(
      datalayerWorkbookRooms(session({ signedOut })).door('01JSHEET'),
    ).rejects.toMatchObject({ status: 401, message: expect.stringMatching(/sign in again/) });
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it('says another refusal with its status and what the door said', async () => {
    fetching(async () => answer({ message: 'Solr is away.' }, 503));
    await expect(datalayerWorkbookRooms(session()).door('01JSHEET')).rejects.toThrow(
      'The room of this spreadsheet was refused (503): Solr is away.',
    );
  });

  it('says a door that cannot be reached', async () => {
    fetching(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(datalayerWorkbookRooms(session()).door('01JSHEET')).rejects.toThrow(
      'The room of this spreadsheet cannot be reached: Failed to fetch',
    );
  });

  it('refuses an answer that is not a spreadsheet room', async () => {
    fetching(async () =>
      answer({ endpoint: '/api/spacer/v1/sync/ws', kind: 'deck', token: 't', access: 'update' }),
    );
    await expect(datalayerWorkbookRooms(session()).door('01JSHEET')).rejects.toThrow(
      /did not answer/,
    );
  });

  it('asks nothing without a session, or without an address for Spacer', async () => {
    const fetched = fetching(async () => answer({}));
    await expect(
      datalayerWorkbookRooms(session({ token: () => undefined })).door('01JSHEET'),
    ).rejects.toMatchObject({
      status: 401,
      message: expect.stringMatching(/Sign in to Datalayer/),
    });
    await expect(
      datalayerWorkbookRooms(session({ spacerUrl: () => '' })).door('01JSHEET'),
    ).rejects.toThrow(/no address for the Datalayer spaces/);
    expect(fetched).not.toHaveBeenCalled();
  });
});
