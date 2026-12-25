/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * A workbook as a file, out and in. *Export* writes the whole workbook as
 * its `.cells` file (`<id>.cells`: the JSON the store keeps), or the sheet
 * shown alone as YAML (`<id>-<sheet>.sheet.yaml`: the sheet and the styles
 * its cells refer to). *Import* reads a `.cells`, YAML or JSON file and loads
 * it three ways: in place of the whole workbook, its sheets added after the
 * workbook's own, or, for a one-sheet export, that sheet added. A file that
 * does not fit the way chosen is refused with a sentence saying why, and so is
 * one Cells does not read: nothing is changed then.
 *
 * @module plugin/transfer
 */

import { parse, stringify } from 'yaml';
import { CELLS_FILE_EXTENSION } from '../core/file.js';
import type { CellsCell, CellsSheet, CellsWorkbook } from '../core/format.js';
import { FORMAT_VERSION, validateWorkbook } from '../core/format.js';
import type { CellsModel } from '../core/model.js';
import type { Style } from '../core/styles.js';

/** How an imported file is loaded: in place of the workbook, its sheets added, or its one sheet added. */
export type WorkbookImportWay = 'replace' | 'sheets' | 'sheet';

/** One sheet as *Export* writes it: the sheet, and the workbook's styles its cells refer to by index. */
export interface CellsSheetFile {
  readonly version: typeof FORMAT_VERSION;
  readonly sheet: CellsSheet;
  readonly styles?: readonly Style[];
}

/** What an imported file holds, read and validated. */
export type ReadWorkbookFile =
  | { readonly kind: 'workbook'; readonly workbook: CellsWorkbook }
  | { readonly kind: 'sheet'; readonly workbook: CellsWorkbook };

/** The last segment of a workbook id: what its files are named after. */
const baseName = (id: string): string => id.slice(id.lastIndexOf('/') + 1) || 'workbook';

/** A sheet's name as part of a file name. */
const fileSlug = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'sheet';

/** The file name of a workbook: `<id>.cells`. */
export const workbookFileName = (id: string): string => `${baseName(id)}${CELLS_FILE_EXTENSION}`;

/** The file name of one sheet's export: `<id>-<sheet>.sheet.yaml`. */
export const sheetFileName = (id: string, sheetName: string): string =>
  `${baseName(id)}-${fileSlug(sheetName)}.sheet.yaml`;

/** The whole workbook's spec, as YAML. */
export function workbookYaml(workbook: CellsWorkbook): string {
  return stringify(workbook);
}

/** One sheet's spec, as YAML: the sheet (by id) and the workbook's styles. */
export function sheetYaml(workbook: CellsWorkbook, sheetId: string): string {
  const sheet = workbook.sheets.find((s) => s.id === sheetId);
  if (sheet === undefined) throw new Error(`There is no sheet '${sheetId}' in this workbook.`);
  const file: CellsSheetFile = {
    version: FORMAT_VERSION,
    sheet,
    ...(workbook.styles ? { styles: workbook.styles } : {}),
  };
  return stringify(file);
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Read a file's text (YAML, or JSON, which YAML reads too) as a workbook or a
 * one-sheet export, validated whole. Throws a sentence when Cells does not read it.
 */
export function readWorkbookFile(text: string): ReadWorkbookFile {
  let data: unknown;
  try {
    data = parse(text);
  } catch (failure) {
    throw new Error(
      `This file is neither YAML nor JSON: ${failure instanceof Error ? failure.message : String(failure)}`,
    );
  }
  const unread = (failure: unknown) =>
    new Error(
      `This file is not a workbook Cells reads: ${failure instanceof Error ? failure.message : String(failure)}`,
    );
  if (isObject(data) && 'sheet' in data && !('sheets' in data)) {
    try {
      const { sheet, ...rest } = data;
      return { kind: 'sheet', workbook: validateWorkbook({ ...rest, sheets: [sheet] }) };
    } catch (failure) {
      throw unread(failure);
    }
  }
  try {
    return { kind: 'workbook', workbook: validateWorkbook(data) };
  } catch (failure) {
    throw unread(failure);
  }
}

const quoted = (name: string): string => `'${name.replace(/'/g, "''")}'`;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Point a text's references to a sheet (`Name!A1`, `'My Name'!A1`) to its new name. */
function renameRefs(text: string, from: string, to: string): string {
  const plain = new RegExp(`(^|[^A-Za-z0-9_.'!])${escape(from)}!`, 'g');
  const inQuotes = new RegExp(`${escape(quoted(from))}!`, 'g');
  const next = `${quoted(to)}!`;
  return text.replace(inQuotes, next).replace(plain, (_m, before: string) => `${before}${next}`);
}

/** Every string of a value, mapped. */
const mapStrings = <T>(value: T, f: (s: string) => string): T =>
  (typeof value === 'string'
    ? f(value)
    : Array.isArray(value)
      ? value.map((v) => mapStrings(v, f))
      : isObject(value)
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, f)]))
        : value) as T;

