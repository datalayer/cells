/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * `@datalayer/cells/jupyter` (§3.13): code cells on Jupyter, through
 * `@datalayer/jupyter-react`. The only entry that imports jupyter-react (an
 * optional peer), so the grid's bundle never carries it: a host imports this
 * entry, lazily, when it wants code cells to run and their outputs drawn.
 *
 * - `CellsJupyterPlugin(provider?)`: a Reactor plugin contributing a kernel
 *   to `datalayer.cells.kernel` (`liteKernel()`, the browser's Pyodide
 *   through JupyterLite, by default; `serviceManagerKernel(manager)` for a
 *   Jupyter server or a Datalayer runtime) and jupyter-react's `Output` and
 *   `Cell` to `datalayer.cells.codeRenderer`.
 * - `CodeOutput`: a code cell's stored outputs, rendered statically by
 *   jupyter-react's `Output` (no kernel: scrolling never re-runs anything).
 * - `CodeCellEditor`: *Open in editor*, jupyter-react's `Cell` bound to a
 *   code cell's source, on the sheet's kernel (`startDefaultKernel={false}`).
 * - `KernelStatus`: jupyter-react's `KernelIndicator` on the runner's kernel,
 *   with *Interrupt* and *Restart*; the overlay's header shows it.
 * - `openCellsComm`: the `datalayer.cells` comm (§3.13, C11-09) the page opens
 *   on the kernel it runs code on, so `datalayer_cells` there holds the
 *   page's workbook: the collaboration document's snapshot and updates, as
 *   Loro bytes, both ways (with loro-py), or the workbook as JSON and the
 *   kernel's writes back (the browser's Pyodide, where loro-py cannot run).
 *
 * @module jupyter
 */

import { contribution, definePlugin } from '@datalayer/reactor';
import {
  Cell,
  cellsStore,
  createLiteServiceManager,
  jupyterReactStore,
  Kernel,
  Output,
  ServiceManagerLess,
} from '@datalayer/jupyter-react';
import { CheckIcon, PlayIcon, XIcon } from '@primer/octicons-react';
import { Button } from '@primer/react';
import type { IOutput } from '@jupyterlab/nbformat';
import type { ServiceManager } from '@jupyterlab/services';
import { useEffect, useId, useRef, useState } from 'react';
import { type CodeOutput as CodeOutputData, codeRef } from '../core/code.js';
import { Themed } from './theme.js';
import { CODE_EDITOR_MIN_WIDTH, safeOutputs, shownOutputs } from '../react/CodeLayer.js';
import { SourceCell } from './sourceCell.js';
import { type CellsBinding, type CellsComm, openCellsComm } from './comm.js';

export { type CellsBinding, type CellsComm, type LoroDocLike, openCellsComm } from './comm.js';
export { Themed, useHostColorMode } from './theme.js';
export { SourceCell, type SourceCellProps } from './sourceCell.js';
export {
  connectionOf,
  KernelStatus,
  type KernelStatusProps,
  useRunnerKernel,
} from './kernelStatus.js';
import { codeRunner } from '../core/codeRun.js';
import type { CellsModel } from '../core/model.js';
import {
  type CellsKernel,
  CellsCodeRenderer,
  CellsKernels,
  type CodeEditorRendererProps,
  type CodeOutputRendererProps,
  type KernelProvider,
} from '../points/index.js';

/** The name of `CellsJupyterPlugin`. */
export const CELLS_JUPYTER_PLUGIN = '@datalayer/cells-jupyter';

/** A `CellsKernel` over a jupyter-react `Kernel`, which it keeps for the editor. */
export interface JupyterCellsKernel extends CellsKernel {
  /** The jupyter-react kernel itself: `CodeCellEditor` hands it to `Cell`. */
  readonly kernel: Kernel;
}

