<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ MIT License
-->

# Changelog

Both packages, `@datalayer/cells` on npm and `datalayer-cells` on PyPI, carry
one version (see `RELEASE.md`).

## 1.0.22

- A state directory: `cells server --state-dir <dir>`, or
  `DATALAYER_CELLS_STATE_DIR`, names where the rooms of open workbooks are
  kept (`.sync/`). They stay in the folder of workbooks when none is named,
  as before. With one, a folder of workbooks holds its `.cells` files only.
  `WorkbookStore(directory, opened, state_directory)` and
  `create_app(state_dir=...)` take it too.

## 1.0.21

- `SpreadsheetEditor`: the people of the spreadsheet's room are at the end of
  the editor's first row, just before the buttons the host adds (`actions`:
  Share), as in the deck's and the board's headers; they were at the end of
  the formatting toolbar, a row below the host's buttons. A view-only room
  says why nothing can be typed there too. `Toolbar` keeps its
  `collaboration` prop for a host that draws the toolbar alone.

## 1.0.20

- `spreadsheet_show`: a sheet drawn in a conversation, on a host of MCP Apps
  (Claude, VS Code, the Datalayer chat). The tool names the page
  `ui://datalayer-cells/view.html` and answers a sentence and a run of rows of
  one sheet (a formula as its result, with the styles of the cells); the page
  draws them as a table, each value under its number format by the grid's own
  formatter, and asks the host for another run of rows, another sheet or a
  fresh one. It is one document (`datalayer_cells/view/`, built by
  `npm run build:view`, 11 kB of script, carried by the wheel) with no grid
  engine and no framework: it holds no token, fetches nothing, computes
  nothing and writes every value as text. Charts and code cells are not drawn
  there. Needs loro-sync 2.5.1 or later.
- `spreadsheet_set_cells` and `spreadsheet_rename_sheet` are writes, not destructive: only `spreadsheet_delete_rows` and `spreadsheet_delete_columns` remove something, and a host classes a tool by its hints.

## 1.0.19

