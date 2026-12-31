/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The workbooks kept in a backend, the `/cells` API: what the page writes
 * there and when, and the workbook tools an agent works through.
 */

import { agentToolBundle, buildReactorFromPlugins, type ReactorPlatform } from '@datalayer/reactor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromRows } from '../../core/index.js';
import {
  CELLS_COMMANDS,
  cellsShellPlugins,
  getWorkbooksState,
  loadWorkbooks,
  openWorkbookModel,
  removeWorkbook,
  renameWorkbook,
  resetWorkbooks,
  startWorkbook,
  workbookModel,
} from '../index.js';
import { askRoomDoor, doorCollaboration, roomEndpoint } from '../store.js';

const URL = 'http://cells.test';
const STARTER = fromRows([['Month', 'Revenue']]);

let held: Map<string, unknown>;
let calls: string[];
let refuse: string | undefined;
/** Holds the answers to a method until let go. */
let wait: { method: string; until: Promise<void> } | undefined;
const hold = (method: string): (() => void) => {
  let go = () => {};
  wait = { method, until: new Promise((resolve) => (go = resolve)) };
  return () => {
    wait = undefined;
    go();
  };
};
let shell: ReactorPlatform;

const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

beforeEach(async () => {
  vi.useFakeTimers();
  held = new Map([['budget', fromRows([['Line', 1]])]]);
  calls = [];
  refuse = undefined;
  wait = undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const path = url.slice(`${URL}/cells`.length);
    calls.push(`${method} ${path}`);
    const waiting = wait;
    if (waiting?.method === method) await waiting.until;
    if (method === refuse) return answer(500, { detail: 'The disk is full.' });
    if (method === 'GET')
      return answer(
        200,
        [...held].map(([id, workbook]) => ({ id, workbook })),
      );
    if (method === 'DELETE') {
      held.delete(path.slice(1));
      return answer(204);
    }
    const { collection, slug, workbook } = JSON.parse(String(init.body));
    const id = collection ? `${collection}/${slug}` : slug;
    // As the server answers: an id of 64 characters at most, a PUT of what it
    // holds, and a creation over nothing.
    if (slug.length > 64) return answer(400, { detail: `Not a workbook id: ${id}` });
    if (method === 'PUT' && !held.has(id)) return answer(404, { detail: `No workbook ${id}` });
    const once = new Headers(init.headers).get('If-None-Match') === '*';
    if (method === 'POST' && once && held.has(id))
      return answer(409, { detail: `There is a workbook ${id} already.` });
    held.set(id, workbook);
    return answer(200, {});
  });
  shell = buildReactorFromPlugins(cellsShellPlugins({ backendUrl: URL, starter: STARTER }));
  shell.start();
  await vi.runAllTimersAsync();
  calls = [];
});

afterEach(() => {
  shell.stop?.();
  resetWorkbooks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settled = () => vi.advanceTimersByTimeAsync(1000);
const ids = () => getWorkbooksState().workbooks.map((w) => w.id);

describe('workbooks in a backend', () => {
  it('lists what the backend holds', () => {
    expect(ids()).toEqual(['budget']);
    expect(getWorkbooksState()).toMatchObject({ open: null, saving: 'saved' });
  });

  it('starts a new workbook from the starter, and the create command an empty one', async () => {
    expect(startWorkbook()).toBe('untitled');
    const created = shell.executeCommand<{ title: string }, { id: string }>(CELLS_COMMANDS.create, {
      title: 'Tea, 2027',
    });
    expect((await created).id).toBe('tea-2027');
    await settled();
    expect(calls).toEqual(['POST ', 'POST ']);
    expect(held.get('untitled')).toEqual(STARTER);
    expect(JSON.stringify(held.get('tea-2027'))).not.toContain('Revenue');
  });

  it('saves the open grid once, when its edits stop', async () => {
    shell.executeCommand(CELLS_COMMANDS.open, { id: 'budget' });
    expect(() => openWorkbookModel()).toThrow('still opening');
    const model = workbookModel('budget', shell);
    for (const value of [2, 3])
      model.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 1 }, cells: [[value]] });
    await vi.advanceTimersByTimeAsync(100);
    expect(getWorkbooksState().saving).toBe('edited');
    expect(calls).toEqual([]);
    await settled();
    expect(calls).toEqual(['PUT /budget']);
    expect(getWorkbooksState().saving).toBe('saved');
    expect(held.get('budget')).toEqual(model.toJSON());
  });

  it('writes a renamed workbook under its new name before the old one goes', async () => {
    expect(renameWorkbook('budget', 'Budget 2027')).toBe('budget-2027');
    await settled();
    expect(calls).toEqual(['POST ', 'DELETE /budget']);
    expect([...held.keys()]).toEqual(['budget-2027']);
  });

  it('deletes, and neither renames nor deletes a file opened in place', async () => {
    held.set('opened/plan', STARTER);
    await loadWorkbooks();
    expect(() => removeWorkbook('opened/plan')).toThrow('opened in place');
    expect(() => renameWorkbook('opened/plan', 'x')).toThrow('opened in place');
    removeWorkbook('budget');
    await settled();
    expect([...held.keys()]).toEqual(['opened/plan']);
  });

  it('says what the backend refused', async () => {
    refuse = 'POST';
    startWorkbook();
    await settled();
    expect(getWorkbooksState()).toMatchObject({ saving: 'failed', error: 'The disk is full.' });
  });
});

