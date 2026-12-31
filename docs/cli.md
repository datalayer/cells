<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ MIT License
-->

# The command: `datalayer cells`

`pip install datalayer-cells` adds a `cells` group to the Datalayer CLI
(`datalayer cells …`), and the same group on its own as `cells`.
Its commands follow `datalayer decks`': serve a workbook with its interface,
print it, collage it, and keep workbooks in a store.

| Command | What it does |
| --- | --- |
| `server [WORKBOOK]` | The workbooks API and the Cells interface on one origin (`http://127.0.0.1:8798`); with a workbook, opens it in the browser. |
| `pdf WORKBOOK` | The workbook's print view saved as `<name>.pdf`: each sheet drawn whole on its own page (`--sheet` for one). |
| `collage WORKBOOK` | Every sheet on one page, in a grid: `<name>-collage.png` and a one-page `<name>-collage.pdf`. |
| `ls` | The workbooks of the store, one per line (`--json` for all of them). |
| `new WORKBOOK` | Create a workbook with a starter table (six months, a profit by formula, totals) and its column chart on the first sheet: a file (a name ending in `.cells`) or an id in the store; `--sheet` names its sheets (else `Sheet1`). An existing one is refused. |
| `show WORKBOOK` | The sheets of a workbook and the range each one uses (`--json` for the workbook). |
| `delete ID` | Delete a workbook from the store (asks, unless `--yes`). |
| `get WORKBOOK REF` | The values (or `--formulas`) of a range, tab-separated. |
| `set WORKBOOK REF VALUE…` | Write a row of values from a cell, as typing them would, and save. |
| `export WORKBOOK` | A sheet as CSV, or the workbook as canonical JSON (`--format`). |
| `charts ls/add/remove WORKBOOK` | The charts of a sheet: list, add from a range, remove. |
| `migrate` | Rename the store's `.cells.json` files to `.cells` (`--dry-run` says what would be renamed). The content is not touched; run again, it renames nothing. |
| `about` | What Cells is, its first commands and its version. |

```bash
datalayer cells server                         # the store's workbooks, and a new one
datalayer cells server budget.cells            # open one workbook: the interface saves into the file
datalayer cells pdf budget.cells               # budget.pdf
datalayer cells pdf budget.cells --sheet Summary --mode dark -o summary.pdf
datalayer cells collage budget.cells           # budget-collage.png and budget-collage.pdf
datalayer cells new budget.cells --sheet Summary --sheet Data
datalayer cells new q3/budget                 # in the store
datalayer cells ls
datalayer cells show q3/budget                # a stored workbook, by id
datalayer cells delete q3/budget
```

## Files and the store

Every command that takes a workbook takes a `.cells` file or the id of a
workbook in the store; an existing `.cells` file wins. A workbook file is
named `.cells` and nothing else: a `.cells.json` file, as workbooks were
named before, is refused and never read. `datalayer cells migrate` renames
those of the store (`--cells-dir` for another directory, `--dry-run` first to
see them); a file kept elsewhere is renamed by hand. The store is a directory of
`.cells` files: `--cells-dir`, else `$DATALAYER_CELLS_DIR`, else
`~/.datalayer/cells`. A workbook of a collection is `collection/slug.cells` and
its id `collection/slug`; a standalone one `slug.cells` and `slug`.
A store's files are workbooks as any other: `get`, `set`, `export` and
`charts` open them by id.

A workbook file opened by `server` stays where it is, under the id
`opened/<name>`: the interface's saves write that file (validated first), and
`delete` refuses it, since the file is yours rather than the store's.

## The interface, the print view

`cells server` also gives its agent a code sandbox: a Jupyter kernel on your
machine, started before the server listens and stopped with it, whose working
directory is the folder you ran the command in. While it starts, the terminal
shows `Starting Jupyter in <folder>…` beside an animated runner, cleared once
Jupyter answers (off a terminal, the line is printed once); a Jupyter that
does not answer in time ends the command with the reason. The agent's spec declares it
(`sandboxVariant: 'jupyter-server'`) and the server says where it is in
`GET /config`; the agent then has the `execute_code` tool, so it reads the
files of that folder (notes, CSV, a draft) and computes there what it puts in
a workbook. The kernel runs code as you, so the sandbox is served on a loopback
interface only (`--host 127.0.0.1`, the default; another interface is refused)
and answers this server's own page only. It needs `jupyter_server`,
`ipykernel` and `code_sandboxes`, which the package brings
(`datalayer_reactor[sandbox]`); when they are missing, `server` stops and says
what to install.

