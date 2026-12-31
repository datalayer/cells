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
 * `datalayer cells server`), the list is what the backend holds, and every
 * change is written to it: a new workbook, a rename, a deletion, and the open
 * grid's edits, a moment after they stop. The page answers at once and the
 * write follows; one that fails is said in the state's `error`, and is made
 * again with the workbook's next change: what the backend holds of a workbook
 * (`Item.stored`) is what it answered, never what was asked of it.
 *
 * A workbook of the reader's spaces, opened here ({@link openSpaceWorkbook}),
 * joins the list as `space/<id>`; its edits are written back to its space, a
 * moment after they stop, and never to the backend. With the rooms of the
 * spaces ({@link configureSpaceWorkbookRooms}) it is edited in its room on
 * the space's service, with whoever else has it open: the room is what the
 * workbook is, and what is written back to the space is the room's workbook
 * as this page holds it, in step with the room, never a copy apart from it.
 *
 * An example opened as itself ({@link openWorkbookExample}) is shown as
 * `example/<id>`, read-only and outside the list: it is never renamed,
 * deleted, edited or written anywhere; {@link startWorkbook} makes a copy of
 * it to edit.
 *
 * @module plugin/store
 */

import type { OpenArtifactRequest, ReactorPlatform } from '@datalayer/reactor';
import { useSyncExternalStore } from 'react';
import { type CellsWorkbook, validateWorkbook } from '../core/format.js';
import { type CellsModel, createCellsModel } from '../core/model.js';
import type { SpreadsheetRoomOptions } from '../collab/room.js';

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
  /** Which registration put it here (`host`, a plugin's contribution, `new`, `server`, `space` or `example`): removing one leaves the others. */
  source: string;
  /** The last write to the backend: the next one waits for it, so a save never overtakes a creation. */
  written?: Promise<void>;
  /** The save that waits for the edits to stop. */
  timer?: ReturnType<typeof setTimeout>;
  /** The id the backend holds it under; none until its creation was answered. */
  stored?: string;
  /** The id of a creation the backend has not answered yet. */
  creating?: string;
  /** The ids it was renamed from that the backend still holds: to delete. */
  left?: Set<string>;
  /** How it stands with the backend, and what the backend last refused of it. */
  saving?: WorkbookSaving;
  error?: string;
  /** The space a workbook opened from one came from (source `space`). */
  space?: SpaceOrigin;
  /** Its room, for the id it was asked for: what the door answered, or what it refused. */
  room?: {
    readonly at: string;
    options?: SpreadsheetRoomOptions;
    error?: string;
    /** What the view reads once the door answered: the same object at every read. */
    read?: WorkbookRoom;
  };
}

/** Where a workbook opened from a space came from, and how its edits go back. */
export interface SpaceOrigin {
  /** The space's name, for the list. */
  readonly name: string;
  /** The workbook's id in the space. */
  readonly artifact: string;
  /** Writes the workbook back to the space; none for a copy. */
  readonly write?: (workbook: CellsWorkbook) => Promise<void>;
  /** The workbook is edited in its room on the space's service; who this page is in it. */
  readonly room?: { readonly user: SpreadsheetRoomOptions['user'] };
}

/**
 * What a host gives the store for the spreadsheets of a space to be rooms: a
 * spreadsheet of that source then opens in its room, or not at all.
 */
export interface SpaceWorkbookRooms {
  /** Whose artifacts these rooms are: the `source` of an artifact handed to the opener. */
  readonly source: string;
  /** The door of a spreadsheet's room, by the spreadsheet's id in its space. */
  readonly door: (artifact: string) => Promise<RoomDoor>;
  /** Who the person signed in is in a room, read when a spreadsheet opens; none: nobody is. */
  readonly user: () => SpreadsheetRoomOptions['user'] | undefined;
}

/** Where the workbooks are kept, and what *New workbook* starts from. */
export interface WorkbooksBackend {
  /** The origin serving `/cells` (`datalayer cells server`). */
  readonly url: string;
  /** What *New workbook* starts from; an empty sheet without it. The create command's is empty unless it names an example. */
  readonly starter?: CellsWorkbook;
  /** The workbooks' rooms: every stored workbook is then edited by all the pages that show it. */
  readonly sync?: WorkbooksSync;
}

