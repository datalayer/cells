/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A spreadsheet of the reader's spaces, opened here through the reactor's
 * `ArtifactOpeners` point: it joins the list as `space/<id>`, its edits go
 * back to the space a moment after they stop and never to the backend, and
 * removing it leaves the space alone.
 *
 * Given the rooms of the spaces, it is edited in its room instead: the door
 * is asked once as it opens, a refusal opens nothing, a second connection
 * (the split view) asks the door for itself, and what is written back to the
 * space is the room's workbook, only while the page is in step with the room.
 */

import {
  artifactOpeners,
  buildReactorFromPlugins,
  openArtifact,
  resolveArtifactOpener,
  type OpenArtifactRequest,
  type ReactorPlatform,
} from '@datalayer/reactor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitViewOffer, splitViewUser } from '../../chrome/splitViewState.js';
import { fromRows } from '../../core/index.js';
import {
  cellsShellPlugins,
  configureSpaceWorkbookRooms,
  getWorkbooksState,
  joinWorkbookRoomAgain,
  openSpaceWorkbook,
  removeWorkbook,
  resetWorkbooks,
  RoomDoorRefusal,
  workbookModel,
  workbookRoom,
  workbookRoomUser,
  type RoomDoor,
  type SpaceWorkbookRooms,
} from '../index.js';

const BUDGET = fromRows([
  ['Month', 'Revenue'],
  ['Jan', 10],
]);

const request = (
  write?: (content: unknown) => Promise<void>,
  content: unknown = BUDGET,
): OpenArtifactRequest => ({
  id: '01JSHEET',
  type: 'spreadsheet',
  name: 'Budget 2027',
  location: { id: 's1', name: 'Product team' },
  source: 'datalayer',
  content: { read: async () => content, write },
});

let shell: ReactorPlatform;
const fetchMock = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  shell = buildReactorFromPlugins(cellsShellPlugins({ backendUrl: 'http://cells.test' }));
  shell.start();
  fetchMock.mockImplementation(async () => new Response('[]', { status: 200 }));
  await vi.runAllTimersAsync();
  fetchMock.mockClear();
});

