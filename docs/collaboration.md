<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ MIT License
-->

# Collaboration

Several people edit one spreadsheet at once: each sees the others' cells
arrive, where the others are, and who they are. The document and the
presence travel in a room of [`@datalayer/loro-sync`](https://github.com/datalayer/loro-sync)
(`kind: 'spreadsheet'`), on one websocket.

```tsx
import { Spreadsheet } from '@datalayer/cells';

<Spreadsheet
  model={model}
  collaboration={{
    url: 'wss://example.org/api/sync',   // the room is at <url>/spreadsheet/<id>?token=
    id: 'workbook-1',
    token: () => fetchToken(),            // a string, or a function called at each connection
    user: { id: 'u-1', name: 'Ada', color: '#8250df', avatarUrl: '…' },
  }}
/>
```

`collaboration` is the one prop:

| Value | What happens |
| --- | --- |
| nothing | The spreadsheet is local. |
| room options (`{url, id, token?, user, readOnly?, …}`) | The component joins the room for as long as it is mounted and `url` and `id` stay the same, and leaves it after. `token` and `user` are read when it joins. The other options are `joinRoom`'s. |
| a `Room` (`joinRoom({kind: 'spreadsheet', …})`) | A room the host joined and owns: the component binds to it and leaves it open when it unmounts. |

`SpreadsheetEditor` (`@datalayer/cells/editor`) takes the same prop. The
entry needs `loro-crdt` and `@datalayer/loro-sync`, loaded the first time a
spreadsheet is given a room; a local spreadsheet loads neither.

### The door

A room's address and token come from the spreadsheet's *door*, in
Datalayer's cloud (`GET /api/spacer/v1/sync/spreadsheet/{id}`) and in
`datalayer cells server` (below) alike. It answers
`{endpoint, kind, token, access}`:

- `endpoint` is the rooms' websocket base, up to and excluding
  `/{kind}/{id}`: an absolute `ws(s)://` address, or a path on the door's
  own origin (`/api/spacer/v1/sync/ws`), resolved against the door's
  address with `http` read as `ws` and `https` as `wss`. The room is
  `<endpoint>/spreadsheet/<encoded id>?token=<token>`.
- `access` is `update` or `view`.

```tsx
import { doorCollaboration } from '@datalayer/cells/plugin';

const collaboration = await doorCollaboration('/api/spacer/v1/sync', id, user, {
  init: { headers: { Authorization: `Bearer ${jwt}` } },
});
<SpreadsheetEditor model={model} collaboration={collaboration} />;
```

`doorCollaboration` asks the door once when the spreadsheet opens, and again
at each reconnection, so a token that expired meanwhile is replaced (a token
lasts an hour). The door is never asked for an edit. `askRoomDoor` is the
call alone, `roomEndpoint` the resolution alone.

## What the room holds

The spreadsheet's own schema, unchanged: sheets, cells, rows and columns by
stable ids (`src/collab/binding.ts`, `src/collab/axis.ts`), and the room's
root `meta` map, `{kind: 'spreadsheet', schema: 1}`, which the room writes.

**Seeding.** The server fills no spreadsheet room. Once a peer is synced
(`SYNC_DONE`) and finds the room without a sheet, it writes its model's
workbook there; a peer that finds sheets takes them in place of its own.
Until the first sync the grid is read-only, so nothing is typed that the
room would replace. The seed is idempotent: it writes under the model's own
sheet ids, in root containers of fixed names, cells under the ids of their
positions. Two peers that arrive in the same instant with the same workbook
write the same thing, and each drops the second entry the sheets' list then
has (readers count a sheet listed twice once, so the repair is seen by
nobody).

**View only.** A room that only lets a peer view (`access: 'view'`, said by
the server's first frame) makes its model read-only: every command is
refused, nothing is seeded, the grid says "View only" and tells a screen
reader so at each key. The same holds if the access changes while the
spreadsheet is open.

**Undo.** In a room, undo and redo are the shared document's: a peer takes
back its own changes only, whatever the others did meanwhile.

## Presence

Each peer publishes the generic presence value of loro-sync:

```ts
{
  user: { id, name, color, avatarUrl? },
  kind: 'spreadsheet',
  selection: {
    sheet: 's1',
    zones: [['b1', 'b1', 'b2', 'b1']],   // each zone's corners: [rowId, colId, rowId, colId]
    active: ['b1', 'b1'],                 // [rowId, colId]
    editing: ['b2', 'b1'],                // the cell being edited, if any
    chart: 'c1',                          // the selected chart, if any
  },
  focused: true,                          // the grid has the focus
  at: 1767000000000,
}
```

Cells are named by the ids of their row and column, so a row another peer
inserts above a selection leaves it on the same cells.

- **On the grid.** Each remote peer's ranges are outlined and tinted in its
  colour, its active cell tagged with its name ("Ada", "Ada (editing)"). It
  is drawn on the overlay canvas: a peer moving repaints no cell.
- **In the toolbar.** `Toolbar` ends with `CollaborationStatus`
  (`@datalayer/cells/chrome`): the collaborators as avatars (primer-addons'
  `Collaborators`), dimmed when their grid does not have the focus, each
  with where they are (`Sheet1!B2:C4`). Clicking one selects their active
  cell and scrolls to it. A host with its own chrome reads the same from
  `useCollaboration()`: `{state, collaborators, goTo}`.
- **One entry per person.** Two tabs of one user are one collaborator; your
  own other tabs are drawn on your grid and left out of your list.

The local selection is computed and published at most once per 50 ms, the
last move always going out.

## Speed

| | |
| --- | --- |
| Sockets | One per open spreadsheet, for the document and the presence. |
| An edit | One Loro commit per transaction, sent as the bytes of that commit: a paste of 3 000 cells is one update. |
| A remote edit | Read from the document in memory. Nothing is asked of a server. |
| Presence | Throttled twice (computed, then published), drawn by the overlay only. |
| The door | Asked once when a spreadsheet opens; a reconnection reuses its answer (or calls the token function). |

A remote change still replaces the model's workbook whole (the binding
projects the document into it); on a very large sheet that, not the wire, is
the cost of a remote keystroke.

## Without the component

```ts
import { bindRoom } from '@datalayer/cells/collab';

const bound = bindRoom(model, { url, id, token, user });   // or a Room
await bound.whenBound();          // the model holds what the room holds
bound.room.presence.peers();      // the others, one entry per user
bound.setFocused(false);
bound.dispose();
```

`model.collaboration` is the room's state (`{status, synced, readOnly,
error?}`, `null` in no room), `model.remotePresence` the other peers at this
peer's positions.

## `datalayer cells server`

A workbook open in several windows of the local application is edited in all
of them at once.

| | |
| --- | --- |
| `GET /api/cells/v1/sync/spreadsheet/{room}` | The door: `{endpoint: "/api/cells/v1/sync/ws", kind, token, access}`. `room` is the workbook's id with `/` written `~`. |
| `/api/cells/v1/sync/ws/spreadsheet/{room}?token=` | The room, served by loro-sync's `RoomServer`. |
| `GET /config` → `sync` | `{door, kind, user: {id, name, color}}`: what the interface joins with. |

What local sharing is, and is not:

- **No accounts.** Whoever can reach the server's port can open and edit
  every workbook. By default that is this machine only (`--host 127.0.0.1`);
  on another interface it is everyone who reaches it. The token only says
  which life of the room a page joined; it is not a secret.
- **One name.** Every page is the user the server was started as: your
  operating system's user, `--user "Ada"` or `$DATALAYER_CELLS_USER`, with a
  colour of its own. Two windows therefore show each other's selection on
  the grid and no avatar, as they are one person. `?as=Grace` in a window's
  address claims another name for it; nothing checks a name.
- **Split view.** Signed in to Datalayer (the agent's sign-in), the header
  offers **Split view** while a workbook of the server, or a spreadsheet of
  one of your Datalayer spaces (below), is open: the workbook
  beside itself, the second side with a model and a connection of its own
  to the room, as somebody else of the same name and colour. Each side
  lists two people, both you, and draws the other side's selection on its
  grid; an edit on one side reaches the other through the server. The
  second side saves nothing: what is typed there is in the room, and is
  written to the file with the first side's next own edit.
- **The file stays the truth.** The interface saves the `.cells` file as it
  did (the page whose edit it is saves it), so `datalayer cells get`, `cat`
  and every other tool read what was saved. The first page to open a
  workbook seeds its room from the file.
- **Kept between two runs.** A room is kept in
  `<cells dir>/.sync/spreadsheet/<room>.loro` (under the state directory
  when `--state-dir` or `$DATALAYER_CELLS_STATE_DIR` names one), so an edit that reached the
  room and not the file is not lost. A file changed by anything but the
  interface's save (the CLI, an editor, an agent) while its room is not in
  memory wins: the room starts again from the file, and a page still open
  on the earlier room is refused when it comes back and must be reloaded.
  A file changed while pages have it open is overwritten by their next
  save, as before.
- **A file that cannot be written** is a view-only room.

### A spreadsheet of a Datalayer space

Signed in to Datalayer, the sidebar lists your spaces, and a spreadsheet of
one opens in `cells server` **in its room on Datalayer**: the room the
Datalayer editor joins, behind the door above
(`GET /api/spacer/v1/sync/spreadsheet/{uid}`, asked as you). Whoever else
has it open, there or here, edits the same workbook, with selections and
collaborators, and **Split view** shows it beside itself on a second
connection to that room.

- **Opening** asks the door once, beside the read of the spreadsheet, then
  joins the room. The workbook read seeds an empty room; a room that holds a
  workbook replaces it. The grid is drawn once the room is joined.
- **The room is the workbook.** Datalayer keeps the room as it is typed.
  What is written back to the space (the copy readers, the Library and
  agents see) is the room's workbook as this page holds it, a moment after
  your own edit, and only while the page is in step with the room: a page
  that lost its connection writes nothing until it is back, so a copy that
  fell behind never overwrites what the others typed. Joining a room, and
  what the others type, write nothing from here.
- **View only.** If the spreadsheet is shared with you to view, the grid is
  read-only on both sides of a split view and says so; nothing is written
  back.
- **Refused.** If the spreadsheet is not shared with you, if your session
  has ended, or if the room cannot be reached, the page says why and opens
  nothing: the spreadsheet is never edited as an unsynced copy instead.

A host builds the same with `cellsShellPlugins({ spaces })`:
`datalayerWorkbookRooms({ spacerUrl, token, user })` is the rooms of the
Datalayer spaces. Without `spaces`, a spreadsheet of a space is a copy, each
change saved back to the space.

## Python

```python
import datalayer_cells

endpoint = datalayer_cells.room_endpoint(door["endpoint"], door_url)   # a path becomes ws(s)://…
cells = datalayer_cells.join(endpoint, room_id, door["token"], user={"id": "agent-1", "name": "Agent", "color": "#8250df"})
cells["C2"] = 42                      # a collaboration patch, as another person's
cells.room.select("C2")               # shown on the pages' grids
cells.room.peers()                    # the others' presence
cells.room.close()
```

`join` runs loro-sync's `RoomClient` on a thread (`datalayer_cells.transport.RoomPeer`).
It does not seed: a room nobody opened in a page yet raises `RoomNotSeeded`.
In a view-only room, writing raises `PermissionError`.
