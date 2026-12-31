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
import type { RegisteredCommand } from '@datalayer/reactor';
import { useContributions, useReactorPlatform } from '@datalayer/reactor/react';
import {
  BookIcon,
  CopyIcon,
  DownloadIcon,
  type Icon,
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
import { CollaborationStatus } from '../chrome/CollaborationStatus.js';
import { Toolbar } from '../chrome/Toolbar.js';
import { CellsProvider, useCells, useCollaboration } from '../react/hooks.js';
import { Spreadsheet } from '../react/Spreadsheet.js';
import {
  type WorkbookAction,
  type WorkbookActionResult,
  WorkbookActions,
  WorkbookCatalog,
} from './points.js';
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
  workbookRoom,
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
                    ? w.space.room
                      ? `From ${w.space.name}: edited in its room, with whoever else has it open`
                      : w.space.saves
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

/** The octicons a bar command may name, by name. */
const BAR_ICONS: Record<string, Icon> = {
  copy: CopyIcon,
  download: DownloadIcon,
  upload: UploadIcon,
};

/** A bar entry with the command it names, as the bar draws it. */
interface BarEntry {
  readonly id: string;
  readonly action: WorkbookAction;
  readonly command: RegisteredCommand;
  readonly label: string;
  readonly enabled: boolean;
}

/** Whether a command can run now: a predicate that throws says it cannot. */
function enabledNow(command: RegisteredCommand): boolean {
  if (command.isEnabled === undefined) return true;
  try {
    return command.isEnabled();
  } catch {
    return false;
  }
}

/**
 * The open workbook's bar: the entries plugins contribute to
 * `datalayer.cells.workbookAction`, each naming a Reactor command, in their
 * order. Those of a `menu` make one split button (`CellsWorkbookBarPlugin`
 * brings *Export* and *Import*), the others a button each (*Make a copy*,
 * for an example shown as itself, which the bar says is read-only). What a
 * command answers or refuses is said under the bar.
 */
export function WorkbookBar({ id, model }: { id: string; model: CellsModel }): JSX.Element {
  const platform = useReactorPlatform();
  const contributed = useContributions(WorkbookActions);
  const example = exampleOfWorkbook(id);
  const file = useRef<HTMLInputElement>(null);
  const picking = useRef<BarEntry | undefined>(undefined);
  const [said, setSaid] = useState<{ error: boolean; text: string }>();
  const target = { id, model, example };
  // Entries naming a command no plugin provides are left out: their plugin is off.
  const entries: BarEntry[] = [];
  for (const each of contributed) {
    const command = platform.getCommand(each.value.command);
    if (command === undefined || each.value.shown?.(target) === false) continue;
    entries.push({
      id: each.id,
      action: each.value,
      command,
      label: each.value.label ?? command.name,
      enabled: enabledNow(command),
    });
  }
  const execute = (entry: BarEntry, argument?: unknown) => {
    platform
      .executeCommand<unknown, WorkbookActionResult | undefined>(entry.command.id, argument)
      .then((result) =>
        setSaid(result?.message === undefined ? undefined : { error: false, text: result.message }),
      )
      .catch((failure: unknown) =>
        setSaid({
          error: true,
          text: failure instanceof Error ? failure.message : String(failure),
        }),
      );
  };
  const run = (entry: BarEntry) => {
    if (entry.action.file === undefined) return execute(entry);
    // The bar asks for the file, and hands it to the command.
    picking.current = entry;
    if (file.current) {
      file.current.accept = entry.action.file.accept;
      file.current.setAttribute('aria-label', entry.action.file.label);
      file.current.click();
    }
  };
  const picked = async (chosen: File | undefined) => {
    if (file.current) file.current.value = '';
    // A file handed to the picker before any entry asked for one goes to the first that takes one.
    const entry = picking.current ?? entries.find((e) => e.action.file !== undefined);
    if (chosen === undefined || entry === undefined) return;
    execute(entry, { file: { name: chosen.name, text: await chosen.text() } });
  };
  const draw = (side: 'start' | 'end'): JSX.Element[] => {
    const drawn: JSX.Element[] = [];
    const menus = new Set<string>();
    for (const entry of entries) {
      if ((entry.action.side ?? 'end') !== side) continue;
      const menu = entry.action.menu;
      if (menu === undefined) {
        drawn.push(
          <Button
            key={entry.id}
            size="small"
            variant={entry.action.primary ? 'primary' : 'default'}
            leadingVisual={
              typeof entry.command.octicon === 'string'
                ? BAR_ICONS[entry.command.octicon]
                : undefined
            }
            disabled={!entry.enabled}
            data-command={entry.command.id}
            onClick={() => run(entry)}
          >
            {entry.label}
          </Button>,
        );
        continue;
      }
      if (menus.has(menu)) continue;
      menus.add(menu);
      const inMenu = entries.filter(
        (e) => e.action.menu === menu && (e.action.side ?? 'end') === side,
      );
      const options: SplitButtonOption[] = inMenu.map((e, index) => ({
        value: e.id,
        label: e.label,
        icon: typeof e.command.octicon === 'string' ? BAR_ICONS[e.command.octicon] : undefined,
        description: e.command.description,
        disabled: !e.enabled,
        ...(index > 0 ? { action: true } : {}),
      }));
      const pick = (value: string) => {
        const chosen = inMenu.find((e) => e.id === value);
        if (chosen !== undefined) run(chosen);
      };
      drawn.push(
        <SplitButton
          key={`menu:${menu}`}
          aria-label={menu}
          menuLabel={`${menu} options`}
          size="small"
          options={options}
          disabled={!inMenu[0].enabled}
          onRun={pick}
          onSelect={pick}
        >
          {menu}
        </SplitButton>,
      );
    }
    return drawn;
  };
  return (
    <Box data-cells-workbook-bar="" sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        {example !== undefined && (
          <Label variant="attention" data-cells-read-only="">
            <LockIcon size={12} />
            <span style={{ marginInlineStart: 4 }}>Example, read-only</span>
          </Label>
        )}
        {draw('start')}
        <Box sx={{ flex: 1 }} />
        {draw('end')}
        <input
          ref={file}
          type="file"
          aria-label="The file to import"
          hidden
          onChange={(event) => void picked(event.target.files?.[0])}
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

/**
 * What sits over the grid: the toolbar and the formula bar, or, read-only (an example, a room
 * that only lets this page view), who else is there and why nothing can be typed.
 */
function WorkbookChrome(): JSX.Element {
  const model = useCells();
  // Read again when the room's state changes: a room may turn the workbook read-only, or back.
  useCollaboration();
  if (model.readOnly)
    return (
      <Box sx={{ display: 'flex', p: 1 }}>
        <CollaborationStatus />
      </Box>
    );
  return (
    <>
      <Toolbar />
      <FormulaBar />
    </>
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
  const room = workbookRoom(entry.id);
  return (
    <div
      data-cells-workbook-view=""
      style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 320 }}
    >
      <WorkbookBar key={entry.id} id={entry.id} model={model} />
      <CellsProvider model={model}>
        {/* Read-only: nothing to format or type, only the grid to read and its sheets to show. */}
        <WorkbookChrome />
        <div style={{ flex: 1, minHeight: 240, position: 'relative' }}>
          {room.state === 'refused' ? (
            <Flash variant="danger" role="alert" data-cells-room-refused="">
              This workbook&apos;s room could not be joined: {room.error}
            </Flash>
          ) : room.state === 'joining' ? (
            <p role="status" data-cells-room-joining="">
              Opening the workbook&apos;s room…
            </p>
          ) : (
            <Spreadsheet
              key={entry.id}
              model={model}
              aria-label={entry.title}
              {...(room.state === 'room' ? { collaboration: room.collaboration } : {})}
            />
          )}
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
