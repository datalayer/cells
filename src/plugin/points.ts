/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The points the shell plugin opens, and the shell's own it joins.
 *
 * @module plugin/points
 */

import { defineContributionPoint } from '@datalayer/reactor';
import type { CellsModel } from '../core/model.js';
import type { WorkbookEntry, WorkbookExample } from './store.js';

/** Where other plugins hand in workbooks: listed while their plugin is on. */
export const WorkbookCatalog = defineContributionPoint<WorkbookEntry>('datalayer.cells.catalog');

/** The workbook a bar is drawn for: what an entry is shown or left out by. */
export interface WorkbookBarTarget {
  readonly id: string;
  readonly model: CellsModel;
  /** The example it is, when it is one shown as itself, read-only. */
  readonly example?: WorkbookExample;
}

/**
 * An entry of the open workbook's bar, naming a Reactor command by id: the
 * command gives the entry its name, its description and its octicon, and
 * whether it can run now (`isEnabled`). Entries are drawn in `order`.
 *
 * An entry with a `menu` joins the split button of that name: the first one
 * is what the button runs, the others are its menu. Without one, it is a
 * button of its own. An entry asking for a `file` has the bar pick one and
 * hand the command `{ file: { name, text } }`.
 */
export interface WorkbookAction {
  /** The Reactor command the entry runs: on the open workbook. */
  readonly command: string;
  /** The split button it is in, by its name (`Export`). */
  readonly menu?: string;
  /** What the entry reads, in place of the command's name. */
  readonly label?: string;
  /** A button of its own in the accent colour. */
  readonly primary?: boolean;
  /** Where it sits: at the bar's start, or at its end (the default). */
  readonly side?: 'start' | 'end';
  /** The file the command needs: what the picker accepts, and what a screen reader calls it. */
  readonly file?: { readonly accept: string; readonly label: string };
  /** Whether the entry is in the bar of this workbook; always, when absent. */
  readonly shown?: (workbook: WorkbookBarTarget) => boolean;
}

/** What a bar command answers: `message` is said under the bar. */
export interface WorkbookActionResult {
  readonly ok: true;
  readonly message?: string;
}

/** `datalayer.cells.workbookAction`: the entries of the open workbook's bar, naming Reactor commands. */
export const WorkbookActions = defineContributionPoint<WorkbookAction>(
  'datalayer.cells.workbookAction',
);

/**
 * The Reactor shell's view point, by id (`reactor.shell.view`): the plugin
 * contributes a "Spreadsheets" view without depending on the shell package.
 */
export const ShellView = defineContributionPoint<{ id: string; title: string; order?: number }>(
  'reactor.shell.view',
);