const edit = (id: string, value: number) =>
  workbookModel(id, shell).dispatch({
    type: 'SET_CELLS',
    sheet: 's1',
    at: { row: 0, col: 1 },
    cells: [[value]],
  });

describe('a backend that is slow, or refuses', () => {
  it('makes no workbook while the list is asked for, and keeps what it did not know of', async () => {
    held.set('untitled', STARTER);
    const go = hold('GET');
    const listed = loadWorkbooks();
    expect(getWorkbooksState().loading).toBe(true);
    expect(() => startWorkbook()).toThrow('still being listed');
    go();
    await listed;
    expect(getWorkbooksState().loading).toBeUndefined();
    expect(startWorkbook()).toBe('untitled-2');
    await settled();
    expect(held.get('untitled')).toBe(STARTER);
  });

  it('never writes over a workbook another page made meanwhile', async () => {
    held.set('untitled', STARTER);
    startWorkbook();
    await settled();
    expect(held.get('untitled')).toBe(STARTER);
    expect(getWorkbooksState()).toMatchObject({
      saving: 'failed',
      error: 'There is a workbook untitled already.',
    });
  });

  it('leaves what was renamed or deleted while it was listed', async () => {
    held.set('plan', STARTER);
    await loadWorkbooks();
    let answerList = () => {};
    const inner = globalThis.fetch;
    // An answer read before the writes, and heard after them.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const response = await inner(url, init);
      if ((init.method ?? 'GET') === 'GET')
        await new Promise<void>((resolve) => (answerList = resolve));
      return response;
    });
    const listed = loadWorkbooks();
    await vi.advanceTimersByTimeAsync(0);
    removeWorkbook('plan');
    renameWorkbook('budget', 'Costs');
    await settled();
    answerList();
    await listed;
    expect(ids()).toEqual(['costs']);
  });

  it('keeps a deleted workbook’s id until the backend let go of it', async () => {
    const go = hold('DELETE');
    removeWorkbook('budget');
    await vi.advanceTimersByTimeAsync(0);
    const made = shell.executeCommand<{ title: string }, { id: string }>(CELLS_COMMANDS.create, {
      title: 'Budget',
    });
    expect((await made).id).toBe('budget-2');
    go();
    await settled();
    expect([...held.keys()]).toEqual(['budget-2']);
  });

  it('puts back a workbook it could not delete', async () => {
    refuse = 'DELETE';
    removeWorkbook('budget');
    expect(ids()).toEqual([]);
    await settled();
    expect(ids()).toEqual(['budget']);
    expect(getWorkbooksState().error).toBe('budget: The disk is full.');
  });

  it('files a long title under an id the backend takes', async () => {
    const title = 'a'.repeat(80);
    for (const id of ['a'.repeat(64), `${'a'.repeat(62)}-2`]) {
      const made = shell.executeCommand<{ title: string }, { id: string }>(CELLS_COMMANDS.create, {
        title,
      });
      expect((await made).id).toBe(id);
    }
    await settled();
    expect(getWorkbooksState().error).toBeUndefined();
    expect(held.size).toBe(3);
  });

  it('says how each workbook stands, whatever is written of another', async () => {
    held.set('plan', STARTER);
    await loadWorkbooks();
    shell.executeCommand(CELLS_COMMANDS.open, { id: 'budget' });
    refuse = 'PUT';
    edit('budget', 2);
    await settled();
    refuse = undefined;
    shell.executeCommand(CELLS_COMMANDS.open, { id: 'plan' });
    edit('plan', 3);
    await settled();
    expect(getWorkbooksState()).toMatchObject({
      saving: 'saved',
      error: 'budget: The disk is full.',
    });
    shell.executeCommand(CELLS_COMMANDS.open, { id: 'budget' });
    expect(getWorkbooksState()).toMatchObject({ saving: 'failed', error: 'The disk is full.' });
    edit('budget', 4);
    await settled();
    expect(getWorkbooksState().saving).toBe('saved');
    expect(getWorkbooksState().error).toBeUndefined();
  });

  it('creates again, with the next edit, a workbook whose creation failed', async () => {
    refuse = 'POST';
    const id = startWorkbook();
    await settled();
    refuse = undefined;
    edit(id, 2);
    await settled();
    expect(getWorkbooksState().saving).toBe('saved');
    expect(held.get(id)).toEqual(workbookModel(id, shell).toJSON());
  });

  it('renames again, with the next edit, a workbook whose renaming failed', async () => {
    refuse = 'POST';
    renameWorkbook('budget', 'Costs');
    await settled();
    expect([...held.keys()]).toEqual(['budget']);
    refuse = undefined;
    edit('costs', 2);
    await settled();
    expect([...held.keys()]).toEqual(['costs']);
    expect(getWorkbooksState().error).toBeUndefined();
  });
});

