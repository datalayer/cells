/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The workbooks a shell lists, and the one it shows. A workbook's model is
 * made the first time it is opened, on the shell's own Reactor platform, so
 * every plugin of the shell (a function, a command, a cell type) reaches every
 * grid; it stays made, so switching away and back keeps its state and history.
 *
 * With a backend ({@link configureWorkbooksBackend}: the `/cells` API of
 * `datalayer cells serve`), the list is what the backend holds, and every
 * change is written to it: a new workbook, a rename, a deletion, and the open
 * grid's edits, a moment after they stop. The page answers at once and the
 * write follows; one that fails is said in the state's `error`.
 *
 * @module plugin/store
 */

import type { ReactorPlatform } from '@datalayer/reactor';
import { useSyncExternalStore } from 'react';
import type { CellsWorkbook } from '../core/format.js';
import { type CellsModel, createCellsModel } from '../core/model.js';

/** A workbook in the catalog: what it is called, and what it holds until opened. */
export interface WorkbookEntry {
  readonly id: string;
  readonly title: string;
  /** Its content; none for an empty workbook. */
  readonly data?: CellsWorkbook;
}

interface Item {
  id: string;
  title: string;
  data?: CellsWorkbook;
  model?: CellsModel;
  /** Which registration put it here (`host`, a plugin's contribution, `new`, or `server`): removing one leaves the others. */
  source: string;
  /** The last write to the backend: the next one waits for it, so a save never overtakes a creation. */
  written?: Promise<void>;
  /** The save that waits for the edits to stop. */
  timer?: ReturnType<typeof setTimeout>;
}

/** Where the workbooks are kept, and what *New workbook* starts from. */
export interface WorkbooksBackend {
  /** The origin serving `/cells` (`datalayer cells serve`). */
  readonly url: string;
  /** What *New workbook* starts from; an empty sheet without it. The create command's is always empty. */
  readonly starter?: CellsWorkbook;
}

/** Whether the open workbook is written: nothing to say without a backend. */
export type WorkbookSaving = 'saved' | 'edited' | 'saving' | 'failed';

interface State {
  readonly workbooks: readonly { readonly id: string; readonly title: string }[];
  readonly open: string | null;
  /** How the open workbook stands with the backend. */
  readonly saving?: WorkbookSaving;
  /** What the backend last refused. */
  readonly error?: string;
}

/** A workbook opened from a file the server was given: it is saved in place, under its file's name. */
const OPENED = 'opened/';
const SAVE_DELAY_MS = 800;

const items = new Map<string, Item>();
let open: string | null = null;
let state: State = { workbooks: [], open: null };
const listeners = new Set<() => void>();
let counter = 0;
let backend: WorkbooksBackend | undefined;
let saving: WorkbookSaving | undefined;
let error: string | undefined;

function changed(): void {
  state = {
    workbooks: [...items.values()].map(({ id, title }) => ({ id, title })),
    open,
    ...(backend ? { saving: saving ?? 'saved' } : {}),
    ...(error ? { error } : {}),
  };
  for (const l of [...listeners]) l();
}

/** Hear changes to the shell's workbook list; returns the unsubscriber. */
export function subscribeWorkbooks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The shell's workbooks and the one open. */
export function getWorkbooksState(): State {
  return state;
}

/** The catalog and the open workbook, re-rendering when they change. */
export function useWorkbooksState(): State {
  return useSyncExternalStore(subscribeWorkbooks, getWorkbooksState, getWorkbooksState);
}

/** Hand in workbooks; the returned function takes them back out (unless renamed or opened since, they go). */
export function registerWorkbooks(entries: readonly WorkbookEntry[], source = 'host'): () => void {
  for (const e of entries) {
    if (items.has(e.id)) throw new Error(`A workbook with id '${e.id}' is in the catalog already.`);
    items.set(e.id, { id: e.id, title: e.title, data: e.data, source });
  }
  changed();
  return () => {
    for (const e of entries) if (items.get(e.id)?.source === source) items.delete(e.id);
    if (open !== null && !items.has(open)) open = null;
    changed();
  };
}

