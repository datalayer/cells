/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import { contribution, definePlugin, type PlatformInput } from '@datalayer/reactor';
import {
  buildCellsReactor,
  type CellsModel,
  CellsCodeRenderer,
  CellsKernels,
  type CodeRenderer,
  codeCell,
  codeCells,
  type CodeCell,
  codeProblem,
  codeRunner,
  createCellsModel,
  fromRows,
  type KernelProvider,
  Spreadsheet,
  useCellsRevision,
  CellsProvider,
} from '@datalayer/cells';
import { LoroBinding } from '@datalayer/cells/collab';
import { LoroDoc } from 'loro-crdt';
import { PlayIcon, SquareFillIcon } from '@primer/octicons-react';
import { Button, SegmentedControl } from '@primer/react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { Frame } from '../shared';

/** Where the code runs: the browser's Pyodide, or a Jupyter server on this machine. */
export type KernelTarget = 'browser' | 'local';

/** The kernels of this page, with what each is; the browser first, the default. */
export const KERNEL_TARGETS: readonly {
  id: KernelTarget;
  label: string;
  hint: string;
}[] = [
  {
    id: 'browser',
    label: 'Browser',
    hint: 'Python in this page (Pyodide through JupyterLite, with numpy): no server, no account. The first run downloads Pyodide, which takes a moment.',
  },
  {
    id: 'local',
    label: 'Jupyter (local)',
    hint: 'A Jupyter server on this machine, http://localhost:8888/api/jupyter-server (`make jupyter-server`), with datalayer_cells installed: Python reads and writes the sheet live.',
  },
];

/** Where the choice is kept between visits. */
export const KERNEL_TARGET_KEY = 'cells-examples-kernel';

/** The storage key that turns the page's first run off (`off`): the cells then run only when asked. */
export const AUTO_RUN_KEY = 'cells-examples-code-autorun';