describe('the workbook tools', () => {
  it('each runs a registered command, and listing leaves the open workbook open', async () => {
    const bundle = agentToolBundle(shell, 'cells-workbooks');
    expect(bundle?.commands.map((c) => c.name)).toEqual(bundle?.toolset);
    shell.executeCommand(CELLS_COMMANDS.open, { id: 'budget' });
    const list = bundle?.commands.find((c) => c.name === 'cells_list_workbooks');
    expect(await shell.executeCommand(list!.command)).toMatchObject({ open: 'budget' });
    expect(getWorkbooksState().open).toBe('budget');
  });
});

describe('a room’s door', () => {
  const ADA = { id: 'u-ada', name: 'Ada', color: '#8250df' };

  it('answers the rooms’ base as an address or as a path on its own origin', () => {
    const door = 'https://example.org/api/spacer/v1/sync';
    expect(roomEndpoint('/api/spacer/v1/sync/ws', door)).toBe(
      'wss://example.org/api/spacer/v1/sync/ws',
    );
    expect(roomEndpoint('/sync/ws', 'http://127.0.0.1:8798/sync')).toBe(
      'ws://127.0.0.1:8798/sync/ws',
    );
    expect(roomEndpoint('wss://rooms.example.org/sync/ws/', door)).toBe(
      'wss://rooms.example.org/sync/ws',
    );
    expect(() => roomEndpoint('ftp://example.org/ws', door)).toThrow(/not a websocket address/);
  });

  it('is asked once to open a spreadsheet, then once per reconnection, for a token that is still good', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response(
        JSON.stringify({
          endpoint: '/api/spacer/v1/sync/ws',
          kind: 'spreadsheet',
          token: `t${asked.length}`,
          access: 'view',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const door = 'https://example.org/api/spacer/v1/sync';
    expect((await askRoomDoor(door, 'a/b')).endpoint).toBe(
      'wss://example.org/api/spacer/v1/sync/ws',
    );
    expect(asked).toEqual(['https://example.org/api/spacer/v1/sync/spreadsheet/a%2Fb']);
    asked.length = 0;

    const room = await doorCollaboration(door, 'abc', ADA);
    expect(room).toMatchObject({
      url: 'wss://example.org/api/spacer/v1/sync/ws',
      id: 'abc',
      user: ADA,
      readOnly: true,
    });
    const token = room.token as () => Promise<string>;
    // The first connection joins with the token the door just gave; each later one asks again.
    expect(await token()).toBe('t1');
    expect(asked.length).toBe(1);
    expect(await token()).toBe('t2');
    expect(await token()).toBe('t3');
    expect(asked.length).toBe(3);

    // A door whose token names one life of the room is asked once.
    asked.length = 0;
    const local = await doorCollaboration(door, 'abc', ADA, { renew: false });
    expect(local.token).toBe('t1');
    expect(asked.length).toBe(1);
  });
});
