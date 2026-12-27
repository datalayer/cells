/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A model in a room of `@datalayer/loro-sync` (§3.9): the package's root is
 * imported with `lexical` mocked to throw, so nothing of Lexical is reached;
 * models join spreadsheet rooms on its Node relay (started in-process) and
 * see each other's cells. The first peer seeds the room, two peers arriving
 * together seed it once, a view-only peer writes nothing, a large paste is
 * one update, and everything travels on one websocket per room.
 */

import { joinRoom } from '@datalayer/loro-sync';
import { type RelayServer, startRelayServer } from '@datalayer/loro-sync/server';
import { LoroDoc } from 'loro-crdt';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCellsModel } from '../../core/index.js';
import { LoroBinding } from '../binding.js';
import { bindRoom, bridgeDocs, isRoom, joinSpreadsheetRoom } from '../room.js';

vi.mock('lexical', () => {
  throw new Error('lexical was imported: the rooms are not Lexical-free');
});

let rooms: RelayServer;
beforeAll(async () => {
  rooms = await startRelayServer({
    port: 0,
    host: '127.0.0.1',
    // The token says what a peer may do: `reader` only views.
    authorize: ({ token }) => (token === 'reader' ? { readOnly: true } : {}),
  });
});
afterAll(async () => {
  await rooms.close();
});

const LIMITS = { rows: 200, cols: 30 };
const ADA = { id: 'u-ada', name: 'Ada', color: '#0969da' };
const BOB = { id: 'u-bob', name: 'Bob', color: '#bf3989' };
let n = 0;
const roomId = () => `r${Date.now()}-${(n += 1)}`;
const poll = <T>(read: () => T, want: T) =>
  expect.poll(read, { timeout: 10_000, interval: 20 }).toEqual(want);
const sheets = (doc: LoroDoc) => doc.getMovableList('sheets').toJSON() as string[];