async function request<T>(to: WorkbooksBackend, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${to.url}/cells${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `${response.status} ${response.statusText}`);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** One write for a workbook, after the ones before it; what went wrong is said in the state. */
function write(item: Item, run: (to: WorkbooksBackend) => Promise<unknown>): Promise<void> {
  const to = backend;
  if (to === undefined) return Promise.resolve();
  const shown = (next: WorkbookSaving) => {
    if (item.id === open) saving = next;
  };
  item.written = (item.written ?? Promise.resolve())
    .then(() => {
      shown('saving');
      changed();
      return run(to);
    })
    .then(
      () => {
        shown('saved');
        error = undefined;
      },
      (failure: unknown) => {
        shown('failed');
        error = failure instanceof Error ? failure.message : String(failure);
      },
    )
    .then(changed);
  return item.written;
}

/** An id as the store addresses it: `collection/slug`, or `slug`. */
const address = (id: string): { collection: string; slug: string } => {
  const at = id.lastIndexOf('/');
  return { collection: at < 0 ? '' : id.slice(0, at), slug: id.slice(at + 1) };
};

/** A title as the slug the store files it under. */
const slugOf = (title: string): string =>
  title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'untitled';

const content = (item: Item): CellsWorkbook => {
  const workbook = item.model?.toJSON() ?? item.data;
  if (workbook === undefined) throw new Error(`The workbook '${item.id}' has no content yet.`);
  return workbook;
};

const save = (item: Item, method: 'POST' | 'PUT'): Promise<void> =>
  write(item, (to) =>
    request(to, method === 'PUT' ? `/${item.id}` : '', {
      method,
      body: JSON.stringify({ ...address(item.id), workbook: content(item) }),
    }),
  );

/**
 * Keep the shell's workbooks in a backend, or (with `undefined`) in the page
 * alone. {@link loadWorkbooks} then lists what it holds.
 */
export function configureWorkbooksBackend(next: WorkbooksBackend | undefined): void {
  backend = next;
  changed();
}

/** List what the backend holds, in place of what it held before. */
export async function loadWorkbooks(): Promise<void> {
  if (backend === undefined) return;
  try {
    const records = await request<{ id: string; workbook: CellsWorkbook }[]>(backend, '');
    const held = new Set(records.map((record) => record.id));
    for (const item of [...items.values()])
      if (item.source === 'server' && !held.has(item.id)) items.delete(item.id);
    for (const { id, workbook } of records)
      if (!items.has(id)) items.set(id, { id, title: id, data: workbook, source: 'server' });
    if (open !== null && !items.has(open)) open = null;
    error = undefined;
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  }
  changed();
}

/** A new workbook, opened; its id. Empty, or what `data` holds. */
export function createWorkbook(title?: string, data?: CellsWorkbook): string {
  if (backend !== undefined) {
    const slug = slugOf(title ?? 'untitled');
    let id = slug;
    for (let n = 2; items.has(id); n += 1) id = `${slug}-${n}`;
    const item: Item = {
      id,
      title: id,
      data: data ?? createCellsModel({}).toJSON(),
      source: 'server',
    };
    items.set(id, item);
    open = id;
    void save(item, 'POST');
    changed();
    return id;
  }
  let id: string;
  do id = `workbook-${++counter}`;
  while (items.has(id));
  items.set(id, { id, title: title ?? `Workbook ${counter}`, data, source: 'new' });
  open = id;
  changed();
  return id;
}

/** What *New workbook* makes: a workbook holding the starter, or an empty one when the host gave none. */
export function startWorkbook(): string {
  return createWorkbook(undefined, backend?.starter);
}

/** Open a workbook of the shell's list. */
export function openWorkbook(id: string): void {
  if (!items.has(id)) throw new Error(`There is no workbook '${id}'.`);
  if (open !== id) saving = undefined;
  open = id;
  changed();
}

/** Close the open workbook. */
export function closeWorkbook(): void {
  open = null;
  changed();
}

/**
 * Rename a workbook of the shell's list; its id. A backend files a workbook
 * under its name, so there its id changes with it.
 */
export function renameWorkbook(id: string, title: string): string {
  const item = items.get(id);
  if (item === undefined) throw new Error(`There is no workbook '${id}'.`);
  if (title.trim() === '') throw new Error('A workbook needs a title.');
  if (backend === undefined || item.source !== 'server') {
    item.title = title.trim();
    changed();
    return id;
  }
  if (id.startsWith(OPENED))
    throw new Error(`'${id}' is a file opened in place: rename the file itself.`);
  const { collection } = address(id);
  const next = `${collection ? `${collection}/` : ''}${slugOf(address(title).slug)}`;
  if (next === id) return id;
  if (items.has(next)) throw new Error(`There is a workbook '${next}' already.`);
  clearTimeout(item.timer);
  items.delete(id);
  item.id = next;
  item.title = next;
  items.set(next, item);
  if (open === id) open = next;
  // Written under its new name before the old one goes: a failure between the two loses nothing.
  void write(item, async (to) => {
    await request(to, '', {
      method: 'POST',
      body: JSON.stringify({ ...address(next), workbook: content(item) }),
    });
    await request(to, `/${id}`, { method: 'DELETE' });
  });
  changed();
  return next;
}

/** Delete a workbook from the shell's list, and from the backend that holds it. */
export function removeWorkbook(id: string): void {
  const item = items.get(id);
  if (item === undefined) throw new Error(`There is no workbook '${id}'.`);
  if (item.source === 'server' && id.startsWith(OPENED))
    throw new Error(`'${id}' is a file opened in place: delete the file itself.`);
  items.delete(id);
  clearTimeout(item.timer);
  if (open === id) open = null;
  if (item.source === 'server')
    void write(item, (to) => request(to, `/${id}`, { method: 'DELETE' }));
  changed();
}

/** The model of a workbook, made on the platform the first time it is asked for. */
export function workbookModel(id: string, platform: ReactorPlatform): CellsModel {
  const item = items.get(id);
  if (item === undefined) throw new Error(`There is no workbook '${id}'.`);
  if (item.model === undefined) {
    const model = createCellsModel({
      reactor: platform,
      ...(item.data ? { data: item.data } : {}),
    });
    item.model = model;
    // The listeners run as the grid changes: the state is told after, outside of a render.
    if (item.source === 'server')
      model.subscribe(() => {
        clearTimeout(item.timer);
        item.timer = setTimeout(() => void save(item, 'PUT'), SAVE_DELAY_MS);
        if (item.id === open && saving !== 'edited') {
          saving = 'edited';
          queueMicrotask(changed);
        }
      });
  }
  return item.model;
}

/**
 * The grid of the open workbook, or `undefined` when none is open. One just
 * opened and not drawn yet is refused, never answered with another grid.
 */
export function openWorkbookModel(): CellsModel | undefined {
  if (open === null) return undefined;
  const model = items.get(open)?.model;
  if (model === undefined) throw new Error(`The workbook '${open}' is still opening: try again.`);
  return model;
}

/** Whether a workbook is a file the server was given to open: neither renamed nor deleted here. */
export const isOpenedFile = (id: string): boolean => backend !== undefined && id.startsWith(OPENED);

/** Empty the catalog (tests, and a host replacing its content). */
export function resetWorkbooks(): void {
  for (const item of items.values()) clearTimeout(item.timer);
  items.clear();
  open = null;
  counter = 0;
  backend = undefined;
  saving = undefined;
  error = undefined;
  changed();
}
