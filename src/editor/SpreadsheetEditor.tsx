/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The editor of a spreadsheet, as one component: the grid with its chrome
 * (toolbar, formula bar, sheet tabs, a status bar with the selection's sum
 * and the zoom), a file menu (open an .xlsx or a workbook's .cells file, download
 * as .xlsx, .csv or .cells) and Save.
 *
 * It needs no backend. Three ways to give it a workbook:
 *
 * - **a model**: `model`, built by the host with `createCellsModel` (to join
 *   a collaboration room with it, or to run it on the host's plugins);
 * - **a workbook**: `defaultValue`, the editor building its model from it;
 * - **a store**: `store`, an object that loads the workbook and saves it
 *   (`memoryWorkbookStore`, `localStorageWorkbookStore`, or the host's own).
 *
 * Saving is the host's: `onSave` (or the store's `save`) is handed
 * `model.toJSON()`. Without either there is no Save button, and `onChange`
 * is the whole story. Datalayer as the backend, with the workbook live in
 * its room, is the same component under `@datalayer/cells/datalayer`.
 *
 * @module editor/SpreadsheetEditor
 */

import { ActionList, ActionMenu, Button, Flash, Spinner, ThemeProvider } from '@primer/react';
import {
  forwardRef,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CellsChartsPlugin } from '../charts/index.js';
import { FormulaBar } from '../chrome/FormulaBar.js';
import { SheetTabs } from '../chrome/SheetTabs.js';
import { CollaborationStatus } from '../chrome/CollaborationStatus.js';
import { Toolbar } from '../chrome/Toolbar.js';
import type { Collaboration } from '../collab/room.js';
import {
  CELLS_FILE_EXTENSION,
  CELLS_FILE_MEDIA_TYPE,
  type CellsModel,
  type CellsWorkbook,
  createCellsModel,
  isCellsFileName,
  parseCellsFile,
  serializeCellsFile,
} from '../core/index.js';
import { toCsv } from '../csv/write.js';
import { CellsProvider } from '../react/hooks.js';
import { Spreadsheet } from '../react/Spreadsheet.js';
import { readXlsx } from '../xlsx/read.js';
import { writeXlsx } from '../xlsx/write.js';
import { StatusBar } from './StatusBar.js';
import type { WorkbookStore } from './stores.js';

/** What the editor tells its host as it changes, for a header that shows it. */
export interface SpreadsheetEditorState {
  /** The workbook changed since it was last saved (or since the host said it was). */
  readonly dirty: boolean;
  /** A save is under way. */
  readonly saving: boolean;
}

/** Something to tell the person: a save done, a save refused, a file that could not be read. */
export interface SpreadsheetEditorNotice {
  readonly message: string;
  readonly variant: 'success' | 'error';
}

/** What the host may ask of the editor (its `ref`). */
export interface SpreadsheetEditorHandle {
  /** Save the workbook as it is. Answers whether it was saved. */
  save(): Promise<boolean>;
  /** The model the grid edits. */
  model(): CellsModel;
  /** Say the workbook on screen is the saved one: after joining a room that holds it, say. */
  markSaved(): void;
}

/** The props of `<SpreadsheetEditor>`. */
export interface SpreadsheetEditorProps {
  /** The model, built by the host (once, outside render). In place of `defaultValue` and `store`. */
  readonly model?: CellsModel;
  /** The workbook to start from; the editor builds its model from it, with the charts plugin. */
  readonly defaultValue?: CellsWorkbook;
  /** Where the workbook is loaded from and saved to. */
  readonly store?: WorkbookStore;
  /** The workbook changed: after every transaction, with the model to read it from. */
  readonly onChange?: (model: CellsModel) => void;
  /** Save the workbook. Absent (and no `store`), there is no Save button. */
  readonly onSave?: (workbook: CellsWorkbook) => Promise<void> | void;
  /** Leave Save out of the editor's bar: the host shows its own, on `onStateChange` and the handle. */
  readonly hideSave?: boolean;
  /** Show the workbook and let nobody change it (with `defaultValue` or `store`; a `model` says it itself). */
  readonly readOnly?: boolean;
  /** The file menu (open, download); on by default. */
  readonly files?: boolean;
  /** The name downloads are given, without its extension; `workbook` by default. */
  readonly fileName?: string;
  /**
   * The spreadsheet's room (`<Spreadsheet>`'s `collaboration`): a room of `@datalayer/loro-sync`
   * the host joined, or the options to join one. The toolbar then shows who else is there.
   */
  readonly collaboration?: Collaboration;
  /** A line above the grid: what the host has to say of the workbook. */
  readonly status?: ReactNode;
  /** More actions at the end of the editor's bar. */
  readonly actions?: ReactNode;
  /** What a screen reader calls the grid. */
  readonly 'aria-label'?: string;
  /** How tall the editor is, in CSS; it fills its parent by default (which must have a height). */
  readonly height?: string;
  /** Told what to say to the person. Absent, the editor says it in its bar. */
  readonly onNotice?: (notice: SpreadsheetEditorNotice) => void;
  readonly onStateChange?: (state: SpreadsheetEditorState) => void;
}

/** Hand a file to the browser to keep. */
function download(name: string, type: string, content: BlobPart): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

type HeldProps = Omit<SpreadsheetEditorProps, 'model' | 'defaultValue' | 'store' | 'readOnly'> & {
  readonly held: CellsModel;
  readonly handle: Ref<SpreadsheetEditorHandle>;
};

/** The editor over a model that is there: given, built from a workbook, or loaded from the store. */
function HeldSpreadsheetEditor({
  held: model,
  handle,
  onChange,
  onSave,
  hideSave = false,
  files = true,
  fileName = 'workbook',
  collaboration,
  status,
  actions,
  'aria-label': label = 'Spreadsheet',
  height = '100%',
  onNotice,
  onStateChange,
}: HeldProps) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [notice, setNotice] = useState<SpreadsheetEditorNotice | undefined>();
  const tell = useCallback(
    (next: SpreadsheetEditorNotice) => (onNotice ? onNotice(next) : setNotice(next)),
    [onNotice],
  );
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(
    () =>
      model.subscribe((tx) => {
        // A room saying what this peer may do changes nothing of the workbook.
        if (tx.label === 'access') return;
        setDirty(true);
        changed.current?.(model);
      }),
    [model],
  );
  // A room may turn the workbook read-only, or back: the bar and the toolbar follow.
  const [, setAccess] = useState(0);
  useEffect(() => model.subscribeCollaboration(() => setAccess((n) => n + 1)), [model]);

  const save = useCallback(async (): Promise<boolean> => {
    if (!onSave) return false;
    setSaving(true);
    try {
      await onSave(model.toJSON());
      setDirty(false);
      tell({ message: 'The spreadsheet is saved.', variant: 'success' });
      return true;
    } catch (error) {
      tell({
        message: `Unable to save the spreadsheet: ${error instanceof Error ? error.message : String(error)}`,
        variant: 'error',
      });
      return false;
    } finally {
      setSaving(false);
    }
  }, [model, onSave, tell]);

  useImperativeHandle(
    handle,
    () => ({ save, model: () => model, markSaved: () => setDirty(false) }),
    [save, model],
  );
  useEffect(() => {
    onStateChange?.({ dirty, saving });
  }, [onStateChange, dirty, saving]);

  // Ctrl+S / Cmd+S saves, wherever the focus is: the page has one workbook to save.
  useEffect(() => {
    if (!onSave) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSave, save]);

  // Open a file: an .xlsx, or a workbook's .cells file, replaces the workbook on screen.
  const picker = useRef<HTMLInputElement>(null);
  const open = async (file: File) => {
    try {
      const workbook = isCellsFileName(file.name)
        ? parseCellsFile(await file.text())
        : readXlsx(new Uint8Array(await file.arrayBuffer())).workbook;
      model.replaceData(workbook);
      setDirty(true);
      tell({ message: `${file.name} is open. Save keeps it.`, variant: 'success' });
    } catch (error) {
      tell({
        message: `Unable to open ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
        variant: 'error',
      });
    }
  };

  return (
    <CellsProvider model={model}>
      <div
        data-cells-spreadsheet-editor=""
        style={{ display: 'flex', flexDirection: 'column', height, minHeight: 0, gap: 4 }}
      >
        <div
          role="toolbar"
          aria-label="Spreadsheet editor"
          style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
        >
          {files && (
            <ThemeProvider>
              <ActionMenu>
                <ActionMenu.Button size="small" data-cells-file-menu="">
                  File
                </ActionMenu.Button>
                <ActionMenu.Overlay width="medium">
                  <ActionList>
                    {!model.readOnly && (
                      <ActionList.Item
                        onSelect={() => picker.current?.click()}
                        data-cells-file="open"
                      >
                        Open a file…
                        <ActionList.Description variant="block">
                          An .xlsx, or a workbook's .cells file. It replaces this workbook.
                        </ActionList.Description>
                      </ActionList.Item>
                    )}
                    {!model.readOnly && <ActionList.Divider />}
                    <ActionList.Item
                      data-cells-file="xlsx"
                      onSelect={() =>
                        download(
                          `${fileName}.xlsx`,
                          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                          writeXlsx(model) as unknown as BlobPart,
                        )
                      }
                    >
                      Download as Excel (.xlsx)
                    </ActionList.Item>
                    <ActionList.Item
                      data-cells-file="csv"
                      onSelect={() =>
                        download(
                          `${fileName}.csv`,
                          'text/csv',
                          toCsv(model, { sheet: model.selection.sheet }),
                        )
                      }
                    >
                      Download this sheet as CSV
                    </ActionList.Item>
                    <ActionList.Item
                      data-cells-file="json"
                      onSelect={() =>
                        download(
                          `${fileName}${CELLS_FILE_EXTENSION}`,
                          CELLS_FILE_MEDIA_TYPE,
                          serializeCellsFile(model.toJSON()),
                        )
                      }
                    >
                      Download the workbook (.cells)
                    </ActionList.Item>
                  </ActionList>
                </ActionMenu.Overlay>
              </ActionMenu>
            </ThemeProvider>
          )}
          <input
            ref={picker}
            type="file"
            accept=".xlsx,.cells,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="Open a file"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void open(file);
            }}
          />
          <span
            style={{ fontSize: 12, opacity: 0.8, flex: 1, minWidth: 0 }}
            data-cells-editor-status=""
          >
            {status}
          </span>
          {!onNotice && (
            <span
              role="status"
              aria-live="polite"
              data-cells-notice={notice?.variant}
              style={{
                fontSize: 12,
                color:
                  notice?.variant === 'error'
                    ? 'var(--fgColor-danger, #d1242f)'
                    : 'var(--fgColor-success, #1a7f37)',
              }}
            >
              {notice?.message}
            </span>
          )}
          {onSave && !hideSave && !model.readOnly && (
            <Button
              size="small"
              variant={dirty ? 'primary' : 'default'}
              disabled={!dirty || saving}
              onClick={() => void save()}
              data-cells-save=""
            >
              {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
            </Button>
          )}
          {/* Who else is in the room, and why nothing can be typed in a view-only
              one: just before the host's own buttons, at the end of the row. */}
          <CollaborationStatus />
          {actions}
        </div>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            border: '1px solid var(--borderColor-default, #d0d7de)',
            borderRadius: 6,
            overflow: 'hidden',
          }}
        >
          {/* Nothing to format in a read-only workbook. The people of the room
              are in the row above, not at the end of this one. */}
          {!model.readOnly && (
            <Toolbar
              collaboration={false}
              onError={(message) => tell({ message, variant: 'error' })}
            />
          )}
          <FormulaBar />
          <div style={{ flex: 1, minHeight: 0 }}>
            <Spreadsheet
              model={model}
              aria-label={label}
              zoom={zoom}
              {...(collaboration !== undefined ? { collaboration } : {})}
            />
          </div>
          <SheetTabs />
          <StatusBar zoom={zoom} onZoom={setZoom} />
        </div>
      </div>
    </CellsProvider>
  );
}

/** The model of a workbook, or the sentence saying why it cannot be built. */
function build(
  workbook: CellsWorkbook,
  readOnly: boolean,
): { model?: CellsModel; problem?: string } {
  try {
    // The engine validates the whole workbook before it loads it, and names the first field it refuses.
    return { model: createCellsModel({ data: workbook, readOnly, plugins: [CellsChartsPlugin] }) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The editor of a spreadsheet. See the module's notes for the three ways to
 * give it a workbook: `model`, `defaultValue` or `store`; it refuses to draw
 * without any.
 */
export const SpreadsheetEditor = forwardRef<SpreadsheetEditorHandle, SpreadsheetEditorProps>(
  function SpreadsheetEditor({ model, defaultValue, store, readOnly = false, ...props }, handle) {
    // A workbook given: its model, built once.
    const given = useMemo(
      () =>
        model === undefined && defaultValue !== undefined
          ? build(defaultValue, readOnly)
          : undefined,
      // Uncontrolled: the first workbook is the one edited.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [model === undefined],
    );
    // A store: its workbook loaded, then its model.
    const [loaded, setLoaded] = useState<{
      store: WorkbookStore;
      model?: CellsModel;
      problem?: string;
    }>();
    useEffect(() => {
      if (model !== undefined || defaultValue !== undefined || store === undefined)
        return undefined;
      let current = true;
      Promise.resolve()
        .then(() => store.load())
        .then((workbook) => current && setLoaded({ store, ...build(workbook, readOnly) }))
        .catch(
          (error) =>
            current &&
            setLoaded({ store, problem: error instanceof Error ? error.message : String(error) }),
        );
      return () => {
        current = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [store, model === undefined, defaultValue === undefined]);
    const storeSave = useCallback((workbook: CellsWorkbook) => store?.save(workbook), [store]);

    if (model !== undefined)
      return <HeldSpreadsheetEditor {...props} held={model} handle={handle} />;
    if (given !== undefined) {
      return given.model ? (
        <HeldSpreadsheetEditor {...props} held={given.model} handle={handle} />
      ) : (
        <Flash variant="danger">This workbook cannot be drawn: {given.problem}</Flash>
      );
    }
    if (store === undefined)
      throw new Error('SpreadsheetEditor needs a workbook: `model`, `defaultValue` or `store`.');
    if (loaded === undefined || loaded.store !== store) {
      return (
        <div aria-busy="true" style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
          <Spinner srText="Loading the workbook" />
        </div>
      );
    }
    return loaded.model ? (
      <HeldSpreadsheetEditor
        {...props}
        held={loaded.model}
        handle={handle}
        onSave={props.onSave ?? storeSave}
      />
    ) : (
      <Flash variant="danger">Unable to load the workbook: {loaded.problem}</Flash>
    );
  },
);