/** Whether the cells run by themselves once the kernel is connected: yes, unless the page was told `off`. */
export function readAutoRun(): boolean {
  try {
    return window.localStorage.getItem(AUTO_RUN_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** The hostnames of this machine: a page served from one of them reaches its Jupyter server. */
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '::1', '[::1]'];

/** The hint of the local kernel on a page not served from this machine. */
export const LOCAL_ELSEWHERE_HINT =
  'A Jupyter server on your machine: it works when the examples run locally (`make examples` plus `make jupyter-server`), not from this site.';

/**
 * Whether a kernel can be chosen on a page served from `hostname`: the
 * browser's Pyodide always, the local server only from this machine
 * (localhost, 127.0.0.1, ::1).
 */
export function targetAvailable(target: KernelTarget, hostname: string): boolean {
  if (target === 'local') return LOCAL_HOSTNAMES.includes(hostname);
  return true;
}

/** The page's hostname; `localhost` where there is none. */
const pageHostname = () => (typeof window === 'undefined' ? 'localhost' : window.location.hostname);

/** The kept choice when it can be chosen here, the browser by default (and for a kept 'local' on a page not on this machine). */
export function readKernelTarget(hostname: string = pageHostname()): KernelTarget {
  try {
    const v = window.localStorage.getItem(KERNEL_TARGET_KEY);
    const kept = KERNEL_TARGETS.find((t) => t.id === v);
    return kept !== undefined && targetAvailable(kept.id, hostname) ? kept.id : 'browser';
  } catch {
    return 'browser';
  }
}

/** A cell's name on this page (its columns are A to Z): `C6`. */
const cellRef = (row: number, col: number) => `${String.fromCharCode(65 + col)}${row + 1}`;

/** Where this page keeps its code cells between visits: each one's frame (pinned where dropped, or unpinned) and last run. */
export const CODE_CELLS_KEY = 'cells-examples-code-cells:code-cells';

/** What the page keeps of a code cell: its frame, and its last run's outputs and result (shown again, untrusted, until it runs here). */
export type KeptCode = Partial<
  Pick<CodeCell, 'frame' | 'outputs' | 'result' | 'executionCount' | 'lastRun'>
>;

const KEPT_FIELDS = ['frame', 'outputs', 'result', 'executionCount', 'lastRun'];

/** The kept code cells, by cell (`C6`); an entry the code check refuses is dropped, not loaded. */
export function readCodeCells(): Record<string, KeptCode> {
  try {
    const kept = JSON.parse(window.localStorage.getItem(CODE_CELLS_KEY) ?? '{}') as unknown;
    if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) return {};
    return Object.fromEntries(
      Object.entries(kept as Record<string, unknown>).filter(
        ([, entry]) =>
          typeof entry === 'object' &&
          entry !== null &&
          Object.keys(entry).every((k) => KEPT_FIELDS.includes(k)) &&
          codeProblem({ ...codeCell(''), ...entry }) === undefined,
      ),
    ) as Record<string, KeptCode>;
  } catch {
    return {};
  }
}

/** What is kept of a code cell. */
function keptOf(code: CodeCell): KeptCode {
  const { frame, outputs, result, executionCount, lastRun } = code;
  return {
    ...(frame !== undefined ? { frame } : {}),
    ...(lastRun !== undefined ? { outputs, result, lastRun } : {}),
    ...(executionCount !== undefined ? { executionCount } : {}),
  };
}

/** Keep the page's code cells whenever they change (a drop, an *Unpin*, an undo, a run). */
export function keepCodeCells(model: CellsModel, sheet = 's1'): () => void {
  const snapshot = () =>
    JSON.stringify(
      Object.fromEntries(
        codeCells(model.sheet(sheet)).map((c) => [cellRef(c.row, c.col), keptOf(c.code)]),
      ),
    );
  let last = snapshot();
  return model.subscribe(() => {
    const text = snapshot();
    if (text === last) return;
    last = text;
    try {
      window.localStorage.setItem(CODE_CELLS_KEY, text);
    } catch {
      // A private window, or a full storage: the cells last the visit.
    }
  });
}

/** The names of the kernel plugins, one per kernel; one is enabled at a time. */
export const KERNEL_PLUGIN: Record<KernelTarget, string> = {
  local: '@datalayer/cells-examples-jupyter-local',
  browser: '@datalayer/cells-jupyter',
};

/** The kernel providers of the page, one per target. */
export type KernelProviders = Record<KernelTarget, KernelProvider>;

// The local server of `make jupyter-server`, as agent-runtimes' examples reach theirs: the development token.
export const LOCAL_URL = 'http://localhost:8888/api/jupyter-server';
const LOCAL_TOKEN = '60c1661cc408f978c309d04157af55c9588ff9557c9380e4fb50785750703da6';

/** The `./jupyter` entry, fetched once (it carries jupyter-react; JupyterLite and Pyodide come with the first run). */
const jupyter = () => {
  // JupyterLab's packages read webpack's public path at load; a bundler that is not webpack defines none.
  (globalThis as { __webpack_public_path__?: string }).__webpack_public_path__ ??= '';
  return import('@datalayer/cells/jupyter');
};

/** What the kernels are bound to (§3.13, C11-09): the page's model and its collaboration document, over the `datalayer.cells` comm. */
export interface PageBinding {
  readonly model: CellsModel;
  readonly doc: LoroDoc;
}

/** Bind a model to a collaboration document of its own (no room): what the kernel's `datalayer_cells` holds a copy of. */
export function bindDocument(model: CellsModel): PageBinding {
  const doc = new LoroDoc();
  new LoroBinding(model, doc, { peer: 'page' });
  return { model, doc };
}

/** The browser kernel: JupyterLite's Pyodide, the page as its server (an empty token). */
export function browserKernel(binding?: PageBinding): KernelProvider {
  return {
    id: 'lite',
    label: 'Python in the browser (Pyodide)',
    async connect() {
      const [{ liteKernel }, { setJupyterServerToken, setJupyterServerUrl }] = await Promise.all([
        jupyter(),
        import('@datalayer/jupyter-react/core'),
      ]);
      setJupyterServerUrl(window.location.origin);
      setJupyterServerToken('');
      return liteKernel({ binding, packages: BROWSER_PACKAGES }).connect();
    },
  };
}

/** A kernel on a Jupyter server: a `ServiceManager` on it, built on the first run. */
function serverKernel(
  id: string,
  label: string,
  url: string,
  token: string,
  binding?: PageBinding,
): KernelProvider {
  return {
    id,
    label,
    async connect() {
      const [{ serviceManagerKernel }, core, { ServiceManager }] = await Promise.all([
        jupyter(),
        import('@datalayer/jupyter-react/core'),
        import('@jupyterlab/services'),
      ]);
      core.setJupyterServerUrl(url);
      core.setJupyterServerToken(token);
      const serverSettings = core.createServerSettings(url, token);
      return serviceManagerKernel(new ServiceManager({ serverSettings }), {
        id,
        label,
        binding,
      }).connect();
    },
  };
}

/** The local kernel: the Jupyter server on this machine. */
export function localKernel(binding?: PageBinding): KernelProvider {
  return serverKernel('local', 'Jupyter on this machine', LOCAL_URL, LOCAL_TOKEN, binding);
}

/**
 * jupyter-react's `Output` and `Cell` as the code renderer, loaded on first
 * use (a double-click, a frame) through `./jupyter`, so the page holds
 * neither jupyter-react nor JupyterLite until a cell asks: the overlay shows
 * `Cell` from the first double-click, before any run, on whichever kernel.
 */
export function lazyCodeRenderer(): CodeRenderer {
  return {
    id: 'jupyter-lazy',
    output: lazy(() => jupyter().then((m) => ({ default: m.CodeOutput }))),
    editor: lazy(() => jupyter().then((m) => ({ default: m.CodeCellEditor }))),
    status: lazy(() => jupyter().then((m) => ({ default: m.KernelStatus }))),
  };
}

const LazyKernelStatus = lazy(() => jupyter().then((m) => ({ default: m.KernelStatus })));

/** The kernel's state beside the chooser: jupyter-react's indicator, in its no-kernel state until the runner connects one. */
function KernelBadge({ model }: { readonly model: CellsModel }) {
  return (
    <Suspense fallback={null}>
      <LazyKernelStatus model={model} />
    </Suspense>
  );
}

/** The name of the renderer plugin, always enabled. */
export const RENDERER_PLUGIN = '@datalayer/cells-examples-jupyter-renderer';

/** The kernel plugins, and the renderer's (jupyter-react's `Output` and `Cell`, lazily). */
export function kernelPlugins(
  providers: KernelProviders,
  renderer: CodeRenderer = lazyCodeRenderer(),
): PlatformInput[] {
  return [
    definePlugin({
      name: RENDERER_PLUGIN,
      displayName: 'jupyter-react renderer',
      description:
        "Outputs and the editor drawn by jupyter-react's Output and Cell, loaded on first use.",
      octicon: 'code',
      contributes: [contribution(CellsCodeRenderer, renderer, { id: renderer.id, order: 100 })],
    }),
    ...KERNEL_TARGETS.map((t) =>
      definePlugin({
        name: KERNEL_PLUGIN[t.id],
        displayName: `Runtime: ${t.label}`,
        description: t.hint,
        octicon: t.id === 'browser' ? 'browser' : 'server',
        contributes: [contribution(CellsKernels, providers[t.id], { id: providers[t.id].id })],
      }),
    ),
  ];
}

/** What the page's cells import: loaded while the browser kernel boots. numpy alone, to keep the first run light. */
export const BROWSER_PACKAGES = ['numpy'] as const;

/**
 * What `cells[...]` hands, as rows (rows in the browser, a DataFrame where pandas is). The range stays written
 * in the cell itself: the page sends the values of the ranges it reads there.
 */
const ROWS = `def rows_of(data):
    if not hasattr(data, "columns"):
        return data
    named = all(isinstance(name, str) for name in data.columns)
    return ([list(data.columns)] if named else []) + data.values.tolist()
`;

const SUM = `import numpy as np
${ROWS}
np.array(rows_of(cells["B2:B7"])).sum()`;

const TABLE = `import numpy as np
from IPython.display import HTML
${ROWS}
head, *body = rows_of(cells["A1:B7"])
double = np.array([row[1] for row in body]) * 2
cell = lambda tag, value: f"<{tag} style='padding:2px 10px;text-align:right'>{value}</{tag}>"
HTML("<table><tr>" + "".join(cell("th", h) for h in [*head, "Double"]) + "</tr>" + "".join(
    "<tr>" + "".join(cell("td", v) for v in [*row, int(d)]) + "</tr>" for row, d in zip(body, double)
) + "</table>")`;

const PLOT = `import numpy as np
from IPython.display import SVG
${ROWS}
head, *body = rows_of(cells["A1:B7"])
units = np.array([row[1] for row in body], dtype=float)
heights = np.round(units / units.max() * 120, 1)
bars = "".join(
    f"<rect x='{20 + i * 44}' y='{150 - h}' width='32' height='{h}' fill='#0969da'/>"
    f"<text x='{36 + i * 44}' y='166' font-size='11' text-anchor='middle'>{row[0]}</text>"
    f"<text x='{36 + i * 44}' y='{145 - h}' font-size='10' text-anchor='middle'>{int(u)}</text>"
    for i, (row, u, h) in enumerate(zip(body, units, heights))
)
SVG(
    "<svg xmlns='http://www.w3.org/2000/svg' width='300' height='176' font-family='sans-serif'>"
    "<text x='150' y='14' font-size='12' text-anchor='middle' font-weight='bold'>Units by month</text>"
    f"{bars}</svg>"
)`;

/** The page's grid: a small table, a code cell summing it (C2), one plotting it beside the cells (C4); bound to its document, the kernels bound to it. */
export function codeCellsModel(
  providers?: KernelProviders,
  renderer?: CodeRenderer,
  kept: Record<string, KeptCode> = {},
): CellsModel {
  // What an earlier visit kept (a frame pinned where it was dropped, or unpinned; the last run) wins.
  const withKept = (ref: string, source: string, fields: Partial<CodeCell>) =>
    codeCell(source, { ...fields, ...kept[ref] });
  // The document's binding comes after the model; the kernels, made on the first run, bind to it then.
  const later: { binding?: PageBinding } = {};
  const reactor = buildCellsReactor(
    kernelPlugins(
      providers ?? {
        browser: lazyProvider('lite', 'Python in the browser (Pyodide)', () =>
          browserKernel(later.binding),
        ),
        local: lazyProvider('local', 'Jupyter on this machine', () => localKernel(later.binding)),
      },
      renderer,
    ),
  );
  const m = createCellsModel({
    reactor,
    data: fromRows([
      ['Month', 'Units', 'Total', 'Note'],
      ['Jan', 12, null, 'C2 sums B2:B7 in Python; D2 reads it as =C2*2'],
      ['Feb', 15],
      ['Mar', 19, null, 'C4 plots the table: hover it, or Alt+Down, for the figure'],
      ['Apr', 24],
      ['May', 28, null, 'C6 doubles the units, shown on hover'],
      ['Jun', 31],
    ]),
  });
  // Every code cell is `auto`: once run, it runs again by itself (debounced) when a cell it read
  // changes; the ranges it read are recorded as it runs, through `cells[...]`.
  m.dispatch({
    type: 'SET_CODE',
    sheet: 's1',
    row: 1,
    col: 2,
    code: withKept('C2', SUM, { run: 'auto' }),
  });
  m.dispatch({
    type: 'SET_CELLS',
    sheet: 's1',
    at: { row: 1, col: 3 },
    cells: [[{ formula: 'C2*2' }]],
  });
  m.dispatch({
    type: 'SET_CODE',
    sheet: 's1',
    row: 3,
    col: 2,
    // The plot and the table show on hover and Alt+Down (frame: null); a drag of either pins it where dropped.
    code: withKept('C4', PLOT, { frame: null, run: 'auto' }),
  });
  m.dispatch({
    type: 'SET_CODE',
    sheet: 's1',
    row: 5,
    col: 2,
    code: withKept('C6', TABLE, { frame: null, run: 'auto' }),
  });
  m.dispatch({
    type: 'RESIZE_AXIS',
    sheet: 's1',
    axis: 'cols',
    from: 2,
    to: 2,
    size: 120,
  });
  m.select({
    sheet: 's1',
    zones: [{ top: 1, left: 2, bottom: 1, right: 2 }],
    anchor: { row: 1, col: 2 },
    active: { row: 1, col: 2 },
  });
  later.binding = bindDocument(m);
  return m;
}

/** A kernel provider made on the first run, so it may bind to what exists then. */
function lazyProvider(id: string, label: string, make: () => KernelProvider): KernelProvider {
  return { id, label, connect: () => make().connect() };
}

/** Switch the grid's kernel: one plugin enabled, the other off, and the runner forgets its kernel. */
export function switchKernel(model: CellsModel, target: KernelTarget): void {
  for (const t of KERNEL_TARGETS) {
    const name = KERNEL_PLUGIN[t.id];
    if (t.id === target) {
      if (!model.reactor.isEnabled(name)) model.reactor.enable(name);
    } else if (model.reactor.isEnabled(name)) model.reactor.disable(name);
  }
  codeRunner(model).reset();
}

function Status({ model }: { model: CellsModel }) {
  useCellsRevision();
  const sum = model.code('s1', 1, 2);
  const plot = model.code('s1', 3, 2);
  const table = model.code('s1', 5, 2);
  const state = (row: number) => model.codeState('s1', row, 2);
  const line = (name: string, c: typeof sum, s: ReturnType<typeof state>) =>
    `${name}: ${s === 'running' ? 'running' : c?.lastRun === undefined ? 'not run yet' : `run ${c.executionCount ?? ''} at ${new Date(c.lastRun).toLocaleTimeString()}${s === 'stale' ? ', stale' : ''}`}`;
  return (
    <p data-code-status="">
      {line('C2', sum, state(1))} · {line('C4', plot, state(3))} · {line('C6', table, state(5))}
    </p>
  );
}

/**
 * Code cells (§3.13): a cell holds Python; Shift+Enter runs it on a Jupyter
 * kernel, its result is a value the formulas read, and its rich outputs (a
 * figure) show in a frame beside the cells, drawn by jupyter-react's
 * `Output`. F4 opens the source in jupyter-react's `Cell`, on the same
 * kernel. The kernel is the browser's Pyodide (the default), or a Jupyter
 * server on this machine with `datalayer_cells` (the live sheet); the choice
 * is kept between visits.
 */
export default function CodeCells(props: {
  readonly providers?: KernelProviders;
  /** A test's renderer in place of jupyter-react's lazy one. */
  readonly renderer?: CodeRenderer;
}) {
  const [model] = useState(() => codeCellsModel(props.providers, props.renderer, readCodeCells()));
  useEffect(() => keepCodeCells(model), [model]);
  const [target, setTarget] = useState<KernelTarget>(() => readKernelTarget());
  const hostname = pageHostname();
  const [message, setMessage] = useState('');
  useEffect(() => {
    switchKernel(model, target);
    try {
      window.localStorage.setItem(KERNEL_TARGET_KEY, target);
    } catch {
      // A private window: the choice lasts the visit.
    }
    // The kernel starts with the page, and again when another is chosen, and the cells run on it at once:
    // what an earlier visit kept is shown untrusted (its plot and table as text) until the cells run here.
    let live = true;
    setMessage('');
    codeRunner(model)
      .connect()
      .then(() => {
        if (live && readAutoRun())
          return model.reactor.executeCommand('cells.code.runAll', { model });
      })
      .catch((error: Error) => {
        if (live) setMessage(error.message);
      });
    return () => {
      live = false;
    };
  }, [model, target]);
  const run = useCallback(
    (id: string) => {
      setMessage('');
      model.reactor.executeCommand(id, { model }).catch((error: Error) => {
        setMessage(error.message);
      });
    },
    [model],
  );
  const hint = useMemo(() => KERNEL_TARGETS.find((t) => t.id === target)!.hint, [target]);
  const available = (id: KernelTarget) => targetAvailable(id, hostname);
  return (
    <CellsProvider model={model}>
      <p>
        C2, C4 and C6 are code cells (the badge): click one and press Shift+Enter to run it, or
        double-click it to open its source in jupyter-react&apos;s <code>Cell</code>. C2&apos;s
        result lands in the grid, where D2 reads it; C4&apos;s figure and C6&apos;s table show when
        you hover the cell (or press Alt+Down on it), with a thumbnail in the cell. Drag one by its
        strip to pin it where you drop it (kept on this page across a refresh); the × on a pinned
        frame unpins it. Once a cell has run, it runs again by itself when a cell it read changes:
        edit B2:B7 and C2, C4 and C6 follow. A cell&apos;s own writes never run it again, and cells
        that write what each other read run once per edit, then wait, stale, for you.
      </p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span id="kernel-label">Runtime:</span>
        <SegmentedControl aria-labelledby="kernel-label" size="small">
          {KERNEL_TARGETS.map((t) => (
            <SegmentedControl.Button
              key={t.id}
              selected={target === t.id}
              title={t.id === 'local' && !available(t.id) ? LOCAL_ELSEWHERE_HINT : t.hint}
              disabled={!available(t.id)}
              aria-disabled={!available(t.id)}
              onClick={() => {
                if (available(t.id)) setTarget(t.id);
              }}
            >
              {t.label}
            </SegmentedControl.Button>
          ))}
        </SegmentedControl>
        <KernelBadge model={model} />
        <Button
          size="small"
          type="button"
          leadingVisual={PlayIcon}
          onClick={() => run('cells.code.runAll')}
        >
          Run all
        </Button>
        <Button
          size="small"
          type="button"
          leadingVisual={SquareFillIcon}
          onClick={() => run('cells.code.interrupt')}
        >
          Interrupt
        </Button>
      </div>
      <p data-kernel-hint="">{hint}</p>
      {!available('local') && <p data-kernel-local-hint="">{LOCAL_ELSEWHERE_HINT}</p>}
      <Frame height={720}>
        <Spreadsheet model={model} aria-label="Units by month" />
      </Frame>
      <Status model={model} />
      {message !== '' && <p data-code-message="">{message}</p>}
    </CellsProvider>
  );
}
