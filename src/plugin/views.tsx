/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * What the plugin draws in a shell: the list of workbooks (with New, rename
 * and delete) and the examples, the open workbook (a grid with its chrome,
 * under a bar to export and import its spec, and, for an example shown as
 * itself, read-only, to make a copy of it), and the *New workbook* dialog,
 * where a name and what to start from are chosen.
 *
 * @module plugin/views
 */

import { Box, SplitButton, type SplitButtonOption } from '@datalayer/primer-addons';
import { useContributions, useReactorPlatform } from '@datalayer/reactor/react';
import {
  BookIcon,
  CopyIcon,
  DownloadIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
} from '@primer/octicons-react';
import {
  Button,
  Dialog,
  Flash,
  FormControl,
  IconButton,
  Label,
  Radio,
  RadioGroup,
  TextInput,
  useConfirm,
} from '@primer/react';
import { type FormEvent, type JSX, useEffect, useRef, useState } from 'react';
import type { CellsModel } from '../core/model.js';
import { FormulaBar } from '../chrome/FormulaBar.js';
import { SheetTabs } from '../chrome/SheetTabs.js';
import { Toolbar } from '../chrome/Toolbar.js';
import { CellsProvider } from '../react/hooks.js';
import { Spreadsheet } from '../react/Spreadsheet.js';
import { WorkbookCatalog } from './points.js';
import {
  beginNewWorkbook,
  cancelNewWorkbook,
  exampleOfWorkbook,
  getWorkbookExamples,
  hasWorkbookStarter,
  isOpenedFile,
  openWorkbook,
  openWorkbookExample,
  registerWorkbooks,
  removeWorkbook,
  renameWorkbook,
  startWorkbook,
  useWorkbooksState,
  type WorkbookEntry,
  workbookModel,
} from './store.js';
import {
  importWorkbookFile,
  sheetFileName,
  sheetYaml,
  type WorkbookImportWay,
  workbookFileName,
  workbookYaml,
} from './transfer.js';

/** Workbooks other plugins contribute, in the catalog while their plugin is on. */
function useContributedWorkbooks(): void {
  const contributed = useContributions(WorkbookCatalog);
  useEffect(
    () =>
      registerWorkbooks(
        contributed.map((c) => c.value as WorkbookEntry),
        'contributed',
      ),
    [contributed],
  );
}

/** The shell's workbook list (new, rename, delete) for the sidebar slot. */
export function WorkbookList(): JSX.Element {
  useContributedWorkbooks();
  const { workbooks, open, saving, loading } = useWorkbooksState();
  const confirm = useConfirm();
  // In a backend a deletion is for good: asked first. In the page alone it is a list entry.
  const remove = async (id: string, title: string) => {
    // A workbook of a space leaves this list only: its space keeps it.
    const fromSpace = workbooks.find((w) => w.id === id)?.space !== undefined;
    if (
      !fromSpace &&
      saving !== undefined &&
      !(await confirm({
        title: `Delete ${title}?`,
        content: 'The workbook is removed from the store. This cannot be undone.',
        confirmButtonContent: 'Delete',
        confirmButtonType: 'danger',
      }))
    )
      return;
    removeWorkbook(id);
  };
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  return (
    <nav aria-label="Workbooks" data-cells-workbook-list="">
      <Button leadingVisual={PlusIcon} size="small" disabled={loading} onClick={beginNewWorkbook}>
        New workbook
      </Button>
      {/* A plain list: each row's open, rename and delete are sibling buttons (an ActionList
          item is a button itself, and buttons inside it are invalid HTML and nested-interactive). */}
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
        {workbooks.map((w) =>
          renaming?.id === w.id ? (
            <li key={w.id}>
              <TextInput
                aria-label={`Rename ${w.title}`}
                size="small"
                autoFocus
                value={renaming.title}
                onChange={(e) => setRenaming({ id: w.id, title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    renameWorkbook(w.id, renaming.title);
                    setRenaming(null);
                  } else if (e.key === 'Escape') setRenaming(null);
                }}
              />
            </li>
          ) : (
            <li key={w.id} style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Button
                variant="invisible"
                size="small"
                block
                alignContent="start"
                aria-current={w.id === open ? 'true' : undefined}
                style={{ fontWeight: w.id === open ? 600 : undefined }}
                onClick={() => openWorkbook(w.id)}
                title={
                  w.space
                    ? w.space.saves
                      ? `From ${w.space.name}: edits are saved back to it`
                      : `A copy from ${w.space.name}: edits stay in this page`
                    : undefined
                }
              >
                {w.title}
                {w.space ? (
                  <span style={{ fontWeight: 400, opacity: 0.7 }}>{` · ${w.space.name}`}</span>
                ) : null}
              </Button>
              <IconButton
                icon={PencilIcon}
                aria-label={`Rename ${w.title}`}
                size="small"
                variant="invisible"
                disabled={isOpenedFile(w.id)}
                onClick={() => setRenaming({ id: w.id, title: w.title })}
              />
              <IconButton
                icon={TrashIcon}
                aria-label={`Delete ${w.title}`}
                size="small"
                variant="invisible"
                disabled={isOpenedFile(w.id)}
                onClick={() => void remove(w.id, w.title)}
              />
            </li>
          ),
        )}
      </ul>
      <WorkbookExamplesList open={open} />
    </nav>
  );
}