describe('a model in a room', () => {
  it('two models in one room see each other’s cells; the first seeds, the late one takes the room', async () => {
    const id = roomId();
    const a = createCellsModel({ limits: LIMITS });
    a.dispatch({
      type: 'SET_CELLS',
      sheet: 's1',
      at: { row: 0, col: 0 },
      cells: [['shared', 42]],
    });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    // Until the room is synced nothing is typed: what it holds would replace it.
    expect(a.readOnly).toBe(true);
    expect(a.collaboration).toMatchObject({ synced: false, readOnly: true });
    await ja.whenBound();
    expect(a.readOnly).toBe(false);
    expect(a.collaboration).toMatchObject({ status: 'connected', synced: true, readOnly: false });
    // The room says what it is, once seeded.
    await poll(() => ja.room.doc.getMap('meta').toJSON(), { kind: 'spreadsheet', schema: 1 });

    const b = createCellsModel({ limits: LIMITS });
    b.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 5, col: 5 }, cells: [['mine']] });
    const jb = bindRoom(b, { url: rooms.url, id, user: BOB });
    await jb.whenBound();
    // The late peer took the room's workbook, not its own.
    expect(b.value('s1', 0, 0)).toBe('shared');
    expect(b.value('s1', 0, 1)).toBe(42);
    expect(b.value('s1', 5, 5)).toBeNull();
    b.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 1, col: 0 }, cells: [['from b']] });
    await poll(() => a.value('s1', 1, 0), 'from b');
    // One websocket each, for the document and the presence.
    expect(ja.room.stats.connections).toBe(1);
    expect(jb.room.stats.connections).toBe(1);
    ja.dispose();
    jb.dispose();
    expect(a.collaboration).toBeNull();
    expect(ja.room.status).toBe('closed');
  }, 20_000);

  it('two peers arriving together in an empty room seed it once', async () => {
    const id = roomId();
    const a = createCellsModel({ limits: LIMITS });
    const b = createCellsModel({ limits: LIMITS });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    const jb = bindRoom(b, { url: rooms.url, id, user: BOB });
    await Promise.all([ja.whenBound(), jb.whenBound()]);
    a.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: [['a']] });
    b.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 1 }, cells: [['b']] });
    await poll(() => [a.value('s1', 0, 1), b.value('s1', 0, 0)], ['b', 'a']);
    // One default sheet, in the models and in the documents: both seeds merged, the list repaired.
    await poll(() => [sheets(ja.room.doc), sheets(jb.room.doc)], [['s1'], ['s1']]);
    expect(a.sheets.map((s) => s.id)).toEqual(['s1']);
    expect(b.sheets.map((s) => s.id)).toEqual(['s1']);
    expect(rooms.relay.getRoom('spreadsheet', id)?.doc.getMap('meta').toJSON()).toEqual({
      kind: 'spreadsheet',
      schema: 1,
    });
    // A sheet deleted after the repair is gone for both: no second entry keeps it.
    a.dispatch({ type: 'ADD_SHEET', name: 'Two' });
    await poll(() => b.sheets.length, 2);
    b.dispatch({ type: 'DELETE_SHEET', sheet: 's1' });
    await poll(() => a.sheets.map((s) => s.name), ['Two']);
    ja.dispose();
    jb.dispose();
  }, 20_000);

  it('a view-only peer reads the room, is refused every edit, and seeds nothing', async () => {
    const id = roomId();
    const reader = createCellsModel({ limits: LIMITS });
    reader.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: [['x']] });
    const jr = bindRoom(reader, { url: rooms.url, id, token: 'reader', user: BOB });
    await jr.whenBound();
    expect(jr.room.readOnly).toBe(true);
    expect(reader.collaboration).toMatchObject({ synced: true, readOnly: true });
    expect(reader.readOnly).toBe(true);
    // Nothing of the reader's reached the room: it shows the empty room.
    expect(sheets(jr.room.doc)).toEqual([]);
    expect(reader.value(reader.sheets[0].id, 0, 0)).toBeNull();
    const refused = reader.dispatch({
      type: 'SET_CELLS',
      sheet: reader.sheets[0].id,
      at: { row: 0, col: 0 },
      cells: [['no']],
    });
    expect(refused).toMatchObject({ ok: false });
    expect(() => reader.startEdit()).toThrow(/read-only/);

    // A writer seeds the room: the reader sees it, and still cannot type.
    const writer = createCellsModel({ limits: LIMITS });
    writer.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: [['w']] });
    const jw = bindRoom(writer, { url: rooms.url, id, token: 'writer', user: ADA });
    await jw.whenBound();
    await poll(() => reader.value(reader.sheets[0].id, 0, 0), 'w');
    expect(reader.readOnly).toBe(true);
    expect(writer.readOnly).toBe(false);
    jr.dispose();
    jw.dispose();
    // Out of the room, the model is its own again.
    expect(reader.readOnly).toBe(false);
  }, 20_000);

  it('a large paste is one commit and one update on the socket', async () => {
    const id = roomId();
    const a = createCellsModel({ limits: LIMITS });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    await ja.whenBound();
    const b = createCellsModel({ limits: LIMITS });
    const jb = bindRoom(b, { url: rooms.url, id, user: BOB });
    await jb.whenBound();
    await poll(() => ja.room.doc.getMap('meta').toJSON(), { kind: 'spreadsheet', schema: 1 });
    await new Promise((r) => setTimeout(r, 50));
    const sent = ja.room.stats.updatesSent;
    let commits = 0;
    const stop = ja.room.doc.subscribeLocalUpdates(() => commits++);
    const others = jb.room.stats.updatesSent;
    const block = Array.from({ length: 150 }, (_, r) =>
      Array.from({ length: 20 }, (_, c) => r * 20 + c),
    );
    a.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: block });
    await poll(() => b.value('s1', 149, 19), 2999);
    expect(ja.room.stats.updatesSent - sent).toBe(1);
    // One Loro commit for the 3000 cells, and nothing written back by the peer that received it.
    expect(commits).toBe(1);
    expect(jb.room.stats.updatesSent - others).toBe(0);
    stop();
    ja.dispose();
    jb.dispose();
  }, 20_000);

  it('undo is the peer’s own, through the model, whatever the others did meanwhile', async () => {
    const id = roomId();
    const a = createCellsModel({ limits: LIMITS });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    await ja.whenBound();
    const b = createCellsModel({ limits: LIMITS });
    const jb = bindRoom(b, { url: rooms.url, id, user: BOB });
    await jb.whenBound();
    a.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 0, col: 0 }, cells: [['a1']] });
    await poll(() => b.value('s1', 0, 0), 'a1');
    b.dispatch({ type: 'SET_CELLS', sheet: 's1', at: { row: 1, col: 0 }, cells: [['b1']] });
    await poll(() => a.value('s1', 1, 0), 'b1');
    // Bob's change replaced Ada's workbook; her undo still takes back her own cell, and only hers.
    expect(a.canUndo).toBe(true);
    expect(a.undo()).toBe(true);
    await poll(() => [b.value('s1', 0, 0), b.value('s1', 1, 0)], [null, 'b1']);
    expect(a.value('s1', 1, 0)).toBe('b1');
    expect(a.redo()).toBe(true);
    await poll(() => b.value('s1', 0, 0), 'a1');
    ja.dispose();
    jb.dispose();
    expect(a.canUndo).toBe(false);
  }, 20_000);

  it('a room the host joined is bound, then left open when the binding goes', async () => {
    const id = roomId();
    const room = joinSpreadsheetRoom({ url: rooms.url, id, user: ADA });
    expect(isRoom(room)).toBe(true);
    expect(isRoom({ url: rooms.url, id, user: ADA })).toBe(false);
    const a = createCellsModel({ limits: LIMITS });
    const bound = bindRoom(a, room);
    await bound.whenBound();
    expect(() => bindRoom(a, room)).toThrow(/in a room already/);
    bound.dispose();
    expect(room.status).toBe('connected');
    room.close();
    // A room of another kind is refused.
    const deck = joinRoom({ url: rooms.url, kind: 'deck', id, user: ADA, connect: false });
    expect(() => bindRoom(a, deck as never)).toThrow(/this one is a deck/);
    deck.close();
  }, 20_000);

  it('a server that cannot be reached leaves the model read-only, saying it waits', async () => {
    const a = createCellsModel({ limits: LIMITS });
    const bound = bindRoom(a, {
      url: 'ws://127.0.0.1:1',
      id: 'nowhere',
      user: ADA,
      reconnectMinMs: 20,
      reconnectMaxMs: 40,
    });
    await new Promise((r) => setTimeout(r, 150));
    expect(a.collaboration).toMatchObject({ synced: false, readOnly: true });
    expect(a.readOnly).toBe(true);
    expect(bound.binding).toBeNull();
    bound.dispose();
    expect(a.readOnly).toBe(false);
  });

  it('two documents bridged in one page are each other’s peer', () => {
    const a = createCellsModel({ limits: { rows: 100, cols: 10 } });
    const b = createCellsModel({ limits: { rows: 100, cols: 10 } });
    const docA = new LoroDoc();
    const docB = new LoroDoc();
    const stop = bridgeDocs(docA, docB);
    const ba = new LoroBinding(a, docA, { peer: 'a' });
    const bb = new LoroBinding(b, docB, { peer: 'b' });
    a.dispatch({
      type: 'SET_CELLS',
      sheet: a.sheets[0].id,
      at: { row: 0, col: 0 },
      cells: [['hello']],
    });
    expect(b.value(b.sheets[0].id, 0, 0)).toBe('hello');
    b.dispatch({ type: 'SET_CELLS', sheet: b.sheets[0].id, at: { row: 0, col: 1 }, cells: [[7]] });
    expect(a.value(a.sheets[0].id, 0, 1)).toBe(7);
    stop();
    a.dispatch({
      type: 'SET_CELLS',
      sheet: a.sheets[0].id,
      at: { row: 2, col: 0 },
      cells: [['alone']],
    });
    expect(b.value(b.sheets[0].id, 2, 0)).toBeNull();
    ba.dispose();
    bb.dispose();
  });
});