`cells server` also serves its agent an **MCP server**, at `/mcp` of the same
address: a [reactor MCP server](https://github.com/datalayer/reactor/tree/main/apps/mcp-server)
whose tools work on the files of the folder you ran the command in, the same
folder as the code sandbox. The agent has three of them: `list_files` (a
folder's files and folders), `read_file` (a UTF-8 text file, up to 1 MB) and
`write_file` (creates a file, with its folders, or replaces it whole). A new
file is written at once; replacing a file that already exists asks you first,
in the chat (*Replace notes.md, a file that already exists*), and nothing is
written until you approve — decline, and the agent is told so. There is
no delete. Every path is read from that folder, and one that leads out of it —
`..`, an absolute path elsewhere, a symbolic link pointing away — is refused
with the reason. Workbooks are not files of the folder: the agent makes and
changes them with its `cells_` tools, and uses the file tools for your
other files. The terminal prints where the MCP server is and its tools
(`The agent's MCP server: http://127.0.0.1:<port>/mcp (tools: …)`), and the
page reads it from `GET /config` (`mcp_server`). The tools write as you, so,
as the sandbox, the MCP server answers this machine's own page only: a
request from another site, or to a name that is not a loopback one, is
refused.

The chat's footer has a **model menu**: the models Datalayer AI inference
routes (Claude on Bedrock, Qwen on Alibaba), opening on the agent's own. The
model picked answers the next message, on your account's credits.

A workbook open in several windows is edited in all of them at once: each
shows the others' cells as they are typed and where the others are. The
server serves each workbook's room itself (`/api/cells/v1/sync`), keeps it
in `<cells dir>/.sync`, and the interface goes on saving the `.cells` file.
`--state-dir <dir>` (or `$DATALAYER_CELLS_STATE_DIR`) keeps the rooms there
instead: the folder of workbooks then holds its `.cells` files and nothing
else, which suits a folder under version control.
There are no accounts: whoever reaches the server's port can open and edit
every workbook, under the one name the server was started with (`--user`,
`$DATALAYER_CELLS_USER`, else your user name). See
[collaboration](collaboration.md#datalayer-cells-server) for what is shared
and what is kept.

`server`, `pdf` and `collage` need the interface built: `make build-app` in
the checkout writes it to `app/dist`. Without it `server` serves the API alone
(`/cells`, `/cells/<id>`, `/config`), and `pdf` and `collage` say so.

- `/` lists the store's workbooks and makes a new one.
- `/cells/<id>` is one workbook in the grid, with its toolbar, formula bar
  and sheet tabs, saved through the API a moment after each change.
- `/cells/<id>/print?sheet=&theme=&mode=` draws every sheet (or the one asked)
  whole and read-only, one page each, with the formulas computed by the
  grid's engine: what `pdf` prints and `collage` captures. A sheet is drawn up
  to 14,000 pixels each way; beyond, the page says which rows and columns it
  shows.

`pdf` and `collage` need the pdf extra and a Chromium for Playwright:

```bash
pip install 'datalayer_cells[pdf]' && playwright install chromium
```

`--theme` picks a primer-addons theme variant (`datalayer`, `agent`, …) and
`--mode` the colour mode (light by default). `pdf --max-pages N` fails when
the PDF has more pages than `N`; `collage --columns`, `--gap` and `--scale`
shape the grid. `collage` crops each sheet to what it draws, its title and cells, so a
small sheet is not lost in the width of the window it was drawn in.

## The API

| Route | |
| --- | --- |
| `GET /cells` | Every workbook: `id`, `collection`, `slug`, `workbook`. |
| `GET /cells/<id>` | One workbook (a browser navigating gets the interface). |
| `POST /cells` | `{collection, slug, workbook}`: create or replace; a workbook the format refuses is answered 422. |
| `PUT /cells/<id>` | `{slug, workbook}`: replace the workbook at its address. |
| `DELETE /cells/<id>` | Delete a stored workbook. |
| `GET /config` | What the host was started with: the ids of the files it opened. |