/** The examples, each opened as itself, read-only: a copy of one is what is edited. */
function WorkbookExamplesList({ open }: { open: string | null }): JSX.Element | null {
  const examples = getWorkbookExamples();
  if (examples.length === 0) return null;
  return (
    <section aria-label="Examples" data-cells-workbook-examples="">
      <h3 style={{ fontSize: 12, fontWeight: 600, margin: '12px 0 4px', opacity: 0.7 }}>
        Examples
      </h3>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {examples.map((example) => {
          const current = open === `example/${example.id}`;
          return (
            <li key={example.id}>
              <Button
                variant="invisible"
                size="small"
                block
                alignContent="start"
                leadingVisual={BookIcon}
                aria-current={current ? 'true' : undefined}
                style={{ fontWeight: current ? 600 : undefined }}
                title={`${example.description} Opens read-only.`}
                onClick={() => openWorkbookExample(example.id)}
              >
                {example.name}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Hand the browser a text file to save. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/yaml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const EXPORT_OPTIONS: SplitButtonOption<'workbook' | 'sheet'>[] = [
  {
    value: 'workbook',
    label: 'Export the workbook',
    icon: DownloadIcon,
    description: 'Every sheet, as a YAML spec',
  },
  {
    value: 'sheet',
    label: 'Export this sheet',
    icon: DownloadIcon,
    description: 'The sheet shown alone, as a YAML spec',
    action: true,
  },
];

const IMPORT_OPTIONS: SplitButtonOption<WorkbookImportWay>[] = [
  {
    value: 'replace',
    label: 'Import a workbook',
    icon: UploadIcon,
    description: 'In place of the whole workbook',
  },
  {
    value: 'sheets',
    label: 'Add its sheets',
    icon: UploadIcon,
    description: 'Every sheet of a workbook, after these',
    action: true,
  },
  {
    value: 'sheet',
    label: 'Add a sheet',
    icon: UploadIcon,
    description: 'The sheet of a one-sheet export, after these',
    action: true,
  },
];

const IMPORTED: Record<WorkbookImportWay, string> = {
  replace: 'loaded in place of the workbook',
  sheets: 'its sheets added',
  sheet: 'its sheet added',
};

/**
 * The open workbook's bar: *Export* (the workbook, or the sheet shown) and
 * *Import* (in place of the workbook, its sheets added, or a sheet added),
 * and, for an example shown as itself, that it is read-only and *Make a copy*.
 */
export function WorkbookBar({ id, model }: { id: string; model: CellsModel }): JSX.Element {
  const example = exampleOfWorkbook(id);
  const file = useRef<HTMLInputElement>(null);
  const way = useRef<WorkbookImportWay>('replace');
  const [said, setSaid] = useState<{ error: boolean; text: string }>();
  const exportAs = (what: 'workbook' | 'sheet') => {
    const workbook = model.toJSON();
    if (what === 'workbook') download(workbookFileName(id), workbookYaml(workbook));
    else {
      const sheet = model.selection.sheet;
      download(sheetFileName(id, model.sheet(sheet).name), sheetYaml(workbook, sheet));
    }
  };
  const importAs = (chosen: WorkbookImportWay) => {
    way.current = chosen;
    file.current?.click();
  };
  const imported = async (picked: File | undefined) => {
    if (file.current) file.current.value = '';
    if (picked === undefined) return;
    try {
      importWorkbookFile(model, await picked.text(), way.current);
      setSaid({ error: false, text: `${picked.name}: ${IMPORTED[way.current]}.` });
    } catch (failure) {
      setSaid({
        error: true,
        text: `${picked.name}: ${failure instanceof Error ? failure.message : String(failure)}`,
      });
    }
  };
  const copy = () => {
    try {
      startWorkbook({ example: example!.id });
      setSaid(undefined);
    } catch (failure) {
      setSaid({ error: true, text: failure instanceof Error ? failure.message : String(failure) });
    }
  };
  return (
    <Box data-cells-workbook-bar="" sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        {example !== undefined && (
          <>
            <Label variant="attention" data-cells-read-only="">
              <LockIcon size={12} />
              <span style={{ marginInlineStart: 4 }}>Example, read-only</span>
            </Label>
            <Button size="small" variant="primary" leadingVisual={CopyIcon} onClick={copy}>
              Make a copy
            </Button>
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <SplitButton
          aria-label="Export"
          menuLabel="Export options"
          size="small"
          options={EXPORT_OPTIONS}
          onRun={exportAs}
          onSelect={exportAs}
        >
          Export
        </SplitButton>
        <SplitButton
          aria-label="Import"
          menuLabel="Import options"
          size="small"
          options={IMPORT_OPTIONS}
          disabled={model.readOnly}
          onRun={importAs}
          onSelect={importAs}
        >
          Import
        </SplitButton>
        <input
          ref={file}
          type="file"
          accept=".yaml,.yml,.json,application/yaml,application/json"
          aria-label="The workbook file to import"
          hidden
          onChange={(event) => void imported(event.target.files?.[0])}
        />
      </Box>
      {said !== undefined && (
        <Flash variant={said.error ? 'danger' : 'success'} role={said.error ? 'alert' : 'status'}>
          {said.text}
        </Flash>
      )}
    </Box>
  );
}

/** The open workbook in a shell's main slot, with its toolbar, formula bar and sheet tabs. */
export function WorkbookView(): JSX.Element {
  const platform = useReactorPlatform();
  const { workbooks, open, loading, example } = useWorkbooksState();
  const shownExample =
    example === undefined ? undefined : getWorkbookExamples().find((e) => e.id === example);
  const entry =
    workbooks.find((w) => w.id === open) ??
    (shownExample !== undefined && open !== null
      ? { id: open, title: shownExample.name }
      : undefined);
  if (entry === undefined)
    return (
      <div data-cells-workbook-view="">
        <p>No workbook is open.</p>
        <Button leadingVisual={PlusIcon} disabled={loading} onClick={beginNewWorkbook}>
          New workbook
        </Button>
      </div>
    );
  const model = workbookModel(entry.id, platform);
  return (
    <div
      data-cells-workbook-view=""
      style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 320 }}
    >
      <WorkbookBar key={entry.id} id={entry.id} model={model} />
      <CellsProvider model={model}>
        {/* Read-only: nothing to format or type, only the grid to read and its sheets to show. */}
        {!model.readOnly && <Toolbar />}
        {!model.readOnly && <FormulaBar />}
        <div style={{ flex: 1, minHeight: 240, position: 'relative' }}>
          <Spreadsheet key={entry.id} model={model} aria-label={entry.title} />
        </div>
        <SheetTabs />
      </CellsProvider>
    </div>
  );
}

/** The "Start from" value of the starter (or the empty sheet); an example's is its id. */
const STARTER = '';

/**
 * The *New workbook* dialog, for the host's root slot: a name, and what to
 * start from: the host's starter (an empty sheet when it gave none) or a copy
 * of one of the examples. Shown while the state says `creating`, which is how
 * the buttons and the palette's *New workbook* open it.
 */
export function NewWorkbookDialog(): JSX.Element | null {
  const { creating, loading } = useWorkbooksState();
  const [title, setTitle] = useState('');
  const [startFrom, setStartFrom] = useState(STARTER);
  const [error, setError] = useState<string>();
  if (!creating) return null;
  const examples = getWorkbookExamples();
  const close = () => {
    setTitle('');
    setStartFrom(STARTER);
    setError(undefined);
    cancelNewWorkbook();
  };
  const submit = () => {
    try {
      startWorkbook({ title: title.trim() || undefined, example: startFrom || undefined });
      setTitle('');
      setStartFrom(STARTER);
      setError(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const chosen = examples.find((e) => e.id === startFrom);
  return (
    <Dialog
      title="New workbook"
      subtitle="A name, and what to start from."
      onClose={close}
      footerButtons={[
        { buttonType: 'default', content: 'Cancel', onClick: close },
        { buttonType: 'primary', content: 'Create', onClick: submit, disabled: loading },
      ]}
    >
      <Box
        as="form"
        data-cells-new-workbook=""
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          submit();
        }}
        sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}
      >
        {error && <Flash variant="danger">{error}</Flash>}
        <FormControl>
          <FormControl.Label>Name</FormControl.Label>
          <TextInput
            block
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={chosen?.name ?? 'Untitled'}
          />
        </FormControl>
        <RadioGroup name="cells-start-from" onChange={(value) => setStartFrom(value ?? STARTER)}>
          <RadioGroup.Label>Start from</RadioGroup.Label>
          <FormControl>
            <Radio value={STARTER} checked={startFrom === STARTER} />
            <FormControl.Label>
              {hasWorkbookStarter() ? 'The starter' : 'An empty sheet'}
            </FormControl.Label>
            <FormControl.Caption>
              {hasWorkbookStarter()
                ? 'What a new workbook starts from on this page.'
                : 'A blank sheet to fill in.'}
            </FormControl.Caption>
          </FormControl>
          {examples.map((example) => (
            <FormControl key={example.id}>
              <Radio value={example.id} checked={startFrom === example.id} />
              <FormControl.Label>{example.name}</FormControl.Label>
              <FormControl.Caption>{example.description}</FormControl.Caption>
            </FormControl>
          ))}
        </RadioGroup>
      </Box>
    </Dialog>
  );
}
