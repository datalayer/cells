/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * C6-04 (the unit part): presence. A selection travels in id form (so a
 * peer's insert above it leaves it on the same cells), the room's presence
 * carries it with who the peer is, and the other peer's model holds it as
 * `remotePresence`, with the cell being edited and the selected chart. It
 * is throttled, and it is the overlay's alone: no cell of the grid changes.
 */

import { type RelayServer, startRelayServer } from '@datalayer/loro-sync/server';
import { LoroDoc } from 'loro-crdt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCellsModel } from '../../core/index.js';
import { LoroBinding } from '../binding.js';
import { bindRoom } from '../room.js';

const ADA = { id: 'u-ada', name: 'Ada', color: '#0969da' };
const BOB = { id: 'u-bob', name: 'Bob', color: '#bf3989' };

let rooms: RelayServer;
beforeAll(async () => {
  rooms = await startRelayServer({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => {
  await rooms.close();
});

const LIMITS = { rows: 100, cols: 20 };
const select = (
  m: ReturnType<typeof createCellsModel>,
  top: number,
  left: number,
  bottom: number,
  right: number,
) =>
  m.select({
    sheet: m.sheets[0].id,
    zones: [{ top, left, bottom, right }],
    anchor: { row: top, col: left },
    active: { row: top, col: left },
  });

describe('presence', () => {
  it('a selection in id form survives a row inserted above it by the other peer', () => {
    const a = createCellsModel({ limits: LIMITS });
    const b = createCellsModel({ limits: LIMITS });
    const docA = new LoroDoc();
    const docB = new LoroDoc();
    docA.setPeerId(1);
    docB.setPeerId(2);
    const ba = new LoroBinding(a, docA, { peer: '1' });
    docB.import(docA.export({ mode: 'snapshot' }));
    const bb = new LoroBinding(b, docB, { peer: '2' });
    select(a, 1, 1, 2, 2); // B2:C3
    const ids = ba.selectionToIds(a.selection);
    expect(ids.sheet).toBe('s1');
    expect(bb.selectionFromIds(ids)).toMatchObject({
      zones: [{ top: 1, left: 1, bottom: 2, right: 2 }],
      active: { row: 1, col: 1 },
    });
    b.dispatch({ type: 'INSERT_AXIS', sheet: 's1', axis: 'rows', at: 0, n: 1 });
    docA.import(docB.export({ mode: 'update', from: docA.oplogVersion() }));
    // On both peers the same cells, now one row down.
    expect(bb.selectionFromIds(ids)).toMatchObject({
      zones: [{ top: 2, left: 1, bottom: 3, right: 2 }],
      active: { row: 2, col: 1 },
    });
    expect(ba.selectionFromIds(ids)).toMatchObject({
      zones: [{ top: 2, left: 1, bottom: 3, right: 2 }],
    });
    b.dispatch({ type: 'DELETE_AXIS', sheet: 's1', axis: 'rows', at: 2, n: 1 });
    expect(bb.selectionFromIds(ids)).toBeUndefined(); // its active cell is gone
    ba.dispose();
    bb.dispose();
  });

  it('two peers in a room see each other’s selection, who they are, the cell being edited and the selected chart', async () => {
    const id = `p${Date.now()}`;
    const a = createCellsModel({ limits: LIMITS });
    a.dispatch({
      type: 'SET_CELLS',
      sheet: 's1',
      at: { row: 0, col: 0 },
      cells: [
        ['x', 1],
        ['y', 2],
        ['z', 3],
      ],
    });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    await ja.whenBound();
    const b = createCellsModel({ limits: LIMITS });
    const jb = bindRoom(b, { url: rooms.url, id, user: BOB });
    await jb.whenBound();
    const poll = <T>(read: () => T, want: T) =>
      expect.poll(read, { timeout: 10_000, interval: 25 }).toEqual(want);
    select(a, 1, 1, 2, 1); // B2:B3
    await poll(
      () => b.remotePresence.map((p) => [p.user, p.zones, p.active, p.self]),
      [[ADA, [{ top: 1, left: 1, bottom: 2, right: 1 }], { row: 1, col: 1 }, false]],
    );
    await poll(() => a.remotePresence.map((p) => p.user.name), ['Bob']);
    // On the wire: the generic presence value, the selection in id form.
    const published = [...jb.room.presence.states().values()].find((s) => s.user.id === ADA.id);
    expect(published).toMatchObject({
      user: ADA,
      kind: 'spreadsheet',
      selection: { sheet: 's1', zones: [['b1', 'b1', 'b2', 'b1']], active: ['b1', 'b1'] },
    });
    expect(typeof published?.at).toBe('number');
    // loro-sync's own list of the others, for a collaborators' list: one entry per user.
    expect(jb.room.presence.peers().map((c) => [c.id, c.name, c.color])).toEqual([
      [ADA.id, ADA.name, ADA.color],
    ]);
    // Focus: a peer whose grid lost the focus is dimmed for the others.
    ja.setFocused(false);
    await poll(() => b.remotePresence[0]?.focused, false);
    ja.setFocused(true);
    await poll(() => b.remotePresence[0]?.focused, true);
    // Editing, and a selected chart.
    a.startEdit({ row: 2, col: 1 });
    await poll(() => b.remotePresence[0]?.editing, { row: 2, col: 1 });
    a.cancelEdit();
    await poll(() => b.remotePresence[0]?.editing, undefined);
    a.dispatch({
      type: 'INSERT_CHART',
      sheet: 's1',
      chart: {
        id: 'c1',
        type: 'column',
        anchor: {
          kind: 'cells',
          from: { row: 0, col: 3, dx: 0, dy: 0 },
          to: { row: 8, col: 8, dx: 0, dy: 0 },
        },
        data: {
          series: [{ values: 'Sheet1!$B$1:$B$3' }],
          by: 'columns',
          headers: { row: false, column: false },
          blanks: 'gap',
        },
        legend: 'none',
      },
    });
    a.selectChart('c1');
    await poll(() => b.remotePresence[0]?.chart, 'c1');
    // Leaving clears the other side's view of the peer.
    ja.dispose();
    await poll(() => b.remotePresence.length, 0);
    jb.dispose();
  }, 30_000);

  it('a selection dragged across the grid is a few presence frames, and repaints no cell of the others', async () => {
    const id = `t${Date.now()}`;
    const a = createCellsModel({ limits: LIMITS });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    await ja.whenBound();
    const b = createCellsModel({ limits: LIMITS });
    const jb = bindRoom(b, { url: rooms.url, id, user: BOB });
    await jb.whenBound();
    await expect.poll(() => a.remotePresence.length, { timeout: 10_000 }).toBe(1);
    let changes = 0;
    let moves = 0;
    const stopChanges = b.subscribe(() => (changes += 1));
    const stopMoves = b.subscribePresence(() => (moves += 1));
    const framesBefore = ja.room.stats.framesSent;
    const started = Date.now();
    for (let i = 0; i < 300; i += 1) select(a, i % 90, i % 15, (i % 90) + 2, (i % 15) + 2);
    const last = { top: 299 % 90, left: 299 % 15, bottom: (299 % 90) + 2, right: (299 % 15) + 2 };
    await expect
      .poll(() => b.remotePresence[0]?.zones[0], { timeout: 10_000, interval: 20 })
      .toEqual(last);
    const elapsed = Date.now() - started;
    // 300 moves in one burst: the first goes out, then at most one per throttle interval.
    expect(ja.room.stats.framesSent - framesBefore).toBeLessThanOrEqual(
      3 + Math.ceil(elapsed / 50),
    );
    expect(moves).toBeGreaterThan(0);
    expect(moves).toBeLessThan(50);
    // Presence is the overlay's: the grid of the other peer heard no change.
    expect(changes).toBe(0);
    stopChanges();
    stopMoves();
    ja.dispose();
    jb.dispose();
  }, 30_000);

  it('another tab of the same user is drawn on the grid and marked as the user’s own', async () => {
    const id = `s${Date.now()}`;
    const a = createCellsModel({ limits: LIMITS });
    const ja = bindRoom(a, { url: rooms.url, id, user: ADA });
    await ja.whenBound();
    const tab = createCellsModel({ limits: LIMITS });
    const jt = bindRoom(tab, { url: rooms.url, id, user: ADA });
    await jt.whenBound();
    select(a, 4, 4, 4, 4);
    await expect
      .poll(() => tab.remotePresence.map((p) => [p.user.id, p.self, p.active]), { timeout: 10_000 })
      .toEqual([[ADA.id, true, { row: 4, col: 4 }]]);
    // Not one of the others: loro-sync's collaborators leave the local user out.
    expect(jt.room.presence.peers()).toEqual([]);
    ja.dispose();
    jt.dispose();
  }, 30_000);
});