/** The longest sheet name Cells takes. */
const NAME_MAX = 31;

/** A name no sheet of `names` has (case aside): the name, else the name with ` 2`, ` 3`… */
function freeName(name: string, names: Set<string>): string {
  let candidate = name;
  for (let n = 2; names.has(candidate.toLowerCase()); n += 1) {
    const suffix = ` ${n}`;
    candidate = `${name.slice(0, NAME_MAX - suffix.length)}${suffix}`;
  }
  return candidate;
}

/**
 * The sheets of `added` after those of `into`: each under an id and a name
 * that `into` does not use (a clashing name gets ` 2`, ` 3`…, and the sheet's
 * own formulas and charts follow it), and its cells pointing at the same
 * styles in `into`'s list, missing ones appended.
 */
export function appendSheets(into: CellsWorkbook, added: CellsWorkbook): CellsWorkbook {
  const styles: Style[] = [...(into.styles ?? [{}])];
  if (styles.length === 0) styles.push({});
  const styleKeys = styles.map((s) => JSON.stringify(s));
  const addedStyles = added.styles ?? [];
  const styleIndex = (s: number): number => {
    const style = addedStyles[s];
    if (style === undefined)
      throw new Error(`The file's cells refer to style ${s}, which it lacks.`);
    const key = JSON.stringify(style);
    const at = styleKeys.indexOf(key);
    if (at >= 0) return at;
    styles.push(style);
    styleKeys.push(key);
    return styles.length - 1;
  };
  const ids = new Set(into.sheets.map((s) => s.id));
  const names = new Set(into.sheets.map((s) => s.name.toLowerCase()));
  // The names the added sheets end up with: references between them follow too.
  const renamed = new Map<string, string>();
  for (const sheet of added.sheets) {
    const name = freeName(sheet.name, names);
    names.add(name.toLowerCase());
    if (name !== sheet.name) renamed.set(sheet.name, name);
  }
  const follow = (text: string): string =>
    [...renamed].reduce((out, [from, to]) => renameRefs(out, from, to), text);
  const sheets = added.sheets.map((sheet): CellsSheet => {
    let id = sheet.id;
    for (let n = 1; ids.has(id); n += 1) id = `s${into.sheets.length + n}`;
    ids.add(id);
    const rows = Object.fromEntries(
      Object.entries(sheet.rows).map(([r, row]) => [
        r,
        {
          cells: Object.fromEntries(
            Object.entries(row.cells).map(([c, cell]): [string, CellsCell] => {
              const { s, f, ...rest } = cell;
              const style = s === undefined || s === 0 ? undefined : styleIndex(s);
              return [
                c,
                {
                  ...rest,
                  ...(f !== undefined ? { f: follow(f) } : {}),
                  ...(style !== undefined ? { s: style } : {}),
                },
              ];
            }),
          ),
        },
      ]),
    );
    return {
      ...sheet,
      id,
      name: renamed.get(sheet.name) ?? sheet.name,
      rows,
      ...(sheet.charts ? { charts: mapStrings(sheet.charts, follow) } : {}),
    };
  });
  return validateWorkbook({ ...into, styles, sheets: [...into.sheets, ...sheets] });
}

/**
 * Load an imported file into a workbook's grid, the way chosen: `replace` and
 * `sheets` take a workbook, `sheet` a one-sheet export. Refused with a
 * sentence, and nothing changed, on a read-only grid (an example) and on a
 * file that does not fit the way.
 */
export function importWorkbookFile(model: CellsModel, text: string, way: WorkbookImportWay): void {
  if (model.readOnly) throw new Error('This workbook is read-only: make a copy to import into it.');
  const file = readWorkbookFile(text);
  if (way === 'sheet' && file.kind !== 'sheet')
    throw new Error(
      `This file is a whole workbook (${file.workbook.sheets.length} sheet${
        file.workbook.sheets.length === 1 ? '' : 's'
      }), not a one-sheet export: import it, or add its sheets.`,
    );
  if (way !== 'sheet' && file.kind !== 'workbook')
    throw new Error(
      `This file is one sheet ('${file.workbook.sheets[0].name}'), not a workbook: add it as a sheet.`,
    );
  model.replaceData(
    way === 'replace' ? file.workbook : appendSheets(model.toJSON(), file.workbook),
  );
}
