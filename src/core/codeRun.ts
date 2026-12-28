/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * Running code cells (§3.13, C11-04). A run sends the kernel a program: a
 * preamble that binds `cells` to the workbook the kernel holds through
 * `datalayer_cells` (the live workbook of C11-09, over the collaboration
 * document) or, where the package is not there, to a snapshot of the values
 * the source names (`cells["…"]` with a literal reference); then the cell's
 * source with its last expression's value displayed under the Cells result
 * type, with the ranges the run read. The result is written back with
 * `SET_CODE` (one undo step); an exception is `#ERROR!` with the traceback
 * in the outputs. The ranges a run read are its precedents: when what they
 * hold changes after a run, a `manual` cell is marked stale and an `auto`
 * cell runs again, debounced, one at a time, in dependency order. A cell's
 * own writes (the ranges the live workbook says the run wrote) never make it
 * run again, and in a cascade of runs that code started, each `auto` cell
 * runs at most once: a second change from code marks it stale instead, so
 * two cells writing what the other reads do not run each other forever. A
 * person's change (an edit, not a kernel's write) or a run by hand starts a
 * new cascade. Nothing runs on open; the engine never runs code itself.
 *
 * @module core/codeRun
 */

import type { ReactorPlatform } from '@datalayer/reactor';
import {
  type CellsKernel,
  CellsCodeRenderer,
  CellsKernels,
  type CodeRenderer,
  type KernelProvider,
  optionalContribution,
  type Resolved,
} from '../points/index.js';
import {
  type CodeCell,
  type CodeOutput,
  type CodeResult,
  codeCells,
  codeKey,
  codeRef,
} from './code.js';
import type { CellsModel } from './model.js';
import type { CellValue } from './values.js';
import { isCellError } from './values.js';
import { parseZone, splitSheet, type Zone, zoneContains } from './zone.js';

/** The mime type a run's result travels under, in a `display_data` output the runner takes out. */
export const RESULT_MIME = 'application/vnd.datalayer.cells.result+json';