/** Where the workbooks' rooms are asked for, and who this page is in them. */
export interface WorkbooksSync {
  /**
   * The doors: `GET <door>/spreadsheet/<room id>` answers a {@link RoomDoor}. An address
   * (`https://…/sync`) or a path on the backend's origin (`/api/cells/v1/sync`).
   */
  readonly door: string;
  /** Who this page is for the others: shown on their grids and in their collaborators. */
  readonly user: SpreadsheetRoomOptions['user'];
}

/**
 * What a room's door answers, locally (`datalayer cells server`) and in the cloud alike:
 * the rooms' base address, the kind, the token to join with and what the token allows.
 */
export interface RoomDoor {
  readonly endpoint: string;
  readonly kind: string;
  readonly token: string;
  readonly access: 'update' | 'view';
}

/** A workbook's room, as its view reads it. */
export type WorkbookRoom =
  /** No rooms here, or not a stored workbook: edited in this page alone. */
  | { readonly state: 'local' }
  /** The door is being asked: the grid waits, so nothing is typed that the room would replace. */
  | { readonly state: 'joining' }
  | { readonly state: 'room'; readonly collaboration: SpreadsheetRoomOptions }
  | { readonly state: 'refused'; readonly error: string };

const LOCAL_ROOM: WorkbookRoom = { state: 'local' };
const JOINING_ROOM: WorkbookRoom = { state: 'joining' };

/** A workbook's id as its room's: one path segment (`budgets/q3` is `budgets~q3`). */
export const workbookRoomId = (id: string): string => id.replace(/\//g, '~');

/**
 * The rooms' websocket base a door answered, as an address: the door says either an
 * absolute `ws(s)://` address or a path on its own origin (`/api/spacer/v1/sync/ws`),
 * which is resolved against the door's address, `http` becoming `ws` and `https` `wss`.
 */
export function roomEndpoint(endpoint: string, door: string): string {
  const base = typeof location === 'undefined' ? undefined : location.href;
  const url = new URL(endpoint, new URL(door, base));
  if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:')
    throw new Error(`The door's endpoint is not a websocket address: ${endpoint}`);
  return url.href.replace(/\/+$/, '');
}

/**
 * A door that answered an error: what it said, and its HTTP status, for a
 * host that words each refusal itself (not shared, signed out, gone).
 */
export class RoomDoorRefusal extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'RoomDoorRefusal';
    this.status = status;
  }
}

/**
 * Ask a door for a spreadsheet's room: once when the spreadsheet opens and at a
 * reconnection that needs a new token, never per edit. The `endpoint` of the answer
 * is an address ({@link roomEndpoint}): the room is at `<endpoint>/spreadsheet/<id>`.
 * An error status rejects with a {@link RoomDoorRefusal}.
 */
export async function askRoomDoor(
  door: string,
  roomId: string,
  init?: RequestInit,
): Promise<RoomDoor> {
  const response = await fetch(
    `${door.replace(/\/+$/, '')}/spreadsheet/${encodeURIComponent(roomId)}`,
    {
      ...init,
      headers: { Accept: 'application/json', ...init?.headers },
    },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string; message?: string };
    throw new RoomDoorRefusal(
      body.detail ?? body.message ?? `${response.status} ${response.statusText}`,
      response.status,
    );
  }
  const answer = (await response.json()) as Partial<RoomDoor>;
  if (
    typeof answer.endpoint !== 'string' ||
    typeof answer.token !== 'string' ||
    answer.kind !== 'spreadsheet' ||
    (answer.access !== 'update' && answer.access !== 'view')
  )
    throw new Error('The door did not answer {endpoint, kind: "spreadsheet", token, access}.');
  return { ...(answer as RoomDoor), endpoint: roomEndpoint(answer.endpoint, door) };
}

/**
 * The `collaboration` of a spreadsheet whose room is behind a door: the door is asked
 * now, and its answer joins the room. With `renew` (the default), the door is asked
 * again at each reconnection, for a token that is still good (a token lasts an hour in
 * the cloud); without, the first token is the only one, for a door whose token names
 * one life of the room (`datalayer cells server`).
 */
