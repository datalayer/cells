/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A spreadsheet of a space on the two sides of a split view, against a real
 * room server (`@datalayer/loro-sync`'s relay, in-process): the first side
 * through the store's open path (`openSpaceWorkbook`, `workbookModel`,
 * `workbookRoom`), the second through `joinWorkbookRoomAgain` on a model of
 * its own, as the app's `SecondPane` does. Each side has the grid's canvas
 * renderer on its model, as a `<Spreadsheet>` has. A cell typed on either
 * side reaches the other's model and is painted on the other's grid, whether
 * the room was empty or already held a workbook.
 */

import {
  buildReactorFromPlugins,
  type OpenArtifactRequest,
  type ReactorPlatform,
} from '@datalayer/reactor';
import { type RelayServer, startRelayServer } from '@datalayer/loro-sync/server';
import { createCanvas } from '@napi-rs/canvas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitViewUser } from '../../chrome/splitViewState.js';
import { bindRoom, type RoomBinding } from '../../collab/room.js';
import { createCellsModel, fromRows, type CellsModel } from '../../core/index.js';
import { CanvasRenderer } from '../../render/renderer.js';
import { TEST_THEME } from '../../render/__tests__/harness.js';
import {
  cellsShellPlugins,
  configureSpaceWorkbookRooms,
  joinWorkbookRoomAgain,
  openSpaceWorkbook,
  resetWorkbooks,
  workbookModel,
  workbookRoom,
  workbookRoomUser,
} from '../index.js';

vi.mock('lexical', () => {
  throw new Error('lexical was imported: the rooms are not Lexical-free');
});

let relay: RelayServer;
beforeAll(async () => {
  relay = await startRelayServer({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => {
  await relay.close();
});

const ADA = { id: 'u-ada', name: 'Ada', color: '#0969da' };
const FILE = fromRows([
  ['Month', 'Revenue'],
  ['Jan', 10],
]);

let n = 0;
const artifact = () => `01JSYNC${Date.now()}${(n += 1)}`;
const request = (id: string, write: (content: unknown) => Promise<void>): OpenArtifactRequest => ({
  id,
  type: 'spreadsheet',
  name: 'Budget 2027',
  location: { id: 's1', name: 'Product team' },
  source: 'datalayer',
  content: { read: async () => FILE, write },
});
const poll = <T>(read: () => T, want: T) =>
  expect.poll(read, { timeout: 10_000, interval: 20 }).toEqual(want);
const type = (model: CellsModel, row: number, col: number, value: string | number) => {
  const sheet = model.sheets[0].id;
  model.dispatch({ type: 'SET_CELLS', sheet, at: { row, col }, cells: [[value]] });
};
const at = (model: CellsModel, row: number, col: number) =>
  model.value(model.sheets[0].id, row, col);

/** The grid of a side: the canvas renderer on its model, its frames run by hand. */
const gridOf = (model: CellsModel) => {
  const queue: (() => void)[] = [];
  const renderer = new CanvasRenderer({
    model,
    grid: createCanvas(1, 1) as unknown as HTMLCanvasElement,
    overlay: createCanvas(1, 1) as unknown as HTMLCanvasElement,
    theme: TEST_THEME,
    schedule: (f) => queue.push(f),
  });
  const frame = () => {
    for (const f of queue.splice(0)) f();
  };
  renderer.setSize(800, 600, 1);
  frame();
  return {
    /** How many times the cells were painted (the whole grid, or a band of rows), frames run. */
    painted: () => {
      frame();
      return renderer.counters.gridFull + renderer.counters.gridPartial;
    },
    dispose: () => renderer.dispose(),
  };
};

let shell: ReactorPlatform;
let bindings: RoomBinding[] = [];
let grids: { dispose(): void }[] = [];
const doors = vi.fn();

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('[]', { status: 200 })),
  );
  shell = buildReactorFromPlugins(cellsShellPlugins({ backendUrl: 'http://cells.test' }));
  shell.start();
  doors.mockReset();
  doors.mockImplementation(async () => ({
    endpoint: relay.url,
    kind: 'spreadsheet',
    token: 'room-token',
    access: 'update',
  }));
  configureSpaceWorkbookRooms({ source: 'datalayer', door: doors, user: () => ADA });
});

afterEach(() => {
  for (const grid of grids) grid.dispose();
  grids = [];
  for (const binding of bindings) binding.dispose();
  bindings = [];
  shell.stop?.();
  resetWorkbooks();
  vi.unstubAllGlobals();
});

