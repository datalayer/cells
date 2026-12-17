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

const URL = 'http://cells.test';
const STARTER = fromRows([['Month', 'Revenue']]);

let held: Map<string, unknown>;
let calls: string[];
let refuse: string | undefined;
let shell: ReactorPlatform;

const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

beforeEach(async () => {
  vi.useFakeTimers();
  held = new Map([['budget', fromRows([['Line', 1]])]]);
  calls = [];
  refuse = undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const path = url.slice(`${URL}/cells`.length);
    calls.push(`${method} ${path}`);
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
    held.set(collection ? `${collection}/${slug}` : slug, workbook);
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
