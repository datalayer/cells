[![Datalayer](https://images.datalayer.io/legacy/datalayer-25.svg)](https://datalayer.ai)

[![Become a Sponsor](https://img.shields.io/static/v1?label=Become%20a%20Sponsor&message=%E2%9D%A4&logo=GitHub&style=flat&color=1ABC9C)](https://github.com/sponsors/datalayer)

# ☰ 🧮 Datalayer Cells

![The Datalayer Cells editor: values typed in a row, a SUM formula completed and filled down, the header row and the figures formatted from the toolbar, and a column chart inserted from the selection](https://images.datalayer.io/products/cells/cells-editor.gif)

_`SpreadsheetEditor`: values, a formula filled down, formatting from the toolbar, and a chart of the selection._

A spreadsheet drawn on canvas and exposed as a React component, over a
headless model that also runs in Node and in workers. Cells is built on
[Reactor](https://github.com/datalayer/reactor): every extension point (formula
functions, cell types, commands, importers and exporters, data sources, the
collaboration provider) is a Reactor contribution point, and the built-in
features are Reactor plugins contributing through the same points.

> Work in progress.

Formulas: 117 functions, each checked against what LibreOffice computes; the
list is in [docs/functions.md](docs/functions.md).

Charts: column, bar, line, area, pie, scatter and combo charts anchored on a
sheet, fed by ranges that follow recalculation, carried through XLSX, and drawn
with [Apache ECharts](https://echarts.apache.org) from `@datalayer/cells/charts`,
a lazy plugin the grid loads only when a chart is drawn. See them live on the
[charts example](https://cells.datalayer.tech/#/charts): twelve months of
figures with a column, a line, a doughnut and a combo chart beside them, in
light and dark.

## Packages

| Import                    | What                                                    |
| ------------------------- | ------------------------------------------------------- |
| `@datalayer/cells`        | the React component and hooks; re-exports `./core`      |
| `@datalayer/cells/core`   | the headless model: no React, no DOM                    |
| `@datalayer/cells/csv`    | CSV and TSV in and out                                  |
| `@datalayer/cells/xlsx`   | XLSX in and out, loaded lazily                          |
| `@datalayer/cells/collab` | real-time collaboration: rooms of `@datalayer/loro-sync` |
| `@datalayer/cells/chrome` | toolbar, formula bar and sheet tabs                     |
| `@datalayer/cells/charts` | charts drawn with Apache ECharts (an optional peer)     |
| `@datalayer/cells/editor` | the whole editor as one component: grid, chrome, file menu, status bar, Save |
| `@datalayer/cells/plugin` | views for a Reactor shell                               |

```bash
npm install @datalayer/cells @primer/react @primer/octicons-react @datalayer/primer-addons
```

`@primer/react`, `@primer/octicons-react` and `@datalayer/primer-addons` are
required peers: the grid's context menu, the chrome and the named themes are
Primer. `loro-crdt` and `@datalayer/loro-sync` (`./collab`, and a
`<Spreadsheet>` given a `collaboration`), `echarts` and `echarts-for-react`
(`./charts`) are optional peers, installed by the hosts that use those entries.

## The editor, as one component

`SpreadsheetEditor` puts the grid, the toolbar, the formula bar, the sheet
tabs, a status bar (sum, average and count of the selection; zoom) and a file
menu (open an .xlsx or a workbook's .cells file; download as .xlsx, .csv or .cells)
in one component. It needs no backend:

```tsx
import { SpreadsheetEditor, localStorageWorkbookStore } from '@datalayer/cells/editor';

// A workbook kept in this browser.
<SpreadsheetEditor store={localStorageWorkbookStore('my-workbook', initialWorkbook)} />

// Or your own persistence: Save (and Ctrl+S / Cmd+S) hands you the workbook.
<SpreadsheetEditor defaultValue={workbook} onSave={(workbook) => api.put(workbook)} />

// Or in a room, edited by several people at once: who is there shows in the toolbar.
<SpreadsheetEditor model={model} collaboration={{ url, id, token, user }} />
```

| Prop | What it does |
| --- | --- |
| `model` / `defaultValue` / `store` | the workbook: a model of yours, a workbook the editor builds its model from, or a `{ load, save }` store |
| `onChange(model)` | after every change |
| `onSave(workbook)` | Save and Ctrl+S; without it (and without a store) there is no Save |
| `hideSave`, `onStateChange({ dirty, saving })`, `ref` (`save()`, `model()`, `markSaved()`) | for a host that draws its own Save |
| `readOnly` | show, change nothing (no toolbar) |
| `files`, `fileName` | the file menu, and the name of what it downloads |
| `status`, `actions` | a line and more buttons in the editor's bar |
| `onNotice` | told what to say (saved, refused); absent, the editor says it itself |

The editor fills its parent, which must have a height (or pass `height`).

It assumes nothing about its host: no router, no sign-in, no server. A host
that holds a workbook as a file (an IDE's webview, a desktop app) reads and
writes its text with the helpers of the same entry:

```tsx
import { SpreadsheetEditor, parseCellsFile, serializeCellsFile } from '@datalayer/cells/editor';

<SpreadsheetEditor
  defaultValue={parseCellsFile(text)}                       // the .cells file's text in
  onChange={(model) => host.changed(serializeCellsFile(model.toJSON()))}   // every change out
  onSave={(workbook) => host.write(serializeCellsFile(workbook))}
  files={false}
/>;
```

A workbook file is `<name>.cells`: the workbook's JSON ([format](docs/format.md)).
`parseCellsFile` refuses a text that is not one, with the reason. When the
file changes under the editor, `ref.current.model().replaceData(parseCellsFile(text))`
shows it, and `ref.current.markSaved()` says the screen is what the file holds.

Cells is built on [Reactor](https://github.com/datalayer/reactor): every
extension point is a `datalayer.cells.*` contribution point, and the built-in
features are plugins contributing through the same points. [docs/plugins.md](docs/plugins.md)
walks through a third-party plugin that reaches every one of them, running on
the [plugin example](https://cells.datalayer.tech/#/plugin).

## Documentation

- [API](docs/api.md): every public export of every entry point, linked to its source.
- [Keyboard](docs/keyboard.md): moving, selecting, editing, and the commands' keybindings.
- [Functions](docs/functions.md): the built-in formula functions.
- [Plugins](docs/plugins.md): extending Cells through its Reactor contribution points.
- [Collaboration](docs/collaboration.md): one `collaboration` prop, rooms of `@datalayer/loro-sync`, presence on the grid and in the toolbar, and what `datalayer cells server` shares.
- [Code cells](docs/code-cells.md): Python in a cell, run on a Jupyter kernel, its result in the grid and its outputs beside it; the security notes.
- [File format](docs/format.md): `CellsWorkbook` JSON, its validation, and its version.
- [The command](docs/cli.md): `datalayer cells` serves, prints, collages, reads and writes workbooks, and keeps them in a store.
- [Docusaurus](integrations/docusaurus/README.md): live sheets in a documentation site.

## Python

`datalayer_cells` reads and writes the same workbooks, with the same
validation, for agents and scripts, and adds the `datalayer cells` command
(also `cells` on its own):

```python
from datalayer_cells import Workbook

wb = Workbook.load("budget.cells")
wb.read("Summary!A1:C4")            # rows of values
wb.write("B2", [[12, "=B1*2"]])     # formulas are kept as typed
wb.save("budget.cells")
```

```bash
datalayer cells server budget.cells           # the interface, saving into the file
datalayer cells pdf budget.cells              # the print view: budget.pdf
datalayer cells collage budget.cells          # every sheet on one page, PNG and PDF
datalayer cells new budget.cells              # a table and its chart to start from (or `new q3/budget` in the store)
datalayer cells ls                            # the store (~/.datalayer/cells)
datalayer cells show budget.cells
datalayer cells get budget.cells 'Summary!A1:C4'
datalayer cells set budget.cells B2 12 '=B1*2'
datalayer cells export budget.cells --format csv
datalayer cells charts ls budget.cells
```

`cells server` also shows the reader's Datalayer spaces in its sidebar
(the [Datalayer Spaces plugin](https://datalayer.ai/agentspecs/ui/spaces) of `@datalayer/agent-runtimes`):
once signed in, browse them as a tree or a list and open a spreadsheet; the
plugin contributes the opener for `spreadsheet` artifacts. A spreadsheet of a
space is edited in its room on Datalayer, with whoever else has it open (in
the Datalayer editor or here), and **Split view** shows it beside itself; the
workbook written back to the space is the room's. If it is shared with you to
view only it opens read-only; if it is not shared with you, or its room
cannot be reached, the page says why and opens nothing. See
[docs/collaboration.md](docs/collaboration.md). Removing it from the list
leaves the space as it is.

*New workbook* in `cells server` asks for a name and what to start from: the
starter (the table and chart `cells new` writes), or a copy of an example: a
monthly budget, a sales pipeline with a table ready to chart, a project
tracker. The examples stay as they are. In a shell of your own, hand
`CellsPlugin` its `examples` (`CELLS_EXAMPLE_WORKBOOKS`, or your own) and
render its `root` slot, where the dialog mounts; the create command takes an
optional `example` id too.

The examples are listed under *Examples* in the sidebar too: one opened there
is shown as itself, read-only (no typing, formatting, sheet changes or import,
and the agent's writing tools are refused); *Make a copy* starts a workbook
from it to edit.

Every open workbook has *Export* and *Import* above its grid. *Export*
downloads the workbook as its file (`<id>.cells`, the JSON the store keeps
and `datalayer cells` opens); its menu downloads the sheet shown alone as
YAML (`<id>-<sheet>.sheet.yaml`). *Import* reads a `.cells`, YAML or JSON
file in place of the whole workbook; its menu adds
the sheets of a workbook file after the workbook's own (a clashing name gets
` 2`, its formulas and charts following), or the sheet of a one-sheet export.
A file that does not fit the way chosen, or that Cells does not read, is
refused with the reason, and the workbook stays as it was.

The bar's buttons are Reactor commands contributed to the
`datalayer.cells.workbookAction` point by `CellsWorkbookBarPlugin`: another
plugin adds its own button, or an entry to *Export* or *Import*, the same way
([docs/plugins.md](docs/plugins.md#workbookaction--workbookaction)).

The commands follow `datalayer decks`'; see [the command](docs/cli.md).
`server`, `pdf` and `collage` need the interface built (`make build-app`), and
`pdf` and `collage` the pdf extra (`pip install 'datalayer_cells[pdf]'`).

## Examples

```bash
make start          # or make examples: http://127.0.0.1:3077
# The dev server loads loro-crdt's WebAssembly through vite-plugin-wasm (a
# devDependency) and a modern build target; a production build needs neither.
```

A page with a menu of examples, from a few values to collaboration, each with
its source. What is not built yet says so, and names the milestone that
brings it.

### Published

The examples are online at [cells.datalayer.tech](https://cells.datalayer.tech).
To publish a new version of them:

```bash
make build-examples   # builds the site into examples/dist
make deploy-examples  # builds, replaces the datalayer-cells S3 bucket, and refreshes the CDN
```

`deploy-examples` needs the AWS CLI with access to the `datalayer-cells`
bucket and the CloudFront distribution `EJMQSIG0ZTQVR`, from the `datalayer`
conda environment.

## Development

`@datalayer/reactor` resolves as a package: from npm, or from the workspace in
the Datalayer monorepo (install at its root).

```bash
npm install
npm run lint        # Prettier and the licence header on every file
npm run typecheck   # everything, tests and examples included
npm test            # unit tests (vitest, two workers), the React tests under React 19 and 18.3
npm run build       # lib/
npm run bench       # Node benches into bench/results/
python -m pytest    # the Python package (pip install -e ".[test]" first)
npm run size        # bundle sizes against their budgets
```

Browser benches and end-to-end tests run on the system Chrome, headless:

```bash
env -u WAYLAND_DISPLAY -u DISPLAY node scripts/bench.mjs --browser
```

## License

MIT, see [LICENSE](LICENSE).