afterEach(() => {
  shell.stop?.();
  resetWorkbooks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('openSpaceWorkbook', () => {
  it('lists the workbook under its space and opens it', async () => {
    expect(await openSpaceWorkbook(request(async () => undefined))).toBe('space/01jsheet');
    expect(getWorkbooksState()).toMatchObject({
      open: 'space/01jsheet',
      workbooks: [
        {
          id: 'space/01jsheet',
          title: 'Budget 2027',
          space: { name: 'Product team', saves: true },
        },
      ],
    });
  });

  it('refuses what is not a workbook', async () => {
    await expect(openSpaceWorkbook(request(undefined, { root: {} }))).rejects.toThrow(
      /not a workbook Cells reads/,
    );
  });

  it('writes an edit back to the space once the edits stop, never to the backend', async () => {
    const write = vi.fn(async () => undefined);
    const id = await openSpaceWorkbook(request(write));
    const model = workbookModel(id, shell);
    const sheet = model.toJSON().sheets[0];
    model.dispatch({ type: 'SET_CELLS', sheet: sheet.id, at: { row: 1, col: 1 }, cells: [[42]] });
    model.dispatch({ type: 'SET_CELLS', sheet: sheet.id, at: { row: 1, col: 1 }, cells: [[43]] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(model.toJSON());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getWorkbooksState().saving).toBe('saved');
  });

  it('says when the space refused an edit', async () => {
    const id = await openSpaceWorkbook(request(async () => Promise.reject(new Error('Forbidden'))));
    const model = workbookModel(id, shell);
    const sheet = model.toJSON().sheets[0];
    model.dispatch({ type: 'SET_CELLS', sheet: sheet.id, at: { row: 0, col: 0 }, cells: [['x']] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(getWorkbooksState()).toMatchObject({
      saving: 'failed',
      error: 'Not saved to Product team: Forbidden',
    });
  });

  it('keeps a copy in the page when the space takes no changes, and removes it from the list only', async () => {
    const id = await openSpaceWorkbook(request(undefined));
    expect(getWorkbooksState().workbooks[0].space).toEqual({ name: 'Product team', saves: false });
    removeWorkbook(id);
    await vi.advanceTimersByTimeAsync(1000);
    expect(getWorkbooksState().workbooks).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('a spreadsheet of a space in its room', () => {
  const USER = { id: 'u-ada', name: 'Ada Lovelace', color: '#8250df' };
  const door = (access: 'update' | 'view' = 'update', token = `room-${access}`): RoomDoor => ({
    endpoint: 'wss://core.example.org/api/spacer/v1/sync/ws',
    kind: 'spreadsheet',
    token,
    access,
  });
  const rooms = (asked: SpaceWorkbookRooms['door']): SpaceWorkbookRooms => ({
    source: 'datalayer',
    door: asked,
    user: () => USER,
  });
  const edit = (id: string, value: number) => {
    const model = workbookModel(id, shell);
    const sheet = model.toJSON().sheets[0];
    model.dispatch({
      type: 'SET_CELLS',
      sheet: sheet.id,
      at: { row: 1, col: 1 },
      cells: [[value]],
    });
    return model;
  };
  const CONNECTED = { status: 'connected', synced: true, readOnly: false } as const;

  it('asks its door once as it opens, beside the read, and is in its room from the first draw', async () => {
    const asked = vi.fn(async () => door());
    configureSpaceWorkbookRooms(rooms(asked));
    const id = await openSpaceWorkbook(request(async () => undefined));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledWith('01JSHEET');
    expect(getWorkbooksState().workbooks[0].space).toEqual({
      name: 'Product team',
      saves: true,
      room: true,
    });
    const room = workbookRoom(id);
    expect(room).toMatchObject({
      state: 'room',
      collaboration: {
        url: 'wss://core.example.org/api/spacer/v1/sync/ws',
        id: '01JSHEET',
        user: USER,
        readOnly: false,
      },
    });
    // The same object at every read: the grid joins once.
    expect(workbookRoom(id)).toBe(room);
    expect(workbookRoomUser(id)).toEqual(USER);
    // Signed in, the split view is offered on it; signed out, it is not.
    const inRoom = workbookRoom(id).state === 'room';
    expect(splitViewOffer({ signedIn: true, open: true, room: inRoom })).toBe('available');
    expect(splitViewOffer({ signedIn: false, open: true, room: inRoom })).toBe('hidden');
    // The first connection opens with the token the door answered; a reconnection asks again.
    if (room.state !== 'room') throw new Error('not a room');
    const token = room.collaboration.token as () => Promise<string>;
    expect(await token()).toBe('room-update');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await token()).toBe('room-update');
    expect(asked).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('opens nothing when the door refuses: no copy is edited instead', async () => {
    configureSpaceWorkbookRooms(
      rooms(async () => {
        throw new RoomDoorRefusal('This spreadsheet is not shared with you.', 403);
      }),
    );
    await expect(openSpaceWorkbook(request(async () => undefined))).rejects.toThrow(
      'This spreadsheet is not shared with you.',
    );
    expect(getWorkbooksState()).toMatchObject({ open: null, workbooks: [] });
  });

  it('asks no door, and opens nothing, when nobody is signed in', async () => {
    const asked = vi.fn(async () => door());
    configureSpaceWorkbookRooms({ ...rooms(asked), user: () => undefined });
    await expect(openSpaceWorkbook(request(async () => undefined))).rejects.toThrow(
      /Sign in to Datalayer/,
    );
    expect(asked).not.toHaveBeenCalled();
    expect(getWorkbooksState().workbooks).toEqual([]);
  });

  it('joins read-only what the person may only view, and writes nothing back', async () => {
    configureSpaceWorkbookRooms(rooms(async () => door('view')));
    const write = vi.fn(async () => undefined);
    const id = await openSpaceWorkbook(request(write));
    expect(workbookRoom(id)).toMatchObject({ state: 'room', collaboration: { readOnly: true } });
    const model = workbookModel(id, shell);
    // What the room says of a peer that may only view.
    model.setCollaboration({ status: 'connected', synced: true, readOnly: true });
    expect(model.readOnly).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(write).not.toHaveBeenCalled();
  });

  it('asks the door once more for a second connection, as the same person under another id', async () => {
    const asked = vi.fn(async () => door());
    configureSpaceWorkbookRooms(rooms(asked));
    const id = await openSpaceWorkbook(request(async () => undefined));
    const second = await joinWorkbookRoomAgain(id, splitViewUser(USER));
    expect(asked).toHaveBeenCalledTimes(2);
    expect(second).toMatchObject({
      url: 'wss://core.example.org/api/spacer/v1/sync/ws',
      id: '01JSHEET',
      user: { ...USER, id: 'u-ada#split-view' },
      readOnly: false,
    });
    // Not the first connection's options: a connection of its own.
    const first = workbookRoom(id);
    expect(first.state === 'room' && first.collaboration).not.toBe(second);
  });

  it('says what the door refuses a second connection', async () => {
    let calls = 0;
    configureSpaceWorkbookRooms(
      rooms(async () => {
        calls += 1;
        if (calls > 1) throw new RoomDoorRefusal('This spreadsheet is not shared with you.', 403);
        return door();
      }),
    );
    const id = await openSpaceWorkbook(request(async () => undefined));
    await expect(joinWorkbookRoomAgain(id, splitViewUser(USER))).rejects.toThrow(
      'This spreadsheet is not shared with you.',
    );
    await expect(joinWorkbookRoomAgain('nowhere', USER)).rejects.toThrow(/in no room/);
  });

  it('writes the room’s workbook back after an edit of this page, in step with the room only', async () => {
    configureSpaceWorkbookRooms(rooms(async () => door()));
    const write = vi.fn(async () => undefined);
    const id = await openSpaceWorkbook(request(write));
    const model = workbookModel(id, shell);
    // Joining the room, and what the others type, write nothing from here.
    model.setCollaboration(CONNECTED);
    model.replaceData(model.toJSON(), 'remote');
    await vi.advanceTimersByTimeAsync(2000);
    expect(write).not.toHaveBeenCalled();
    // An edit of this page: the room's workbook, as this page holds it, goes to the space.
    edit(id, 42);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(model.toJSON());
    expect(getWorkbooksState().saving).toBe('saved');
    // The connection is lost: a copy the others may be ahead of is not written.
    model.setCollaboration({ status: 'disconnected', synced: false, readOnly: false });
    edit(id, 43);
    await vi.advanceTimersByTimeAsync(5000);
    expect(write).toHaveBeenCalledTimes(1);
    expect(getWorkbooksState().saving).toBe('edited');
    // Back in step with the room: written once.
    model.setCollaboration(CONNECTED);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(model.toJSON());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is a copy saved back, as before, for a source the store has no rooms of', async () => {
    const asked = vi.fn(async () => door());
    configureSpaceWorkbookRooms({ ...rooms(asked), source: 'elsewhere' });
    const write = vi.fn(async () => undefined);
    const id = await openSpaceWorkbook(request(write));
    expect(asked).not.toHaveBeenCalled();
    expect(workbookRoom(id)).toEqual({ state: 'local' });
    expect(workbookRoomUser(id)).toBeUndefined();
    edit(id, 42);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe('the cells plugin as an opener', () => {
  it('opens spreadsheet artifacts and nothing else', async () => {
    expect(resolveArtifactOpener(artifactOpeners(shell), { type: 'notebook' }).ok).toBe(false);
    await expect(
      openArtifact(
        shell,
        request(async () => undefined),
      ),
    ).resolves.toEqual({
      plugin: '@datalayer/cells',
      opener: 'cells',
    });
    expect(getWorkbooksState().open).toBe('space/01jsheet');
  });
});