- The `spreadsheets` MCP toolset ships with this package
  (`datalayer_cells.toolset`, entry point `datalayer-cells` in
  `reactor.mcp.extensions`; it was loro-sync's): the `spreadsheet_` tools join
  a workbook's room as a peer, and an edit is one small change in the room.
  The Datalayer MCP server serves them for a spreadsheet of a space. Needs
  loro-sync 2.5.0 or later. `cells server` does not serve the toolset yet:
  its rooms do not write the `.cells` file, the page does.

## 1.0.18

### Changed

- React 18 and 19: the `react` and `react-dom` peers accept `^18` again beside `^19`, as JupyterLab 4 runs React 18.
- The Docusaurus integration carries the same version as the other packages.

## 1.0.15

### Changed

- **A code cell shows an SVG output as its thumbnail in the grid**, as it does a PNG (`firstPicture`, and `thumbnailOf` takes either). The SVG is drawn as an image, so nothing in it runs.
- **The preview text of a code cell skips the bare name of a displayed object** (`<IPython.core.display.HTML object>`): it said nothing of the output.
- The Code cells example runs its cells once the runtime is connected.

## 1.0.14

### Changed

- **"Runtime", not "Kernel", in what people read**: the status menu (*Runtime*, *Interrupt runtime*, *Restart runtime*), the editor's messages (*Connecting the runtime…*, *The runtime is not connected*), a run with nothing to run on (*No runtime*), and the Code cells example's chooser. The code keeps its names (`KernelStatus`, `NO_KERNEL`, `datalayer.cells.kernel`).
- `@datalayer/jupyter-react` `^2.0.35`: a stored plot is drawn once when the runtime connects (it was drawn several times under React StrictMode).
- **The code editor overlay is resized by its borders and corners**
  (`ResizeGrips`, `resizedBox`), besides being moved by its header. The
  kernel indicator has no border. The Code cells example starts its kernel
  with the page.
- **The browser kernel loads the packages it is asked for at boot**:
  `liteKernel({ packages: ['numpy'] })` (jupyter-react 2.0.34). The Code
  cells example runs on the browser's Pyodide by default, with numpy alone;
  its hosted Jupyter kernel is gone.
- **Collaboration is a room of `@datalayer/loro-sync`.** `<Spreadsheet>` and
  `<SpreadsheetEditor>` take one `collaboration` prop: a `Room`
  (`joinRoom({kind: 'spreadsheet', …})`), the options to join one
  (`{url, id, token, user}`), or nothing for a local spreadsheet. One
  websocket carries the document and the presence. `@datalayer/cells/collab`
  exports `bindRoom(model, collaboration)`, `joinSpreadsheetRoom`,
  `publishPresence`, `isRoom` and `bridgeDocs`; the earlier provider
  (`joinRoom` returning a provider, `RoomProvider`, `cellsWsCollabPlugin`,
  `CELLS_WS_COLLAB_PLUGIN`) is gone, with no replacement names.
- **Presence**: each peer's ranges and active cell are drawn in its colour
  with its name, on the overlay only; the toolbar ends with the
  collaborators (`CollaborationStatus`, primer-addons' `Collaborators`), and
  clicking one goes to their active cell. `useCollaboration()` gives the
  same to a host's own chrome. `RemotePeer` carries the user's id, avatar,
  `focused` and `self`.
- **A view-only room is read-only**: `model.readOnly` follows the room's
  access (`model.collaboration`), the grid says so, and a read-only grid
  tells a screen reader why a typed key did nothing. Until the first sync
  the grid is read-only too.
- **Seeding is idempotent**: two peers arriving together in an empty room
  leave one default sheet. In a room, undo and redo are the shared
  document's (`model.setHistory`).
- **`datalayer cells server` shares its workbooks**: a workbook open in
  several windows is edited in all of them. Rooms are served by loro-sync's
  `RoomServer` under `/api/cells/v1/sync` (a door of the cloud's shape, and
  the websocket), kept in `<cells dir>/.sync`. `--user` and
  `$DATALAYER_CELLS_USER` name who the pages are for each other. See
  `docs/collaboration.md` for what local sharing is.
- **Python**: `datalayer_cells.join(url, room_id, token, user=…)` joins a
  spreadsheet room over `loro_sync.client.RoomClient`
  (`datalayer_cells.transport.RoomPeer`: `select`, `peers`, `read_only`,
  `close`); the package's own websocket client (`RoomClient`) is gone.
  `loro-sync` is a dependency; the `live` extra is gone
  (`pip install datalayer-cells`).

## 1.0.13

- The release of 1.0.12 did not publish (the file helpers had no entry in the React parity map); 1.0.13 is its content.

## 1.0.12

### Changed

- **A workbook file is `<name>.cells`**: the store of `datalayer cells`
  (`~/.datalayer/cells`), the files the command opens and creates, the
  editor's *Download the workbook* and the bar's *Export* all name it so; the
  content is the same JSON. `.cells.json` is not read any more: the store
  lists only `.cells` files, and a command given a `.cells.json` file refuses
  it. `datalayer cells migrate` renames the store's files (`--dry-run` to see
  them first; it overwrites nothing and can be run again).
- **The bar's *Export* downloads the workbook's `.cells` file** (JSON, what
  the store keeps and `datalayer cells` opens) where it downloaded a YAML
  spec named `.cells.yaml`. *Export this sheet* is the YAML it was, and
  *Import* reads `.cells`, YAML and JSON.
- **The Docusaurus plugin checks `.cells` files**, and a page imports one as
  data (`import budget from '@site/cells/budget.cells'`).

### Added

- **The open workbook's bar is a plugin**: `CellsWorkbookBarPlugin`
  (`@datalayer/cells/plugin`, part of `cellsShellPlugins()`) registers
  *Export*, *Export this sheet*, the three *Import* ways and *Make a copy* as
  Reactor commands (`cells.workbook.*`, so a palette or an agent runs them)
  and contributes their entries to a new point,
  `datalayer.cells.workbookAction` (`WorkbookActions`). The bar draws what is
  contributed: another plugin adds a button, or an entry to a menu, the same
  way (`docs/plugins.md`).
- **`parseCellsFile`, `serializeCellsFile`, `isCellsFileName`,
  `CELLS_FILE_EXTENSION`** (`@datalayer/cells`, `/core` and `/editor`): a
  workbook file's text in and out, for a host that holds the file itself
  (an IDE's webview, a desktop app) around `SpreadsheetEditor`.

## 1.0.9

### Fixed

- **`cells server` keeps the code sandbox's line**: `The agent's code
  sandbox: a Jupyter kernel in <folder> (tools: execute_code)` was printed
  while the waiting animation ran, and erased with it. Only Jupyter's start
  is waited for now; the line follows once the waiting line is cleared,
  then the address. An interface refused a sandbox (`--host 0.0.0.0`) gets
  the refusal alone, without a waiting line.

## 1.0.8

### Changed

- **The command is now `cells server`** (`datalayer cells server`): `serve`
  is gone, with no alias.
- **`cells server` says when Jupyter is starting**: `Starting Jupyter in
  <folder>…` beside an animated runner until the agent's kernel answers,
  then cleared; off a terminal (a pipe, CI) the line is printed once. A
  Jupyter that does not come up within reactor's startup timeout ends the
  command with the reason.

## 1.0.7 — 18 December 2026

- **Scrollbars are the page's scrollbar plugin's alone** (`ScrollbarPlugin`, in
  `cells serve`): the grid no longer carries primer-addons' scrollbar styles
  itself, so switching the plugin off gives the browser's scrollbars back. The
  grid still hands its theme's colours to a host that styles scrollbars
  (`--dla-scrollbar-*`); a host that embeds `<Spreadsheet>` styles them itself.
- **New workbook starts from an example**: every *New workbook* button, and
  the palette's, opens a dialog asking for a name and what to start from: the
  starter (an empty sheet when the host gave none), or a copy of an example
  (a monthly budget, a sales pipeline with a chart, a project tracker), which
  stays as it is. `CellsPlugin` takes them as `examples`
  (`CELLS_EXAMPLE_WORKBOOKS`) and mounts the dialog in its `dialogSlot`
  (`root`); the create command and the agent's `cells_create_workbook` take an
  optional `example` id, an unknown one refused, and stay empty without it.

- **The agent's chat chooses how it is shown**, from its header, signed in or
  not: full-height, floating, draggable, assistant, or docked as a sidebar
  panel beside the grid, which makes room for it. Needs
  `@datalayer/agent-runtimes` 1.13.58.
- **`cells serve` gives its agent a code sandbox**: a Jupyter kernel in the
  folder it serves from, so the agent can read local files and compute
  (`execute_code`). It needs `datalayer_reactor[sandbox]` 1.5.5.
- **Your Datalayer spaces in the interface**: signed in, the page lists them as
  a tree or a list, and opens a spreadsheet of a space in the grid, saved back
  to its space. Needs `@datalayer/reactor` 1.5.5.
- **A discreet scrollbar in the interface**: primer-addons' own, on everything
  that scrolls; the plugins manager switches it off. Needs
  `@datalayer/primer-addons` 1.0.63.
- **Needs Python 3.11**: the code sandbox does.
- **The interface is a Reactor shell**, as the decks' and the documents' are:
  the workbooks and the plugins manager in the sidebar, where each plugin is
  switched on and off, and a command palette.
- **A Cells agent in the interface**: a chat that lists, creates, opens,
  renames and deletes workbooks, and reads, writes and charts the open one,
  through the page's own commands. It asks for a Datalayer sign-in (password or
  API key) and answers through Datalayer AI inference; the rest of the
  interface needs no account. `DATALAYER_AI_INFERENCE_URL` points it elsewhere.
- **The shell plugin keeps its workbooks in a backend**: `backendUrl` names the
  origin serving `/cells`, and a new workbook, a rename, a deletion and the
  open grid's edits are written there. `starter` is what *New workbook* starts
  from; the create command's workbook is empty.
- The grid paints on an opaque surface in every theme: under a translucent one
  a cell's old value was read behind its new one.
- **The editor as one component**, `SpreadsheetEditor` from
  `@datalayer/cells/editor`: the grid with its toolbar, formula bar and sheet
  tabs, a status bar (sum, average and count of the selection; zoom from 50%
  to 400%), a file menu (open an .xlsx or a workbook's .json; download as
  .xlsx, .csv or .json) and Save with Ctrl+S / Cmd+S. It takes a model, a
  workbook or a `{ load, save }` store (`memoryWorkbookStore`,
  `localStorageWorkbookStore`) and needs no backend.
- **A fuller toolbar.** Every built-in command has an icon and a name. New
  commands, also in the command palette: align left, centre and right
  (Mod+Shift+L / E / R), wrap text, more and fewer decimals, all borders and
  no borders, clear formatting; insert and delete rows and columns are on the
  toolbar. Bold, italic, underline, strikethrough, wrap and the alignment show
  as pressed when the active cell has them. Two menus set the text colour and
  the fill, a third starts a formula with a common function (`=SUM(` …);
  `<Toolbar colors={false} functions={false}>` leaves them out.
- **The formula bar has an Enter and a Cancel button**, on while a cell is
  being edited.
- **What the backend refused is done again**: a creation or a renaming that
  failed is retried with the workbook's next change, a deletion that failed
  puts the workbook back in the list, and each workbook says how it stands on
  its own. `POST /cells` with `If-None-Match: *` refuses to replace a workbook.
- The number-format buttons of the toolbar draw their digits: read as text,
  they were missing from the buttons' names.

## 1.0.6 — 9 December 2026

- **The grid is sharp inside a host that scales it** (a slide deck's transform,
  a CSS zoom). Unscaled, the canvas keeps one pixel per device pixel. Scaled,
  the browser resamples the canvas whatever its size, and a bitmap near the
  displayed size came out foggy: the grid is now drawn at twice the displayed
  resolution, as a whole ratio (up to 4), so text and lines stay on the canvas'
  pixels. The scale is read again when the window resizes or goes full screen,
  and a frame later, for a host that sets it in its own resize handler.
- **Pointers follow the scale:** a click, a drag, a resize, the fill handle and
  the context menu land on the cell under the pointer in a scaled host.
- **Sheet tabs** keep their text size and stay on one line.

## 1.0.4 — 3 December 2026

- **`datalayer cells` has `datalayer decks`' commands:** `serve [WORKBOOK]` (the
  workbooks API and the Cells interface on one origin, :8798; a workbook file is
  opened in place and saved into), `pdf` (the print view, each sheet on its own page,
  `--sheet` for one), `collage` (every sheet on one page, PNG and PDF), and `ls`,
  `show`, `delete` over a store of workbooks (`~/.datalayer/cells`). Every command
  taking a workbook takes a file or a stored id. The interface is `app/`
  (`make build-app`); pdf and collage need `datalayer_cells[pdf]`. See `docs/cli.md`.
- `charts list` is `charts ls`. The plugin is named `cells` (was `cells-cli`), with
  its emoji 🧮; commands and options list alphabetically (reactor's Typer, 1.5.1).
- **`datalayer cells new WORKBOOK`** creates an empty workbook, as a file (a name
  ending in `.json`) or in the store (`q3/budget`), with the sheets `--sheet` names
  (else `Sheet1`); an existing one is refused. `set` and the interface fill it.
- `collage` crops each sheet's capture to what it draws: a small sheet no longer
  sits in a page-wide strip of background. `pdf --sheet` works (it called
  `Workbook.sheet_names`, a property, as a function).

## 1.0.3 — 28 October 2026

1.0.2 reached PyPI but not npm (its release stopped on a missing TSDoc comment); 1.0.3 is the first of the two on both.

- **Code cells:** a run's outputs come from the executor's output model, so a displayed DataFrame lands in the grid (jupyter-react's `executor.outputs` lacked `output_type`); a refused write rejects the run with its refusal; a kernel without `datalayer_cells` (closed comm, or no answer in 5 s) runs on the values the code names.
- **Collaboration:** a row move no longer shifts the moved cells twice on the other peers; a delete keeps merges in place; a sheet added after two concurrent deletes no longer throws.
- **Python:** `LiveWorkbook` reads, adds, updates and removes charts in the live document (loro-py), as the TypeScript binding writes them; a Python peer joins the monkey party.

## 1.0.2 — 28 October 2026

- **Python reads and writes the sheet live** (`datalayer_cells.live`,
  `datalayer_cells.transport`): `cells[range]`, `cells[range] = value` or a
  DataFrame (spilling, `#SPILL!`), `on_change`, over a collaboration room or
  the `datalayer.cells` comm a page opens on the kernel it runs code on.
  `pip install datalayer-cells[live]` adds loro and websockets.
- **Code cells:** the editor overlay is jupyter-react's `Cell`, themed in the
  host's colour mode, with the kernel indicator; Run and Shift/Ctrl+Enter go
  through the grid's runner, so `cells` is defined and the result lands in
  the grid; a returned value shows on hover and under the editor; a kernel
  without `datalayer_cells` runs on the values the code names.
- **Reactor tables:** the command palette example lists the commands with
  `@datalayer/reactor-commands`' table, the plugin example the contribution
  points with `@datalayer/reactor-manager`'s (both need reactor 1.3.3).

## 1.0.1 — 28 October 2026

- **Agent tools.** `@datalayer/cells/plugin` exports `cellsAgentToolsPlugin`,
  the Cells bundle of the Reactor's agent-tools point: five commands that
  read, write, chart and select the grid on screen, installed with the shell
  plugins. `@datalayer/agent-runtimes` imports it.
- **Every grid shortcut is a Reactor command** (`cells.*`): F2, Backspace,
  Delete, Shift+F10 and the ContextMenu key, Mod+Shift+Z and every
  navigation key (arrows, Tab, Enter, Home, End, the pages, Ctrl+Space,
  Shift+Space, Mod+A) join the editing and structure commands, found by the
  grid's one keybinding lookup and rebound or unbound by the host's `keymap`;
  a command run with no argument acts on the grid that last had the focus.
  The *Command palette* example shows `@datalayer/reactor-commands` over a
  grid. `docs/keyboard.md` lists every shortcut with its command id.
- **The context menu is Primer's** `Overlay` and `ActionList` in the grid's
  own portal root, opaque on any host; hover focuses, a click runs, the
  arrows, Home, End, Escape and Tab work. `@primer/react`,
  `@primer/octicons-react` and `@datalayer/primer-addons` are peers.
- **Cell types** (`datalayer.cells.cellType`): a cell's type is its style's
  `type`, persisted, synced and undone with the style, in Python too; the
  built-in checkbox, link, progress bar and code.
- **Data sources** (`datalayer.cells.dataSource`): a sheet binds a paged,
  read-only source at a cell (`BIND_DATA_SOURCE`); its rows are read in
  pages, `#BUSY!` while a page is on its way, never saved.
- **The plugin page**: the examples' `@acme/everything` plugin reaches every
  `datalayer.cells.*` point (19 now), with the plugin guide `docs/plugins.md`
  walking through it.
- **Code cells, the first slices**: a cell holds Python (`SET_CODE`, the
  `code` cell type, `CodeCell` in the file format and in `datalayer_cells`);
  `@datalayer/cells/jupyter` runs it on a Jupyter kernel through
  `@datalayer/jupyter-react` (an optional peer): the browser's Pyodide or a
  server's; the result is the cell's value, the outputs show in a frame
  beside the cell, F4 opens the source in jupyter-react's `Cell`; the
  `ipynb` exporter; XLSX keeps the sources in `customXml/cells-code.xml`;
  `codeCells: false`; untrusted outputs show their text and images only
  until the cell runs here. The *Code cells* example page, with a Browser or
  Jupyter (prod1) kernel toggle. See `docs/code-cells.md`.
- `make start`, the same as `make examples`.
- The bench gate measures a timing over its budget again, up to three runs
  on CI, and gates its best run.

## 1.0.0 — 27 October 2026

The first release: the canvas grid, the formula engine, the file format,
XLSX and CSV, collaboration over Loro, charts, the chrome, the Docusaurus
integration and the Python package.