/** The two sides of a split view on the workbook `id`, each bound as the app binds it. */
const twoSides = async (uid: string, write: (content: unknown) => Promise<void>) => {
  const id = await openSpaceWorkbook(request(uid, write));
  const room = workbookRoom(id);
  if (room.state !== 'room') throw new Error(`not in a room: ${room.state}`);
  const first = workbookModel(id, shell);
  const firstBinding = bindRoom(first, room.collaboration);
  bindings.push(firstBinding);
  await firstBinding.whenBound();
  // The second side: a model of its own, joined once the first holds the room's workbook.
  const user = workbookRoomUser(id);
  if (user === undefined) throw new Error('nobody in the room');
  const options = await joinWorkbookRoomAgain(id, splitViewUser(user));
  const second = createCellsModel({ reactor: shell });
  const secondBinding = bindRoom(second, options);
  bindings.push(secondBinding);
  await secondBinding.whenBound();
  const firstGrid = gridOf(first);
  const secondGrid = gridOf(second);
  grids.push(firstGrid, secondGrid);
  return { id, first, second, firstBinding, secondBinding, firstGrid, secondGrid };
};

describe('a spreadsheet of a space on the two sides of a split view', () => {
  it('a cell typed on either side reaches the other, in a room the first side seeded', async () => {
    const write = vi.fn(async () => undefined);
    const { first, second, firstGrid, secondGrid } = await twoSides(artifact(), write);
    // The second side took the room's workbook.
    await poll(() => at(second, 1, 0), 'Jan');
    expect(doors).toHaveBeenCalledTimes(2);

    // What the other side typed is in the model, and on the grid: its cells are painted again.
    let before = secondGrid.painted();
    type(first, 1, 1, 3);
    await poll(() => at(second, 1, 1), 3);
    expect(secondGrid.painted()).toBeGreaterThan(before);
    before = firstGrid.painted();
    type(second, 5, 1, 'from the second side');
    await poll(() => at(first, 5, 1), 'from the second side');
    expect(firstGrid.painted()).toBeGreaterThan(before);
    before = secondGrid.painted();
    type(first, 1, 4, 'again');
    await poll(() => at(second, 1, 4), 'again');
    expect(secondGrid.painted()).toBeGreaterThan(before);
    // No door call per edit.
    expect(doors).toHaveBeenCalledTimes(2);
  }, 30_000);

  it('a cell typed on either side reaches the other, in a room that already held a workbook', async () => {
    const uid = artifact();
    // Somebody else (the Datalayer editor) seeded the room earlier, and is still there.
    const elsewhere = createCellsModel({ data: FILE });
    const hosted = bindRoom(elsewhere, {
      url: relay.url,
      id: uid,
      token: 't',
      user: { id: 'u-bob', name: 'Bob', color: '#bf3989' },
    });
    bindings.push(hosted);
    await hosted.whenBound();
    type(elsewhere, 2, 0, 'Feb');

    const write = vi.fn(async () => undefined);
    const { first, second, firstGrid, secondGrid } = await twoSides(uid, write);
    await poll(() => at(first, 2, 0), 'Feb');
    await poll(() => at(second, 2, 0), 'Feb');

    let before = secondGrid.painted();
    type(first, 1, 1, 3);
    await poll(() => at(second, 1, 1), 3);
    await poll(() => at(elsewhere, 1, 1), 3);
    expect(secondGrid.painted()).toBeGreaterThan(before);
    before = firstGrid.painted();
    type(second, 5, 1, 'from the second side');
    await poll(() => at(first, 5, 1), 'from the second side');
    expect(firstGrid.painted()).toBeGreaterThan(before);
  }, 30_000);

  it('still crosses after the space file was written from the first side', async () => {
    const write = vi.fn(async () => undefined);
    const { first, second } = await twoSides(artifact(), write);
    type(first, 1, 1, 3);
    await poll(() => at(second, 1, 1), 3);
    // The file is written a moment after the edit stops.
    await expect
      .poll(() => write.mock.calls.length, { timeout: 10_000, interval: 50 })
      .toBeGreaterThan(0);
    type(first, 2, 1, 4);
    await poll(() => at(second, 2, 1), 4);
    type(second, 3, 1, 5);
    await poll(() => at(first, 3, 1), 5);
  }, 30_000);
});