/** Adapt a jupyter-react `Kernel` to the kernel code cells run on; with a `binding`, the page's workbook is bound to it over the comm. */
export function jupyterKernel(kernel: Kernel, binding?: CellsBinding): JupyterCellsKernel {
  let comm: CellsComm | undefined;
  const bound = async () => {
    if (binding === undefined || comm !== undefined) return;
    await kernel.ready;
    const connection = kernel.connection;
    if (connection === null) throw new Error('The runtime is not connected.');
    // `datalayer_cells` registers the comm's target when imported: import it
    // first, quietly (an ImportError where it is not installed says nothing),
    // or the kernel would close the comm as an unknown target.
    await kernel.execute('try:\n    import datalayer_cells\nexcept ImportError:\n    pass', {
      silent: true,
      storeHistory: false,
    })?.done;
    comm = openCellsComm(connection, binding);
    // A kernel without `datalayer_cells` (closed comm, or no answer) still
    // runs: the preamble binds `cells` to the values the run sends.
    await comm.mode.catch(() => undefined);
  };
  return {
    kernel,
    async execute(code: string) {
      await bound();
      const executor = kernel.execute(code, { storeHistory: false });
      if (executor === undefined) throw new Error('The runtime is not connected.');
      // jupyter-react rejects `done` with a string on an error reply
      // (`ename: evalue\ntraceback…`, or 'Execution aborted.'): an exception in
      // the code is the run's outcome, its error output, not a kernel failure.
      let failed: string | undefined;
      await executor.done.catch((reason: unknown) => {
        failed = reason instanceof Error ? reason.message : String(reason);
      });
      // The output model's nbformat outputs: jupyter-react's `executor.outputs`
      // (before 2.0.22) are the messages' contents, without their `output_type`.
      const outputs = executor.model.toJSON() as unknown as CodeOutputData[];
      if (failed === undefined || outputs.some((o) => o.output_type === 'error'))
        return { outputs };
      const [head, ...traceback] = failed.split('\n');
      const colon = head.indexOf(': ');
      if (colon < 0) throw new Error(failed);
      return {
        outputs: [
          ...outputs,
          {
            output_type: 'error',
            ename: head.slice(0, colon),
            evalue: head.slice(colon + 2),
            traceback,
          },
        ],
      };
    },
    interrupt: () => kernel.interrupt(),
    restart: () => kernel.restart(),
    onStatus: (listener) => {
      const connection = kernel.connection;
      if (connection === null) return () => undefined;
      const on = (_c: unknown, status: string) => listener(status);
      connection.statusChanged.connect(on);
      listener(connection.status);
      return () => {
        connection.statusChanged.disconnect(on);
      };
    },
  };
}

/** The options of `serviceManagerKernel` and `liteKernel`. */
export interface JupyterKernelOptions {
  readonly id?: string;
  readonly label?: string;
  /** The kernel spec to start; `python3` on a server, `python` in the browser. */
  readonly kernelName?: string;
  /** The page's workbook, bound to the kernel over the `datalayer.cells` comm on the first run. */
  readonly binding?: CellsBinding;
  /**
   * The browser kernel only: the packages of the Pyodide distribution (`numpy`…) loaded while it
   * boots, so a cell imports them at once. The first browser kernel of the page decides them.
   */
  readonly packages?: readonly string[];
}

/** Publish a service manager to jupyter-react's store, so its components (an `Output` with no kernel) adopt it instead of building one. */
function publish(manager: ServiceManager.IManager): void {
  if (jupyterReactStore.getState().serviceManager !== manager)
    jupyterReactStore.getState().setServiceManager(manager);
}

/** A kernel of a service manager (a Jupyter server, a Datalayer runtime), started on the first run. */
export function serviceManagerKernel(
  serviceManager: ServiceManager.IManager | (() => Promise<ServiceManager.IManager>),
  options: JupyterKernelOptions = {},
): KernelProvider {
  const kernelName = options.kernelName ?? 'python3';
  return {
    id: options.id ?? 'jupyter',
    label: options.label ?? `Jupyter (${kernelName})`,
    async connect() {
      const manager =
        typeof serviceManager === 'function' ? await serviceManager() : serviceManager;
      await manager.ready;
      publish(manager);
      const kernel = new Kernel({
        kernelName,
        kernelSpecName: kernelName,
        kernelManager: manager.kernels,
        kernelspecsManager: manager.kernelspecs,
        sessionManager: manager.sessions,
      });
      await kernel.ready;
      return jupyterKernel(kernel, options.binding);
    },
  };
}

let lite: Promise<ServiceManager.IManager> | undefined;

/** The browser's JupyterLite service manager, made once (Pyodide is megabytes: it loads on the first run), with the packages its kernel loads at boot. */
export function liteServiceManager(
  packages: readonly string[] = [],
): Promise<ServiceManager.IManager> {
  lite ??= createLiteServiceManager(true, { packages }).catch((error: unknown) => {
    lite = undefined;
    throw error;
  });
  return lite;
}

/** The browser's Python (Pyodide through JupyterLite): no server, no account. Loaded on the first run. */
export function liteKernel(options: JupyterKernelOptions = {}): KernelProvider {
  return serviceManagerKernel(() => liteServiceManager(options.packages), {
    id: options.id ?? 'lite',
    label: options.label ?? 'Python in the browser (Pyodide)',
    kernelName: options.kernelName ?? 'python',
    ...(options.binding !== undefined ? { binding: options.binding } : {}),
  });
}