export async function doorCollaboration(
  door: string,
  roomId: string,
  user: SpreadsheetRoomOptions['user'],
  options: { readonly init?: RequestInit; readonly renew?: boolean } = {},
): Promise<SpreadsheetRoomOptions> {
  return askedCollaboration(
    () => askRoomDoor(door, roomId, options.init),
    roomId,
    user,
    options.renew !== false,
  );
}

/**
 * The `collaboration` of a spreadsheet from how its door is asked: `ask` is called now,
 * or `first` is what it already answered, and, with `renew`, `ask` is called again at
 * each reconnection. Nothing else asks the door: not a render, not an edit.
 */
export async function askedCollaboration(
  ask: () => Promise<RoomDoor>,
  roomId: string,
  user: SpreadsheetRoomOptions['user'],
  renew = true,
  first?: RoomDoor,
): Promise<SpreadsheetRoomOptions> {
  const answered = first ?? (await ask());
  let unused: string | undefined = answered.token;
  const token = async () => {
    const held = unused;
    unused = undefined;
    return held ?? (await ask()).token;
  };
  return {
    url: answered.endpoint,
    id: roomId,
    token: renew ? token : answered.token,
    user,
    readOnly: answered.access === 'view',
  };
}

/** A workbook a new one can start from: *New workbook* offers it beside the starter. */
export interface WorkbookExample {
  /** What the create command names it by. */
  readonly id: string;
  readonly name: string;
  /** What it holds, in one line. */
  readonly description: string;
  readonly data: CellsWorkbook;
}

/** Whether the open workbook is written: nothing to say without a backend. */
export type WorkbookSaving = 'saved' | 'edited' | 'saving' | 'failed';

/** A workbook as the list shows it. */
export interface WorkbookListing {
  readonly id: string;
  readonly title: string;
  /**
   * For a workbook of a space: the space's name, whether its edits are saved back to it,
   * and whether it is edited in its room on the space's service.
   */
  readonly space?: { readonly name: string; readonly saves: boolean; readonly room?: true };
}

interface State {
  readonly workbooks: readonly WorkbookListing[];
  readonly open: string | null;
  /** How the open workbook stands with the backend. */
  readonly saving?: WorkbookSaving;
  /** What the backend last refused: of the open workbook, else of the list or of another one, named. */
  readonly error?: string;
  /** The backend has not said yet what it holds: no workbook is made until then. */
  readonly loading?: boolean;
  /** The *New workbook* dialog is open. */
  readonly creating?: boolean;
  /** The open workbook is this example, shown as itself: read-only. */
  readonly example?: string;
}

/** A workbook opened from a file the server was given: it is saved in place, under its file's name. */
const OPENED = 'opened/';
/** An example shown as itself, read-only. */
const EXAMPLE = 'example/';
const SAVE_DELAY_MS = 800;
/** The longest address segment the backend files a workbook under. */
const SLUG_MAX = 64;

const items = new Map<string, Item>();
let open: string | null = null;
let state: State = { workbooks: [], open: null };
const listeners = new Set<() => void>();
let counter = 0;
let backend: WorkbooksBackend | undefined;
/** What makes the spreadsheets of a space rooms. */
let spaceRooms: SpaceWorkbookRooms | undefined;
/** What went wrong when the list was last asked for. */
let listError: string | undefined;
let loading = false;
/** What *New workbook* offers beside the starter. */
let examples: readonly WorkbookExample[] = [];
let creating = false;
/** The workbooks deleted here that the backend still holds. */
const deleting = new Set<Item>();
/** For each listing under way, the ids the backend let go of since it was asked. */
const listings = new Set<Set<string>>();

const errorNow = (): string | undefined => {
  const shown = open === null ? undefined : items.get(open)?.error;
  if (shown !== undefined) return shown;
  if (listError !== undefined) return listError;
  for (const item of [...items.values(), ...deleting])
    if (item.error !== undefined) return `${item.title}: ${item.error}`;
  return undefined;
};

