/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import {
  CellsProvider,
  createCellsModel,
  Spreadsheet,
  toA1,
  useCellsModel,
  useCommand,
  useSelection,
} from '@datalayer/cells';
import { CollaborationStatus } from '@datalayer/cells/chrome';
import { bridgeDocs, LoroBinding, type SpreadsheetRoomOptions } from '@datalayer/cells/collab';
import { LoroDoc } from 'loro-crdt';
import { useEffect, useMemo, useState } from 'react';
import { Frame } from '../shared';
import { Button } from '@primer/react';

function Writer({ label }: { label: string }) {
  const set = useCommand('SET_CELLS');
  const selection = useSelection();
  const [text, setText] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        set({ sheet: selection.sheet, at: selection.active, cells: [[text]] });
        setText('');
      }}
    >
      <input
        aria-label={`Write into ${toA1(selection.active)}${label}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </form>
  );
}

const ROOM = 'cells-example';
const LEFT = { id: 'example-left', name: 'Left', color: '#0969da' };
const RIGHT = { id: 'example-right', name: 'Right', color: '#bf3989' };

/** The rooms server named in the page's URL (`#/collaboration?ws=ws://127.0.0.1:1236`), if any. */
function serverFromUrl(): string {
  const query = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(query).get('ws') ?? '';
}

/**
 * Two peers, each with its own model and Loro document (C6): bridged in this
 * page with no server, or both joined to one spreadsheet room of
 * `@datalayer/loro-sync` (`node scripts/collab-server.mjs`, then connect to
 * ws://127.0.0.1:1236; or open the page in two windows). Each peer writes into
 * its own grid; the other sees it, and where the other is.
 *
 * In a room, each `<Spreadsheet>` is given its `collaboration` (the room's
 * address and who the peer is) and does the rest: one websocket, the first
 * peer seeding the room, the presence on the overlay.
 */
export default function Collaboration() {
  const left = useCellsModel(() => createCellsModel({ limits: { rows: 1000, cols: 26 } }));
  const right = useCellsModel(() => createCellsModel({ limits: { rows: 1000, cols: 26 } }));
  const [url, setUrl] = useState(serverFromUrl);
  /** The server both panes are joined to; none while they are bridged in the page. */
  const [server, setServer] = useState<string | null>(null);

  // With no server: two documents, each other's peer in this page.
  useEffect(() => {
    if (server !== null) return;
    const a = new LoroDoc();
    const b = new LoroDoc();
    const stop = bridgeDocs(a, b);
    const bindings = [
      new LoroBinding(left, a, { peer: 'left' }),
      new LoroBinding(right, b, { peer: 'right' }),
    ];
    return () => {
      for (const binding of bindings) binding.dispose();
      stop();
    };
  }, [server, left, right]);

  const rooms = useMemo((): [SpreadsheetRoomOptions, SpreadsheetRoomOptions] | null => {
    if (server === null) return null;
    return [
      { url: server, id: ROOM, user: LEFT },
      { url: server, id: ROOM, user: RIGHT },
    ];
  }, [server]);

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setServer(url.trim() === '' ? null : url.trim());
        }}
        style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}
      >
        <label>
          Rooms server{' '}
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="ws://127.0.0.1:1236 (empty: bridged in this page)"
            size={40}
          />
        </label>
        <Button size="small" type="submit">
          Connect
        </Button>
        <span role="status">
          {server === null ? 'bridged in this page' : `both panes in ${server}/spreadsheet/${ROOM}`}
        </span>
      </form>
      <p>
        Two peers, each with its own model and Loro document. With no server they are bridged in
        this page; start <code>node scripts/collab-server.mjs</code> and connect to join one
        spreadsheet room of loro-sync, or open this page in two windows.
      </p>
      <div className="panes">
        <CellsProvider model={left}>
          <Writer label="" />
          <CollaborationStatus />
          <Frame height={260}>
            <Spreadsheet
              key={server ?? 'bridged'}
              model={left}
              aria-label="Left pane"
              {...(rooms !== null ? { collaboration: rooms[0] } : {})}
            />
          </Frame>
        </CellsProvider>
        <CellsProvider model={right}>
          <Writer label=" (right)" />
          <CollaborationStatus />
          <Frame height={260}>
            <Spreadsheet
              key={server ?? 'bridged'}
              model={right}
              aria-label="Right pane"
              {...(rooms !== null ? { collaboration: rooms[1] } : {})}
            />
          </Frame>
        </CellsProvider>
      </div>
    </>
  );
}