/** The literal ranges a source reads: `cells["A1:B10"]`, `cells['Sheet2!C3']`. */
export function rangesRead(source: string): string[] {
  const out = new Set<string>();
  for (const m of source.matchAll(/\bcells\s*\[\s*(["'])([^"'\]]+)\1\s*\]/g)) out.add(m[2]);
  return [...out];
}

/** A range read by a code cell on `sheet`: its sheet id and zone, or `undefined` when it names nothing. */
export function resolveRead(
  model: CellsModel,
  sheet: string,
  ref: string,
): { sheet: string; zone: Zone } | undefined {
  try {
    const { sheet: name, ref: a1 } = splitSheet(ref);
    const id = name === undefined ? sheet : model.workbook.sheets.find((s) => s.name === name)?.id;
    if (id === undefined) return undefined;
    return { sheet: id, zone: parseZone(a1) };
  } catch {
    return undefined;
  }
}

const json = (v: CellValue) => (v === null || isCellError(v) ? null : v);

/** The values a code cell's ranges hold, as the preamble sends them (errors as `None`). */
export function readValues(
  model: CellsModel,
  sheet: string,
  source: string,
): Record<string, (string | number | boolean | null)[][]> {
  const out: Record<string, (string | number | boolean | null)[][]> = {};
  for (const ref of rangesRead(source)) {
    const at = resolveRead(model, sheet, ref);
    if (at === undefined) continue;
    out[ref] = model.toRows(at.zone, at.sheet).map((row) => row.map(json));
  }
  return out;
}

/** The program a run sends: the preamble, the data (for a kernel with no live workbook), the source, the cell's name, and the result's display. */
export function codeProgram(source: string, data: Record<string, unknown>, origin = ''): string {
  return `${PREAMBLE}
__cells_run(${JSON.stringify(JSON.stringify(data))}, ${JSON.stringify(source)}, ${JSON.stringify(origin)})
`;
}

/** A program's data and source back, for a kernel that is not Python (a host's own, a test's); `undefined` for any other code. */
export function programParts(
  code: string,
): { data: Record<string, unknown[][]>; source: string } | undefined {
  const last = code.trimEnd().split('\n').pop() ?? '';
  if (!last.startsWith('__cells_run("') || !last.endsWith(')')) return undefined;
  // The last argument, the cell's name, comes off first.
  const cut = last.lastIndexOf(', "');
  if (cut < 0) return undefined;
  const args = last.slice('__cells_run('.length, cut);
  // Two JSON strings: the split is the first `", "` after which both parse.
  for (let at = args.indexOf('", "'); at >= 0; at = args.indexOf('", "', at + 1)) {
    try {
      const data = JSON.parse(JSON.parse(args.slice(0, at + 1)));
      const source = JSON.parse(args.slice(at + 3));
      if (typeof source === 'string') return { data, source };
    } catch {
      // Not this split.
    }
  }
  return undefined;
}

/**
 * The preamble: `cells[...]` over the sent values, the source run with its
 * last expression evaluated, the value displayed (a DataFrame or a figure as
 * itself) and its result as `RESULT_MIME`. IPython's `display` inside a
 * kernel (every Jupyter kernel), a printed marker line in a bare interpreter.
 */
export const PREAMBLE = String.raw`def __cells_run(__data, __source, __origin):
    import ast as _ast, json as _json, math as _math
    try:
        from IPython import get_ipython as _ip
        from IPython.display import display as _show
        if _ip() is None:
            raise ImportError("no kernel")
        def _emit(bundle):
            _show(bundle, raw=True)
    except ImportError:
        _show = print
        def _emit(bundle):
            print("\x00cells:" + _json.dumps(bundle))
    _data = _json.loads(__data)
    _reads = []
    class _Cells:
        def __getitem__(self, ref):
            if ref not in _reads:
                _reads.append(ref)
            rows = _data[ref]
            if len(rows) == 1 and len(rows[0]) == 1:
                return rows[0][0]
            try:
                import pandas as _pd
            except ImportError:
                return rows
            head = rows[0]
            if len(rows) > 1 and all(isinstance(h, str) for h in head) and any(
                not isinstance(v, str) for r in rows[1:] for v in r if v is not None
            ):
                return _pd.DataFrame(rows[1:], columns=head)
            return _pd.DataFrame(rows)
    _live = None
    try:
        from datalayer_cells import cells as _live_cells
        from datalayer_cells.transport import current as _current
        if _current() is not None or getattr(_live_cells, "_workbook", None) is not None:
            _live = _live_cells
    except ImportError:
        _live = None
    _g = globals()
    if _live is not None:
        _live.begin_run(__origin)
        _g["cells"] = _live
    else:
        _g["cells"] = _Cells()
    tree = _ast.parse(__source)
    last = tree.body.pop() if tree.body and isinstance(tree.body[-1], _ast.Expr) else None
    exec(compile(tree, "<cell>", "exec"), _g)
    value = eval(compile(_ast.Expression(last.value), "<cell>", "eval"), _g) if last else None
    if hasattr(value, "item") and callable(value.item) and getattr(value, "shape", None) == ():
        value = value.item()
    if value is None or isinstance(value, (bool, int, float, str)):
        if isinstance(value, float) and not _math.isfinite(value):
            result = {"error": "#NUM!"}
        else:
            result = value
    else:
        _show(value)
        shape = getattr(value, "shape", None)
        kind = type(value).__name__
        result = kind + (" (" + " × ".join(str(n) for n in shape) + ")" if isinstance(shape, tuple) else "")
    reads = _live.end_run() if _live is not None else list(_reads)
    # A kernel's datalayer_cells older than end_writes reports no writes: the cascade rule still holds.
    writes = _live.end_writes() if _live is not None and hasattr(_live, "end_writes") else []
    _emit({${JSON.stringify(RESULT_MIME)}: {"result": result, "reads": reads, "writes": writes, "live": _live is not None}})
`;

/** A run's outputs, with the result's own output taken out: the result, what the frame shows, and the ranges the run read. */
export function readOutputs(outputs: readonly CodeOutput[]): {
  result: CodeResult;
  outputs: CodeOutput[];
  /** The ranges the run read, as the kernel reported them (`Sheet1!A1:B7`); `undefined` when it reported none. */
  reads?: string[];
  /** The ranges the run wrote through the live workbook (`Sheet1!E1:F3`); `undefined` when it reported none. */
  writes?: string[];
} {
  let result: CodeResult = null;
  let reads: string[] | undefined;
  let writes: string[] | undefined;
  let failed = false;
  const shown: CodeOutput[] = [];
  for (const o of outputs) {
    const data = (o as { data?: Record<string, unknown> }).data;
    const carried = data?.[RESULT_MIME] as
      { result?: CodeResult; reads?: unknown; writes?: unknown } | undefined;
    if (carried !== undefined) {
      result = carried.result ?? null;
      if (Array.isArray(carried.reads))
        reads = carried.reads.filter((r): r is string => typeof r === 'string');
      if (Array.isArray(carried.writes))
        writes = carried.writes.filter((w): w is string => typeof w === 'string');
      continue;
    }
    if (o.output_type === 'error') failed = true;
    shown.push(o);
  }
  return {
    result: failed ? { error: '#ERROR!' } : result,
    outputs: shown,
    ...(reads !== undefined ? { reads } : {}),
    ...(writes !== undefined ? { writes } : {}),
  };
}

/**
 * The values of the ranges a run read (as the kernel reported them, or as the
 * source names them), to tell when they changed; the cells the run wrote
 * itself (`writes`) are left out, so its own writes never make it stale.
 */
function readsValues(
  model: CellsModel,
  sheet: string,
  reads: readonly string[],
  writes: readonly string[] = [],
) {
  const own = writes
    .map((w) => resolveRead(model, sheet, w))
    .filter((w): w is { sheet: string; zone: Zone } => w !== undefined);
  const out: Record<string, unknown> = {};
  for (const ref of reads) {
    const at = resolveRead(model, sheet, ref);
    if (at === undefined) continue;
    const mine = own.filter((w) => w.sheet === at.sheet).map((w) => w.zone);
    out[ref] = model.toRows(at.zone, at.sheet).map((row, i) =>
      row.map((v, j) => {
        const cell = { row: at.zone.top + i, col: at.zone.left + j };
        return mine.some((z) => zoneContains(z, cell)) ? null : json(v);
      }),
    );
  }
  return out;
}

/** A fingerprint of what a code cell reads, less what it wrote, to tell when it changed since its run. */
function fingerprint(
  model: CellsModel,
  sheet: string,
  reads: readonly string[],
  writes?: readonly string[],
): string {
  return JSON.stringify(readsValues(model, sheet, reads, writes));
}

/** The code renderer a platform resolves (the first in `order`), or `undefined`. */
export function codeRendererOf(reactor: ReactorPlatform): Resolved<CodeRenderer> | undefined {
  return optionalContribution(reactor, CellsCodeRenderer, 'code renderer');
}

/** Where a code cell is: its sheet and position. */
export interface CodePlace {
  readonly sheet: string;
  readonly row: number;
  readonly col: number;
}

/** How long an `auto` cell waits after a change before it runs again, ms. */
export const AUTO_DEBOUNCE_MS = 300;

/**
 * How long after a run a projected remote change still counts as the kernel's
 * (its writes over the collaboration document arrive without a name), ms.
 */
export const RUN_SETTLE_MS = 1000;

/**
 * The runner of one model's code cells: it connects the kernel on the first
 * run (always a person's gesture), runs one cell at a time, writes results
 * back, and watches what the cells read.
 */
export class CodeRunner {
  readonly model: CellsModel;
  #kernel: Promise<CellsKernel> | undefined;
  #connected: CellsKernel | undefined;
  #stopStatus: (() => void) | undefined;
  readonly #kernelListeners = new Set<(kernel: CellsKernel | undefined) => void>();
  #queue: Promise<void> = Promise.resolve();
  #seen = new Map<string, string>();
  /** The ranges each cell's last run read, as the kernel reported them (its precedents). */
  #reads = new Map<string, readonly string[]>();
  /** The ranges each cell's last run wrote, as the kernel reported them: left out of what it reads. */
  #writes = new Map<string, readonly string[]>();
  /** The `auto` cells run since the last change a person made: each runs at most once in a cascade. */
  #cascade = new Set<string>();
  #running = 0;
  #lastRunEnd = -Infinity;
  #count = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stop: () => void;
  readonly #kernelId: string | undefined;

  constructor(model: CellsModel, options: { kernel?: string } = {}) {
    this.model = model;
    this.#kernelId = options.kernel;
    this.#stop = model.subscribe((tx) => {
      if (tx.origin === 'code' || tx.label === 'Run code') return;
      // A kernel's write (`Code: Sheet1!C2`), or a projected document while a run is in flight or
      // just ended, continues the cascade; anything else is a person's change and starts a new one.
      const byCode =
        tx.label.startsWith('Code:') ||
        (tx.origin === 'remote' &&
          (this.#running > 0 || performance.now() - this.#lastRunEnd < RUN_SETTLE_MS));
      if (!byCode) this.#cascade.clear();
      this.#check();
    });
  }

  /** The kernel provider runs go to: the one named, or the first contributed. */
  provider(): KernelProvider | undefined {
    const all = this.model.reactor.getContributions(CellsKernels).map((c) => c.value);
    return this.#kernelId === undefined ? all[0] : all.find((k) => k.id === this.#kernelId);
  }

  /** The kernel, connected on first use (one per model: an editor and the runs share it). Refused with no kernel. */
  connect(): Promise<CellsKernel> {
    const provider = this.provider();
    if (provider === undefined) return Promise.reject(new Error(NO_KERNEL));
    this.#kernel ??= provider
      .connect()
      .then((kernel) => {
        this.#connected = kernel;
        // The kernel's state reaches the model (the canvas's dot, a host's indicator).
        this.#stopStatus?.();
        this.#stopStatus = kernel.onStatus?.((status) => this.model.setKernelStatus(status));
        for (const l of [...this.#kernelListeners]) l(kernel);
        return kernel;
      })
      .catch((error: unknown) => {
        this.#kernel = undefined;
        throw error;
      });
    return this.#kernel;
  }

  /** The kernel connected, or `undefined` before the first connect (a kernel indicator reads it). */
  kernel(): CellsKernel | undefined {
    return this.#connected;
  }

  /** Be told when a kernel connects, or is forgotten (`undefined`); returns the function that stops it. */
  onKernel(listener: (kernel: CellsKernel | undefined) => void): () => void {
    this.#kernelListeners.add(listener);
    return () => {
      this.#kernelListeners.delete(listener);
    };
  }

  /** Run one code cell; resolves once its result is written. Refused (thrown) with no kernel, or with code cells off. A run by hand starts a new cascade. */
  run(place: CodePlace): Promise<void> {
    this.#cascade.clear();
    return this.#enqueue(place);
  }

  #enqueue(place: CodePlace): Promise<void> {
    if (!this.model.codeCells)
      return Promise.reject(new Error('Code cells are off here: they are shown, not run.'));
    const provider = this.provider();
    if (provider === undefined) return Promise.reject(new Error(NO_KERNEL));
    const run = this.#queue.then(() => this.#runNow(provider, place));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /** Run every code cell of a sheet, in dependency order. */
  async runAll(sheet: string): Promise<void> {
    for (const place of this.#ordered(sheet, () => true)) await this.run(place);
  }

  /** Forget the kernel (a host switched kernels): the next run connects to the provider of that moment. The old kernel is not shut down. */
  reset(): void {
    this.#kernel = undefined;
    this.#connected = undefined;
    this.#stopStatus?.();
    this.#stopStatus = undefined;
    this.model.setKernelStatus(undefined);
    for (const l of [...this.#kernelListeners]) l(undefined);
  }

  /** Interrupt the run in flight. */
  async interrupt(): Promise<void> {
    if (this.#kernel === undefined) return;
    await (await this.#kernel).interrupt?.();
  }

  /** Stop watching the model. */
  dispose(): void {
    this.#stop();
    if (this.#timer !== undefined) clearTimeout(this.#timer);
  }

  async #runNow(provider: KernelProvider, place: CodePlace): Promise<void> {
    const m = this.model;
    const code = m.code(place.sheet, place.row, place.col);
    if (code === undefined) throw new Error('No code cell here.');
    void provider;
    const kernel = await this.connect();
    const sheet = m.workbook.sheet(place.sheet);
    const key = codeKey(sheet, place.row, place.col);
    const data = readValues(m, place.sheet, code.source);
    m.setCodeState(place.sheet, place.row, place.col, 'running');
    let after: CodeCell;
    let reads: readonly string[] = rangesRead(code.source);
    let writes: readonly string[] = [];
    this.#running += 1;
    try {
      const reply = await kernel.execute(
        codeProgram(
          code.source,
          data,
          `${m.workbook.sheet(place.sheet).name}!${codeRef(place.row, place.col)}`,
        ),
      );
      const read = readOutputs(reply.outputs);
      const { result, outputs } = read;
      if (read.reads !== undefined) reads = read.reads;
      if (read.writes !== undefined) writes = read.writes;
      this.#count += 1;
      after = {
        ...code,
        outputs,
        result,
        executionCount: reply.executionCount ?? this.#count,
        lastRun: new Date().toISOString(),
      };
    } catch (error) {
      after = {
        ...code,
        outputs: [
          {
            output_type: 'error',
            ename: 'KernelError',
            evalue: (error as Error).message,
            traceback: [(error as Error).message],
          },
        ],
        result: { error: '#ERROR!' },
        lastRun: new Date().toISOString(),
      };
    }
    this.#running -= 1;
    this.#lastRunEnd = performance.now();
    // The cell may have moved while it ran: write where its key is now.
    const at = codeCells(sheet).find((c) => codeKey(sheet, c.row, c.col) === key);
    m.setCodeState(place.sheet, place.row, place.col, undefined);
    if (at === undefined) return;
    let written: ReturnType<CellsModel['dispatch']> | undefined;
    m.transact('Run code', () => {
      written = m.dispatch({
        type: 'SET_CODE',
        sheet: place.sheet,
        row: at.row,
        col: at.col,
        code: after,
      });
    });
    // A refused write is said, never a run that silently lands nowhere.
    if (written !== undefined && !written.ok)
      throw new Error(`The run's result was refused: ${written.refusals[0].message}`);
    m.setCodeTrusted(place.sheet, at.row, at.col);
    this.#reads.set(`${place.sheet}:${key}`, reads);
    this.#writes.set(`${place.sheet}:${key}`, writes);
    this.#seen.set(`${place.sheet}:${key}`, fingerprint(m, place.sheet, reads, writes));
    this.#check();
  }

  /** The ranges a cell reads: its last run's, as reported, or the ones its source names. */
  #readsOf(sheet: string, row: number, col: number, code: CodeCell): readonly string[] {
    const s = this.model.workbook.sheet(sheet);
    return this.#reads.get(`${sheet}:${codeKey(s, row, col)}`) ?? rangesRead(code.source);
  }

  /** The ranges a cell's last run wrote, as reported: left out of what it reads. */
  #writesOf(sheet: string, row: number, col: number): readonly string[] {
    const s = this.model.workbook.sheet(sheet);
    return this.#writes.get(`${sheet}:${codeKey(s, row, col)}`) ?? [];
  }

  /** The code cells of a sheet matching `which`, a cell read by another after it. */
  #ordered(sheet: string, which: (c: CodeCell) => boolean): CodePlace[] {
    const m = this.model;
    const all = codeCells(m.workbook.sheet(sheet)).filter((c) => which(c.code));
    const reads = all.map((c) =>
      this.#readsOf(sheet, c.row, c.col, c.code)
        .map((r) => resolveRead(m, sheet, r))
        .filter((z) => z !== undefined && z.sheet === sheet)
        .map((z) => z!.zone),
    );
    const before = (i: number, j: number) =>
      reads[j].some((z) => zoneContains(z, { row: all[i].row, col: all[i].col }));
    const done = new Set<number>();
    const out: CodePlace[] = [];
    while (done.size < all.length) {
      let next = all.findIndex(
        (_, j) => !done.has(j) && all.every((_c, i) => i === j || done.has(i) || !before(i, j)),
      );
      if (next < 0) next = all.findIndex((_, j) => !done.has(j)); // a cycle: reading order
      done.add(next);
      out.push({ sheet, row: all[next].row, col: all[next].col });
    }
    return out;
  }

  /** After a change: mark stale what changed under a run, and schedule the `auto` cells. */
  #check(): void {
    const m = this.model;
    const auto: string[] = [];
    for (const sheet of m.workbook.sheets) {
      for (const c of codeCells(sheet)) {
        const key = `${sheet.id}:${codeKey(sheet, c.row, c.col)}`;
        const seen = this.#seen.get(key);
        if (seen === undefined) continue; // never run here: nothing to compare with
        if (m.codeState(sheet.id, c.row, c.col) === 'running') continue;
        const reads = this.#readsOf(sheet.id, c.row, c.col, c.code);
        if (fingerprint(m, sheet.id, reads, this.#writesOf(sheet.id, c.row, c.col)) === seen)
          continue;
        // An auto cell already run in this cascade waits, stale, for a person.
        if (c.code.run === 'auto' && !this.#cascade.has(key)) auto.push(sheet.id);
        else m.setCodeState(sheet.id, c.row, c.col, 'stale');
      }
    }
    if (auto.length === 0) return;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      for (const sheet of new Set(auto))
        for (const place of this.#ordered(sheet, (c) => c.run === 'auto')) {
          const s = m.workbook.sheet(sheet);
          const key = `${sheet}:${codeKey(s, place.row, place.col)}`;
          const code = m.code(sheet, place.row, place.col);
          if (code === undefined) continue;
          const reads = this.#readsOf(sheet, place.row, place.col, code);
          const now = fingerprint(m, sheet, reads, this.#writesOf(sheet, place.row, place.col));
          if (this.#seen.get(key) === now) continue;
          if (this.#cascade.has(key)) {
            m.setCodeState(sheet, place.row, place.col, 'stale');
            continue;
          }
          this.#cascade.add(key);
          this.#seen.set(key, now);
          void this.#enqueue(place).catch(() => undefined);
        }
    }, AUTO_DEBOUNCE_MS);
  }
}

const runners = new WeakMap<CellsModel, CodeRunner>();

/** The runner of a model's code cells, made on first use. */
export function codeRunner(model: CellsModel): CodeRunner {
  let r = runners.get(model);
  if (r === undefined) runners.set(model, (r = new CodeRunner(model)));
  return r;
}

/** What a run says when no kernel is contributed. */
export const NO_KERNEL = 'No runtime';
