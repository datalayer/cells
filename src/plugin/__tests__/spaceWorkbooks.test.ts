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
import { fromRows } from '../../core/index.js';
import {
  cellsShellPlugins,
  getWorkbooksState,
  openSpaceWorkbook,
  removeWorkbook,
  resetWorkbooks,
  workbookModel,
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