/**
 * A code cell's outputs, rendered by jupyter-react's `Output` from what the
 * model stores, with no kernel (remounting never re-runs). A `ServiceManagerLess`
 * is published for it when nothing was: an `Output` with no manager would
 * build one against a Jupyter server nobody asked for.
 */
export function CodeOutput({ outputs, cell, width, height }: CodeOutputRendererProps) {
  const [ready, setReady] = useState(jupyterReactStore.getState().serviceManager !== undefined);
  useEffect(() => {
    if (jupyterReactStore.getState().serviceManager === undefined)
      publish(new ServiceManagerLess() as unknown as ServiceManager.IManager);
    setReady(true);
  }, []);
  if (!ready) return null;
  return (
    <Themed>
      <div data-cells-jupyter-output={cell} style={{ width, height, overflow: 'auto' }}>
        <Output
          id={`cells-output-${cell}`}
          outputs={outputs as unknown as IOutput[]}
          showEditor={false}
          showControl={false}
          showKernelProgressBar={false}
          autoRun={false}
          disableRun
          toolbarPosition="none"
        />
      </div>
    </Themed>
  );
}

/** How long a kernel may take to connect before the overlay says so and goes on without it, ms. */
export const KERNEL_CONNECT_TIMEOUT_MS = 20_000;

/** The kernel as the editor sees it: connecting, connected (jupyter-react's `Cell` mounts), or failed (the error shown, `SourceCell` stays). */
export type EditorKernelState =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'connected'; readonly kernel: Kernel }
  | { readonly kind: 'failed'; readonly message: string };

/** The runner's kernel for the editor: connected now, connecting, or failed (an error, or {@link KERNEL_CONNECT_TIMEOUT_MS} gone by). */
export function useEditorKernel(model: CellsModel): EditorKernelState {
  const runner = codeRunner(model);
  const held = runner.kernel();
  const [state, setState] = useState<EditorKernelState>(() =>
    held !== undefined && 'kernel' in held
      ? { kind: 'connected', kernel: (held as JupyterCellsKernel).kernel }
      : { kind: 'connecting' },
  );
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      if (live)
        setState((s) =>
          s.kind === 'connecting'
            ? {
                kind: 'failed',
                message: `The runtime is not connected after ${KERNEL_CONNECT_TIMEOUT_MS / 1000} s (the browser runtime downloads Pyodide on its first run); the cell can be edited meanwhile.`,
              }
            : s,
        );
    }, KERNEL_CONNECT_TIMEOUT_MS);
    runner
      .connect()
      .then((k) => {
        if (!live) return;
        if ('kernel' in k)
          setState({ kind: 'connected', kernel: (k as JupyterCellsKernel).kernel });
        else
          setState({
            kind: 'failed',
            message: 'The runtime is not a Jupyter kernel: the cell is edited here and run on it.',
          });
      })
      .catch((error: Error) => {
        if (live) setState({ kind: 'failed', message: error.message });
      });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [runner]);
  return state;
}

/**
 * *Open in editor* (§3.13, C11-06): jupyter-react's `Cell` bound to a code
 * cell's source, on the sheet's own kernel (`startDefaultKernel={false}`, so
 * no second session starts; the kernel connects through the runner, as a
 * run does). `Cell` needs a connected kernel to mount (it waits for the
 * kernel's `ready` before building its editor), so while the kernel
 * connects, and when it fails or takes over 20 s (said in a line),
 * `SourceCell` stands in: the same JupyterLab cell and CodeMirror with no
 * kernel, in the same theme, editable at once (never a spinner with no
 * editor); the `Cell` starts from what was typed there. The cell's last
 * outputs show under the editor, statically. *Save* writes the source back
 * as one undo step.
 */