function changed(): void {
  const error = errorNow();
  const shown = open === null ? undefined : items.get(open);
  const example = shown?.source === 'example' ? shown.id.slice(EXAMPLE.length) : undefined;
  state = {
    // An example shown as itself is not one of the workbooks.
    workbooks: [...items.values()]
      .filter((item) => item.source !== 'example')
      .map(({ id, title, space }) =>
        space
          ? {
              id,
              title,
              space: {
                name: space.name,
                saves: space.write !== undefined,
                ...(space.room ? { room: true as const } : {}),
              },
            }
          : { id, title },
      ),
    open,
    // A workbook of a space is written too: to its space. An example never is.
    ...((backend || shown?.space?.write) && example === undefined
      ? { saving: shown?.saving || 'saved' }
      : {}),
    ...(error ? { error } : {}),
    ...(loading ? { loading } : {}),
    ...(creating ? { creating } : {}),
    ...(example !== undefined ? { example } : {}),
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
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...init?.headers },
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
  item.written = (item.written ?? Promise.resolve())
    .then(() => {
      item.saving = 'saving';
      changed();
      return run(to);
    })
    .then(
      () => {
        // Edited again while it was written: a save waits for those edits.
        item.saving = item.timer === undefined ? 'saved' : 'edited';
        item.error = undefined;
      },
      (failure: unknown) => {
        item.saving = 'failed';
        item.error = failure instanceof Error ? failure.message : String(failure);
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
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '') || 'untitled';

/**
 * Whether an id is a workbook's, here or in the backend: one being created,
 * renamed or deleted keeps its id until the backend answered, so that no
 * other workbook is written there and then erased.
 */
const taken = (id: string, by?: Item): boolean =>
  (items.has(id) && items.get(id) !== by) ||
  [...items.values(), ...deleting].some(
    (item) =>
      item.left?.has(id) === true || (item !== by && (item.stored === id || item.creating === id)),
  );

const content = (item: Item): CellsWorkbook => {
  const workbook = item.model?.toJSON() ?? item.data;
  if (workbook === undefined) throw new Error(`The workbook '${item.id}' has no content yet.`);
  return workbook;
};

/** Delete what the backend holds under an id; what it no longer holds is deleted. */
async function drop(to: WorkbooksBackend, id: string): Promise<void> {
  await request(to, `/${id}`, { method: 'DELETE' });
  for (const gone of listings) gone.add(id);
}

/**
 * Write a workbook where the backend holds it: created when it holds none yet,
 * saved in place, or, renamed, written under its new id before the old one
 * goes, so that a failure between the two loses nothing. What failed before is
 * done again: a creation is retried as a creation.
 */
const save = (item: Item): Promise<void> => {
  clearTimeout(item.timer);
  item.timer = undefined;
  return write(item, async (to) => {
    const id = item.id;
    const body = JSON.stringify({ ...address(id), workbook: content(item) });
    if (item.stored === id) await request(to, `/${id}`, { method: 'PUT', body });
    else {
      item.creating = id;
      try {
        // Refused when the backend holds another workbook there.
        await request(to, '', { method: 'POST', body, headers: { 'If-None-Match': '*' } });
      } finally {
        item.creating = undefined;
      }
      if (item.stored !== undefined) (item.left ??= new Set()).add(item.stored);
      item.stored = id;
    }
    for (const old of [...(item.left ?? [])]) {
      await drop(to, old);
      item.left?.delete(old);
    }
  });
};

/**
 * Keep the shell's workbooks in a backend, or (with `undefined`) in the page
 * alone. {@link loadWorkbooks} then lists what it holds.
 */
export function configureWorkbooksBackend(next: WorkbooksBackend | undefined): void {
  backend = next;
  changed();
}

/**
 * Make the spreadsheets of a space rooms (with `undefined`: copies, saved back when they
 * can be). A spreadsheet of `source` opened from then on is edited in its room.
 */
export function configureSpaceWorkbookRooms(next: SpaceWorkbookRooms | undefined): void {
  spaceRooms = next;
}

/**
 * List what the backend holds, in place of what it held before. What was made,
 * renamed or deleted here since it was asked is newer than its answer, and stays.
 */
export async function loadWorkbooks(): Promise<void> {
  if (backend === undefined) return;
  const known = new Map([...items].filter(([id, item]) => item.stored === id));
  const gone = new Set<string>();
  listings.add(gone);
  loading = true;
  changed();
  try {
    const records = await request<{ id: string; workbook: CellsWorkbook }[]>(backend, '');
    const held = new Set(records.map((record) => record.id));
    for (const [id, item] of known) if (!held.has(id) && items.get(id) === item) items.delete(id);
    for (const { id, workbook } of records)
      if (!gone.has(id) && !taken(id))
        items.set(id, { id, title: id, data: workbook, source: 'server', stored: id });
    if (open !== null && !items.has(open)) open = null;
    listError = undefined;
  } catch (failure) {
    listError = failure instanceof Error ? failure.message : String(failure);
  }
  listings.delete(gone);
  loading = listings.size > 0;
  changed();
}

/** A new workbook, opened; its id. Empty, or what `data` holds. */
export function createWorkbook(title?: string, data?: CellsWorkbook): string {
  if (backend !== undefined) {
    if (loading) throw new Error('The workbooks are still being listed: try again in a moment.');
    const slug = slugOf(title ?? 'untitled');
    let id = slug;
    for (let n = 2; taken(id); n += 1) {
      const suffix = `-${n}`;
      id = `${slug.slice(0, SLUG_MAX - suffix.length)}${suffix}`;
    }
    const item: Item = {
      id,
      title: id,
      data: data ?? createCellsModel({}).toJSON(),
      source: 'server',
    };
    items.set(id, item);
    open = id;
    void save(item);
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

/** Offer these examples to *New workbook*, in place of those offered before. Two with one id are refused. */
export function configureWorkbookExamples(next: readonly WorkbookExample[]): void {
  const ids = new Set<string>();
  for (const { id } of next) {
    if (ids.has(id)) throw new Error(`Two examples have the id '${id}'.`);
    ids.add(id);
  }
  examples = next;
  // An example no longer offered is no longer shown; one still offered shows its new content when opened again.
  for (const [id, item] of [...items])
    if (item.source === 'example') {
      items.delete(id);
      if (open === id) open = null;
    }
  changed();
}

/** The examples *New workbook* offers, in order. */
export function getWorkbookExamples(): readonly WorkbookExample[] {
  return examples;
}

/** Whether *New workbook* starts from the host's starter, rather than an empty sheet. */
export function hasWorkbookStarter(): boolean {
  return backend?.starter !== undefined;
}

const exampleOf = (id: string): WorkbookExample => {
  const found = examples.find((e) => e.id === id);
  if (found !== undefined) return found;
  throw new Error(
    examples.length === 0
      ? `There is no example '${id}': this page offers none.`
      : `There is no example '${id}'; there are ${examples.map((e) => `'${e.id}'`).join(', ')}.`,
  );
};

/**
 * Show an example as itself, read-only: nothing in it is edited, renamed,
 * deleted or written, and the agent's writing tools are refused on it. Its id
 * (`example/<example id>`). {@link startWorkbook} with its id makes a copy to edit.
 */
export function openWorkbookExample(example: string): string {
  const chosen = exampleOf(example);
  const id = `${EXAMPLE}${chosen.id}`;
  if (!items.has(id))
    items.set(id, { id, title: chosen.name, data: structuredCopy(chosen.data), source: 'example' });
  open = id;
  changed();
  return id;
}

/** The example a workbook id shows as itself, or `undefined` for a workbook of the list. */
export function exampleOfWorkbook(id: string): WorkbookExample | undefined {
  if (items.get(id)?.source !== 'example') return undefined;
  return examples.find((e) => `${EXAMPLE}${e.id}` === id);
}

/** Refuse to rename or delete an example shown as itself. */
const notAnExample = (item: Item, change: 'rename' | 'delete'): void => {
  if (item.source === 'example')
    throw new Error(
      change === 'rename'
        ? `'${item.title}' is an example, read-only: make a copy to rename it.`
        : `'${item.title}' is an example, not a workbook of the list: there is nothing to delete.`,
    );
};

/** Open the *New workbook* dialog, where a name and what to start from are chosen. */
export function beginNewWorkbook(): void {
  creating = true;
  changed();
}

/** Close the *New workbook* dialog without making a workbook. */
export function cancelNewWorkbook(): void {
  creating = false;
  changed();
}

/** What {@link startWorkbook} is asked for: a name, and an example to start from. */
export interface StartWorkbookOptions {
  /** Its name; the example's name, or the default one, without it. */
  readonly title?: string;
  /** The id of an example of {@link getWorkbookExamples}; refused when none has it. */
  readonly example?: string;
}

/**
 * What *New workbook* makes, opened; its id. A copy of the example named (the
 * example stays as it is), else the host's starter, or an empty sheet when the
 * host gave none. Closes the *New workbook* dialog.
 */
export function startWorkbook({ title, example }: StartWorkbookOptions = {}): string {
  let id: string;
  if (example === undefined) id = createWorkbook(title, backend?.starter);
  else {
    const chosen = exampleOf(example);
    id = createWorkbook(title ?? chosen.name, structuredCopy(chosen.data));
  }
  creating = false;
  changed();
  return id;
}

/** A workbook's own copy: what is made of it is never the example's. */
const structuredCopy = (data: CellsWorkbook): CellsWorkbook =>
  JSON.parse(JSON.stringify(data)) as CellsWorkbook;

/** Open a workbook of the shell's list. */
export function openWorkbook(id: string): void {
  if (!items.has(id)) throw new Error(`There is no workbook '${id}'.`);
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
  notAnExample(item, 'rename');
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
  if (taken(next, item)) throw new Error(`There is a workbook '${next}' already.`);
  items.delete(id);
  item.id = next;
  item.title = next;
  items.set(next, item);
  if (open === id) open = next;
  void save(item);
  changed();
  return next;
}

/** Delete a workbook from the shell's list, and from the backend that holds it. */
export function removeWorkbook(id: string): void {
  const item = items.get(id);
  if (item === undefined) throw new Error(`There is no workbook '${id}'.`);
  notAnExample(item, 'delete');
  if (item.source === 'server' && id.startsWith(OPENED))
    throw new Error(`'${id}' is a file opened in place: delete the file itself.`);
  items.delete(id);
  clearTimeout(item.timer);
  item.timer = undefined;
  if (open === id) open = null;
  if (item.source === 'server') {
    deleting.add(item);
    void write(item, async (to) => {
      for (const held of [
        ...(item.left ?? []),
        ...(item.stored === undefined ? [] : [item.stored]),
      ]) {
        await drop(to, held);
        item.left?.delete(held);
        if (item.stored === held) item.stored = undefined;
      }
    }).then(() => {
      if (!deleting.delete(item)) return;
      // Still in the backend: still in the list, with what it answered.
      if (item.error !== undefined && !items.has(item.id)) items.set(item.id, item);
      changed();
    });
  }
  changed();
}

/** The collection a workbook of a space is filed under: `space/<artifact id>`. */
export const SPACE_COLLECTION = 'space';

/** Write a workbook back to its space, after the writes before it; what failed is said in the state. */
const saveToSpace = (
  item: Item,
  writeBack: (workbook: CellsWorkbook) => Promise<void>,
): Promise<void> => {
  clearTimeout(item.timer);
  item.timer = undefined;
  item.written = (item.written ?? Promise.resolve())
    .then(() => {
      item.saving = 'saving';
      changed();
      return writeBack(content(item));
    })
    .then(
      () => {
        item.saving = item.timer === undefined ? 'saved' : 'edited';
        item.error = undefined;
      },
      (failure: unknown) => {
        item.saving = 'failed';
        item.error = `Not saved to ${item.space?.name ?? 'the space'}: ${
          failure instanceof Error ? failure.message : String(failure)
        }`;
      },
    )
    .then(changed);
  return item.written;
};

/**
 * Open a workbook of the reader's spaces, as the reactor's `ArtifactOpeners`
 * hands it: read and validate it, list it as `space/<id>`, open it. Opened
 * again, it starts again from what the space holds. Its edits are written
 * back through the request's `write`; a request without one opens a copy.
 *
 * With the rooms of its source ({@link configureSpaceWorkbookRooms}) it is
 * edited in its room: the door is asked here, once, beside the read, and a
 * door that refuses (not shared, signed out, gone) rejects with what it said:
 * nothing is opened as a copy instead. The workbook read is what an empty
 * room is seeded with; a room that holds a workbook replaces it. Somebody
 * who may only view joins read-only, and writes nothing back.
 *
 * Rejects with a sentence when the content is not a Cells workbook.
 */
export async function openSpaceWorkbook(request: OpenArtifactRequest): Promise<string> {
  const read = async (): Promise<CellsWorkbook> => {
    try {
      return validateWorkbook(await request.content.read());
    } catch (failure) {
      throw new Error(
        `This spreadsheet is not a workbook Cells reads: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    }
  };
  const rooms = spaceRooms?.source === request.source ? spaceRooms : undefined;
  const id = `${SPACE_COLLECTION}/${slugOf(request.id)}`;
  let data: CellsWorkbook;
  let room: Item['room'];
  let user: SpreadsheetRoomOptions['user'] | undefined;
  if (rooms === undefined) data = await read();
  else {
    user = rooms.user();
    if (user === undefined)
      throw new Error('Sign in to Datalayer to open this spreadsheet: it is edited in its room.');
    const ask = () => rooms.door(request.id);
    // The door beside the read: the room is known as soon as the workbook is.
    const [door, workbook] = await Promise.all([ask(), read()]);
    data = workbook;
    // The token is renewed by the door at each reconnection: it lasts an hour.
    room = { at: id, options: await askedCollaboration(ask, request.id, user, true, door) };
  }
  const previous = items.get(id);
  if (previous !== undefined) clearTimeout(previous.timer);
  const write = request.content.write;
  items.set(id, {
    id,
    title: request.name?.trim() || 'Untitled spreadsheet',
    data,
    source: 'space',
    space: {
      name: request.location?.name ?? request.location?.handle ?? 'Your space',
      artifact: request.id,
      ...(write ? { write: (workbook: CellsWorkbook) => write(workbook) } : {}),
      ...(user !== undefined ? { room: { user } } : {}),
    },
    ...(room !== undefined ? { room } : {}),
  });
  open = id;
  changed();
  return id;
}

async function openRoom(item: Item, to: WorkbooksBackend, sync: WorkbooksSync): Promise<void> {
  const room = item.room!;
  try {
    // A creation or a rename first: the door knows the workbooks the backend holds.
    await item.written;
    if (item.stored !== room.at)
      throw new Error(item.error ?? `The workbook '${room.at}' is not stored yet.`);
    const id = workbookRoomId(room.at);
    // One token for the page's life: the local token names a life of the room, and a
    // page that held the earlier one must not carry its document into the next.
    room.options = await doorCollaboration(new URL(sync.door, to.url).href, id, sync.user, {
      renew: false,
    });
  } catch (failure) {
    room.error = failure instanceof Error ? failure.message : String(failure);
  }
  if (item.room === room) changed();
}

/**
 * The room of a workbook, asked for the first time it is read: a workbook the
 * backend holds, when the backend has rooms, is edited in its room; any other
 * in the page alone. The door is asked once for each id a workbook is opened under.
 * A workbook of a space in its room has what its door answered when it opened.
 */
export function workbookRoom(id: string): WorkbookRoom {
  const item = items.get(id);
  const to = backend;
  if (item?.space?.room !== undefined && item.room?.options !== undefined)
    return (item.room.read ??= { state: 'room', collaboration: item.room.options });
  if (item === undefined || to?.sync === undefined || item.source !== 'server') return LOCAL_ROOM;
  if (item.room?.at !== id) {
    item.room = { at: id };
    void openRoom(item, to, to.sync);
  }
  const { options, error } = item.room;
  if (error !== undefined) return { state: 'refused', error };
  if (options === undefined) return JOINING_ROOM;
  return (item.room.read ??= { state: 'room', collaboration: options });
}

/**
 * Who this page is in the room of a workbook: the backend's reader for a workbook it
 * keeps, the person signed in for a workbook of a space; none for a workbook in no room.
 */
export function workbookRoomUser(id: string): SpreadsheetRoomOptions['user'] | undefined {
  const item = items.get(id);
  if (item?.space?.room !== undefined) return item.space.room.user;
  return item?.source === 'server' ? backend?.sync?.user : undefined;
}

/**
 * What one more connection joins the room of a workbook with, as `user` (the second
 * side of a split view: the same person under an id of its own). The door is asked
 * once, now, for this connection: the backend's for a workbook it keeps, the space's
 * for a workbook of a space. Rejects with what the door refused, and for a workbook
 * that is in no room.
 */
export async function joinWorkbookRoomAgain(
  id: string,
  user: SpreadsheetRoomOptions['user'],
): Promise<SpreadsheetRoomOptions> {
  const item = items.get(id);
  if (item?.space?.room !== undefined) {
    const rooms = spaceRooms;
    const artifact = item.space.artifact;
    if (rooms === undefined) throw new Error(`The room of '${id}' is no longer offered here.`);
    return askedCollaboration(() => rooms.door(artifact), artifact, user);
  }
  const to = backend;
  if (item === undefined || to?.sync === undefined || item.source !== 'server')
    throw new Error(`The workbook '${id}' is in no room.`);
  // As the first connection: one token for the life of this connection.
  return doorCollaboration(new URL(to.sync.door, to.url).href, workbookRoomId(id), user, {
    renew: false,
  });
}

/** The model of a workbook, made on the platform the first time it is asked for. */
export function workbookModel(id: string, platform: ReactorPlatform): CellsModel {
  const item = items.get(id);
  if (item === undefined) throw new Error(`There is no workbook '${id}'.`);
  if (item.model === undefined) {
    const model = createCellsModel({
      reactor: platform,
      ...(item.data ? { data: item.data } : {}),
      // An example shown as itself: every edit is refused, the agent's included.
      ...(item.source === 'example' ? { readOnly: true } : {}),
    });
    item.model = model;
    // The listeners run as the grid changes: the state is told after, outside of a render.
    const spaceWrite = item.space?.write;
    const spaceRoom = item.space?.room !== undefined;
    let joined = false;
    if (item.source === 'server' || spaceWrite !== undefined) {
      // In a room of a space, the workbook written back is the room's, as this page holds it
      // in step with the room: a page that lost its connection holds a copy the others may be
      // ahead of, and writes nothing until it is in step again.
      const inStep = (): boolean =>
        !spaceRoom ||
        (model.collaboration?.status === 'connected' && model.collaboration.synced === true);
      let waiting = false;
      const later = (): void => {
        clearTimeout(item.timer);
        item.timer = setTimeout(() => {
          if (!inStep()) {
            item.timer = undefined;
            waiting = true;
            return;
          }
          void (spaceWrite ? saveToSpace(item, spaceWrite) : save(item));
        }, SAVE_DELAY_MS);
      };
      if (spaceRoom)
        model.subscribeCollaboration(() => {
          if (!waiting || items.get(item.id) !== item || model.readOnly || !inStep()) return;
          waiting = false;
          later();
        });
      model.subscribe((tx) => {
        if (items.get(item.id) !== item) return;
        // In a room: what the others changed is theirs to save. The room's content, taken at
        // the join, is saved once, so the file follows the room; a view-only page saves nothing.
        if (tx.label === 'access' || model.readOnly) return;
        if (tx.origin === 'remote') {
          // In a room of a space the file is written when somebody edits, here or there:
          // joining the room is no edit.
          if (joined || spaceRoom) return;
          joined = true;
        }
        later();
        if (item.saving !== 'edited') {
          item.saving = 'edited';
          queueMicrotask(changed);
        }
      });
    }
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
  spaceRooms = undefined;
  listError = undefined;
  loading = false;
  examples = [];
  creating = false;
  deleting.clear();
  listings.clear();
  changed();
}
