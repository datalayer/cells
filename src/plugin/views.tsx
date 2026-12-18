/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * What the plugin draws in a shell: the list of workbooks (with New, rename
 * and delete), the open workbook, a grid with its chrome, and the *New
 * workbook* dialog, where a name and what to start from are chosen.
 *
 * @module plugin/views
 */

import { Box } from '@datalayer/primer-addons';
import { useContributions, useReactorPlatform } from '@datalayer/reactor/react';
import { PencilIcon, PlusIcon, TrashIcon } from '@primer/octicons-react';
import {
  Button,
  Dialog,
  Flash,
  FormControl,
  IconButton,
  Radio,
  RadioGroup,
  TextInput,
  useConfirm,
} from '@primer/react';
import { type FormEvent, type JSX, useEffect, useState } from 'react';
import { FormulaBar } from '../chrome/FormulaBar.js';
import { SheetTabs } from '../chrome/SheetTabs.js';
import { Toolbar } from '../chrome/Toolbar.js';
import { CellsProvider } from '../react/hooks.js';
import { Spreadsheet } from '../react/Spreadsheet.js';
import { WorkbookCatalog } from './points.js';
import {
  beginNewWorkbook,
  cancelNewWorkbook,
  getWorkbookExamples,
  hasWorkbookStarter,
  isOpenedFile,
  openWorkbook,
  registerWorkbooks,
  removeWorkbook,
  renameWorkbook,
  startWorkbook,
  useWorkbooksState,
  type WorkbookEntry,
  workbookModel,
} from './store.js';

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
    </nav>
  );
}

/** The open workbook in a shell's main slot, with its toolbar, formula bar and sheet tabs. */
export function WorkbookView(): JSX.Element {
  const platform = useReactorPlatform();
  const { workbooks, open, loading } = useWorkbooksState();
  const entry = workbooks.find((w) => w.id === open);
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
      <CellsProvider model={model}>
        <Toolbar />
        <FormulaBar />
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