export function CodeCellEditor({
  model: m,
  sheet,
  row,
  col,
  onClose,
  register,
}: CodeEditorRendererProps) {
  const model = m as CellsModel;
  const id = `cells-code-${useId()}`;
  const code = model.code(sheet, row, col);
  const kernel = useEditorKernel(model);
  // The overlay follows the model: a run's outputs show under the editor as they are written.
  const [, setRevision] = useState(0);
  useEffect(() => model.subscribe(() => setRevision((r) => r + 1)), [model]);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string>();
  // Shift/Ctrl+Enter runs through the grid's runner. jupyter-react's Cell
  // listens on the document, in the capture phase, and would send the raw
  // source (no `cells`): the window's capture phase comes before it.
  const dialog = useRef<HTMLDivElement>(null);
  const runLatest = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.shiftKey || event.ctrlKey || event.metaKey)) return;
      const focused = document.activeElement;
      if (dialog.current === null || focused === null || !dialog.current.contains(focused)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void runLatest.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // What the stand-in holds while the kernel connects: the Cell starts from it once it can mount.
  const draft = useRef<string | undefined>(undefined);
  const connected = kernel.kind === 'connected';
  const write = () => {
    const current = model.code(sheet, row, col);
    const source = connected ? cellsStore.getState().getSource(id) : draft.current;
    if (current !== undefined && source !== undefined && source !== current.source)
      model.dispatch({ type: 'SET_CODE', sheet, row, col, code: { ...current, source } });
  };
  register?.({ save: write });
  if (code === undefined) return null;
  const save = () => {
    write();
    onClose();
  };
  // Run is the grid's run, never the raw source on the kernel: the runner's
  // preamble binds `cells`, and the result is written back to the cell.
  const run = async () => {
    write();
    setRunError(undefined);
    setRunning(true);
    try {
      await codeRunner(model).run({ sheet, row, col });
    } catch (error) {
      setRunError(error instanceof Error ? error.message : String(error));
    } finally {
      setRunning(false);
    }
  };
  runLatest.current = run;
  const ref = codeRef(row, col);
  // The last run's outputs, or the value it returned when it displayed nothing.
  const shown = shownOutputs(code);
  return (
    <Themed>
      <div
        data-cells-code-editor=""
        data-cells-code-editor-waiting={connected ? undefined : kernel.kind}
        role="dialog"
        aria-label={`Code of ${ref}`}
        ref={dialog}
      >
        {!connected && (
          // Said above the editor, which is the JupyterLab cell either way: editable at once, saved the same way.
          <p
            style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--jp-ui-font-color1)' }}
            data-cells-code-editor-kernel={kernel.kind}
          >
            {kernel.kind === 'connecting' ? 'Connecting the runtime…' : kernel.message}
          </p>
        )}
        {connected ? (
          <Cell
            id={id}
            source={draft.current ?? code.source}
            // The outputs show once, below, from the model: a run writes them there.
            outputs={[] as IOutput[]}
            startDefaultKernel={false}
            autoStart={false}
            kernel={kernel.kernel}
            showToolbar={false}
          />
        ) : (
          <SourceCell
            source={draft.current ?? code.source}
            autoFocus
            onChange={(source) => {
              draft.current = source;
            }}
          />
        )}
        {shown.length > 0 && (
          <div data-cells-code-editor-outputs="" style={{ marginTop: 8 }}>
            <CodeOutput
              outputs={model.codeTrusted(sheet, row, col) ? shown : safeOutputs(shown)}
              trusted={model.codeTrusted(sheet, row, col)}
              cell={ref}
              width={CODE_EDITOR_MIN_WIDTH - 16}
              height={200}
            />
          </div>
        )}
        {runError !== undefined && (
          <p
            data-cells-code-editor-error=""
            style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--jp-error-color1)' }}
          >
            {runError}
          </p>
        )}
        <div style={{ marginTop: 8, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Button
            size="small"
            leadingVisual={PlayIcon}
            onClick={() => void run()}
            disabled={running}
          >
            {running ? 'Running…' : 'Run'}
          </Button>
          <Button size="small" variant="primary" leadingVisual={CheckIcon} onClick={save}>
            Save
          </Button>
          <Button size="small" leadingVisual={XIcon} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Themed>
  );
}

/**
 * The plugin: a kernel (the browser's Pyodide by default) to
 * `datalayer.cells.kernel`, and jupyter-react's `Output` and `Cell` to
 * `datalayer.cells.codeRenderer`.
 */
export function CellsJupyterPlugin(provider: KernelProvider = liteKernel()) {
  return definePlugin({
    name: CELLS_JUPYTER_PLUGIN,
    displayName: 'Jupyter',
    description: `Code cells run on ${provider.label}, their outputs and editor drawn by jupyter-react.`,
    octicon: 'code',
    contributes: [
      contribution(CellsKernels, provider, { id: provider.id }),
      contribution(
        CellsCodeRenderer,
        { id: 'jupyter', output: CodeOutput, editor: CodeCellEditor },
        { id: 'jupyter', order: 100 },
      ),
    ],
  });
}
