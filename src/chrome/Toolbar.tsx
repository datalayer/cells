/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The toolbar: the Reactor commands that plugins contribute to
 * `datalayer.cells.toolbarItem`, in their groups and `order`, as Primer
 * buttons. One tab stop, the arrow keys move between the buttons (the WAI-ARIA
 * toolbar pattern); each button is named by its command and its shortcut, and
 * the text-style and alignment buttons say whether the active cell has the
 * style. Every built-in command has an icon; a plugin's command without one
 * shows its name.
 *
 * After the commands come three menus of the toolbar's own: the text colour
 * and the fill of the selection, and the functions most used (SUM, AVERAGE…),
 * which start a formula in the active cell. Then the chart picker.
 *
 * @module chrome/Toolbar
 */

import { formatKeybinding, type ReactorCommand } from '@datalayer/reactor';
import {
  BoldIcon,
  CalendarIcon,
  type Icon,
  ItalicIcon,
  LockIcon,
  NumberIcon,
  RedoIcon,
  SortAscIcon,
  SortDescIcon,
  StrikethroughIcon,
  TableIcon,
  UndoIcon,
  UnlockIcon,
} from '@primer/octicons-react';
import { ActionList, ActionMenu, Button, IconButton, ThemeProvider } from '@primer/react';
import { type KeyboardEvent, useCallback, useRef, useState } from 'react';
import { styleSelection } from '../builtins/editing.js';
import { CellsToolbarItems } from '../points/index.js';
import { ChartTypePicker } from './ChartTypePicker.js';
import { CollaborationStatus } from './CollaborationStatus.js';
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BorderAllIcon,
  BorderNoneIcon,
  ClearFormattingIcon,
  CurrencyIcon,
  DeleteColumnIcon,
  DeleteRowIcon,
  FewerDecimalsIcon,
  FillColorIcon,
  FreezeIcon,
  FunctionIcon,
  GeneralFormatIcon,
  InsertColumnIcon,
  InsertRowIcon,
  MergeIcon,
  MoreDecimalsIcon,
  PercentIcon,
  TextColorIcon,
  UnderlineIcon,
  UnfreezeIcon,
  UnmergeIcon,
  WrapIcon,
} from './icons.js';
import type { Style } from '../core/styles.js';
import {
  useCells,
  useCellsCommands,
  useContributions,
  useSelection,
  useStyle,
} from '../react/hooks.js';
import { columnLetters } from '../core/zone.js';

/** The octicons a command may name, by name. */
const ICONS: Record<string, Icon> = {
  bold: BoldIcon,
  italic: ItalicIcon,
  strikethrough: StrikethroughIcon,
  undo: UndoIcon,
  redo: RedoIcon,
  'sort-asc': SortAscIcon,
  'sort-desc': SortDescIcon,
  number: NumberIcon,
  calendar: CalendarIcon,
  table: TableIcon,
  lock: LockIcon,
  unlock: UnlockIcon,
};

/** The icons of the built-in commands that name no octicon, by command. */
const COMMAND_ICONS: Record<string, Icon> = {
  'cells.underline': UnderlineIcon,
  'cells.formatCurrency': CurrencyIcon,
  'cells.formatPercent': PercentIcon,
  'cells.formatGeneral': GeneralFormatIcon,
  'cells.moreDecimals': MoreDecimalsIcon,
  'cells.fewerDecimals': FewerDecimalsIcon,
  'cells.alignLeft': AlignLeftIcon,
  'cells.alignCenter': AlignCenterIcon,
  'cells.alignRight': AlignRightIcon,
  'cells.wrapText': WrapIcon,
  'cells.borderAll': BorderAllIcon,
  'cells.borderNone': BorderNoneIcon,
  'cells.clearFormatting': ClearFormattingIcon,
  'cells.merge': MergeIcon,
  'cells.unmerge': UnmergeIcon,
  'cells.freezeHere': FreezeIcon,
  'cells.unfreeze': UnfreezeIcon,
  'cells.insertRowsBelow': InsertRowIcon,
  'cells.insertColumnsRight': InsertColumnIcon,
  'cells.deleteRows': DeleteRowIcon,
  'cells.deleteColumns': DeleteColumnIcon,
};

/** The commands whose button is pressed when the active cell has a style: the flag, or the value it sets. */
const PRESSED: Record<string, (style: Style) => boolean> = {
  'cells.bold': (s) => s.bold === true,
  'cells.italic': (s) => s.italic === true,
  'cells.underline': (s) => s.underline === true,
  'cells.strikethrough': (s) => s.strike === true,
  'cells.wrapText': (s) => s.wrap === true,
  'cells.alignLeft': (s) => s.align === 'left',
  'cells.alignCenter': (s) => s.align === 'center',
  'cells.alignRight': (s) => s.align === 'right',
};

/** The colours the text-colour and fill menus offer, by name: readable on a light and on a dark sheet. */
export const TOOLBAR_COLORS: readonly (readonly [name: string, color: string])[] = [
  ['Red', '#cf222e'],
  ['Orange', '#bc4c00'],
  ['Yellow', '#bf8700'],
  ['Green', '#1a7f37'],
  ['Blue', '#0969da'],
  ['Purple', '#8250df'],
  ['Pink', '#bf3989'],
  ['Grey', '#6e7781'],
];

/** The fills the fill menu offers: the same hues, light enough to keep the text readable. */
export const TOOLBAR_FILLS: readonly (readonly [name: string, color: string])[] = [
  ['Red', '#ffebe9'],
  ['Orange', '#fff1e5'],
  ['Yellow', '#fff8c5'],
  ['Green', '#dafbe1'],
  ['Blue', '#ddf4ff'],
  ['Purple', '#fbefff'],
  ['Pink', '#ffeff7'],
  ['Grey', '#eaeef2'],
];

/** The functions the functions menu starts a formula with, and what each does. */
export const TOOLBAR_FUNCTIONS: readonly (readonly [name: string, does: string])[] = [
  ['SUM', 'Add the numbers'],
  ['AVERAGE', 'Their average'],
  ['COUNT', 'How many numbers'],
  ['MIN', 'The smallest'],
  ['MAX', 'The largest'],
  ['IF', 'One value or another'],
];

/** The props of `<Toolbar>`: `charts={false}` leaves the chart picker out. */
export interface ToolbarProps {
  readonly 'aria-label'?: string;
  /** Told when a command fails, with its message (the grid announces it too). */
  readonly onError?: (message: string) => void;
  /** The *Insert chart* picker at the end of the toolbar; on by default. */
  readonly charts?: boolean;
  /** The text-colour and fill menus; on by default. */
  readonly colors?: boolean;
  /** The functions menu; on by default. */
  readonly functions?: boolean;
  /** The collaborators and the room's state at the end of the toolbar, when the model is in a room; on by default. */
  readonly collaboration?: boolean;
}

/** A swatch of a colour, or of none (a struck-through box). */
function Swatch({ color }: { color: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block',
        width: 14,
        height: 14,
        borderRadius: 3,
        border: '1px solid var(--borderColor-default, #d0d7de)',
        background:
          color ??
          'linear-gradient(to top right, transparent 46%, #cf222e 46% 54%, transparent 54%)',
      }}
    />
  );
}

/** A menu setting one colour property of the selection: the text colour, or the fill. */
function ColorMenu(props: {
  readonly property: 'color' | 'fill';
  readonly label: string;
  readonly none: string;
  readonly icon: Icon;
  readonly choices: readonly (readonly [string, string])[];
  readonly current: string | undefined;
  readonly onError?: (message: string) => void;
}) {
  const model = useCells();
  const set = (color: string | undefined) => {
    try {
      // No colour takes the property away: the theme's text colour, and no fill.
      styleSelection(model, props.label, { [props.property]: color });
    } catch (error) {
      props.onError?.((error as Error).message);
    }
  };
  return (
    <ThemeProvider>
      <ActionMenu>
        <ActionMenu.Anchor>
          <IconButton
            icon={props.icon}
            aria-label={props.label}
            size="small"
            variant="invisible"
            disabled={model.readOnly}
            data-cells-color-menu={props.property}
            style={props.current ? { boxShadow: `inset 0 -3px 0 ${props.current}` } : undefined}
          />
        </ActionMenu.Anchor>
        <ActionMenu.Overlay width="small">
          <ActionList selectionVariant="single" aria-label={props.label}>
            <ActionList.Item
              selected={!props.current}
              onSelect={() => set(undefined)}
              data-color=""
            >
              <ActionList.LeadingVisual>
                <Swatch color={undefined} />
              </ActionList.LeadingVisual>
              {props.none}
            </ActionList.Item>
            {props.choices.map(([name, color]) => (
              <ActionList.Item
                key={color}
                selected={props.current?.toLowerCase() === color}
                onSelect={() => set(color)}
                data-color={color}
              >
                <ActionList.LeadingVisual>
                  <Swatch color={color} />
                </ActionList.LeadingVisual>
                {name}
              </ActionList.Item>
            ))}
          </ActionList>
        </ActionMenu.Overlay>
      </ActionMenu>
    </ThemeProvider>
  );
}

/** The functions menu: a function chosen starts `=NAME(` in the active cell, for its arguments to be typed or picked. */
function FunctionMenu() {
  const model = useCells();
  return (
    <ThemeProvider>
      <ActionMenu>
        <ActionMenu.Anchor>
          <IconButton
            icon={FunctionIcon}
            aria-label="Insert a function"
            size="small"
            variant="invisible"
            disabled={model.readOnly}
            data-cells-function-menu=""
          />
        </ActionMenu.Anchor>
        <ActionMenu.Overlay width="small">
          <ActionList aria-label="Functions">
            {TOOLBAR_FUNCTIONS.map(([name, does]) => (
              <ActionList.Item
                key={name}
                onSelect={() => model.startEdit(undefined, `=${name}(`)}
                data-function={name}
              >
                {name}
                <ActionList.Description variant="block">{does}</ActionList.Description>
              </ActionList.Item>
            ))}
          </ActionList>
        </ActionMenu.Overlay>
      </ActionMenu>
    </ThemeProvider>
  );
}

/** The toolbar: the commands plugins contribute to `datalayer.cells.toolbarItem`, in their groups, as one tab stop. */
export function Toolbar(props: ToolbarProps) {
  const model = useCells();
  const items = useContributions(CellsToolbarItems);
  const commands = useCellsCommands() as readonly ReactorCommand<unknown, unknown>[];
  const selection = useSelection();
  const active = `${columnLetters(selection.active.col)}${selection.active.row + 1}`;
  const { style } = useStyle(
    `'${model.sheet(selection.sheet).name.replace(/'/g, "''")}'!${active}`,
  );
  const [focused, setFocused] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const byId = new Map(commands.map((c) => [c.id, c]));
  // Items naming a command no plugin provides are left out: their plugin is off.
  const shown = items.filter((i) => byId.has(i.value.command));
  const groups: (typeof shown)[] = [];
  for (const item of shown) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last[0].value.group === item.value.group) last.push(item);
    else groups.push([item]);
  }

  const run = useCallback(
    (id: string) => {
      model.reactor
        .executeCommand(id, { model })
        .catch((error: Error) => props.onError?.(error.message));
    },
    [model, props],
  );

  const onKeyDown = (e: KeyboardEvent) => {
    const n = shown.length;
    if (n === 0) return;
    const next =
      e.key === 'ArrowRight'
        ? (focused + 1) % n
        : e.key === 'ArrowLeft'
          ? (focused + n - 1) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : undefined;
    if (next === undefined) return;
    e.preventDefault();
    setFocused(next);
    buttons.current[next]?.focus();
  };

  let index = -1;
  return (
    <div
      role="toolbar"
      aria-label={props['aria-label'] ?? 'Spreadsheet toolbar'}
      onKeyDown={onKeyDown}
      data-cells-toolbar=""
      style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', padding: 4 }}
    >
      {groups.map((group, g) => (
        <div
          key={g}
          role="group"
          aria-label={group[0].value.group}
          style={{
            display: 'flex',
            gap: 2,
            paddingInlineEnd: 4,
            borderInlineEnd:
              g < groups.length - 1 ? '1px solid var(--borderColor-muted, #d0d7de)' : undefined,
          }}
        >
          {group.map((item) => {
            index += 1;
            const i = index;
            const command = byId.get(item.value.command)!;
            const binding = typeof command.keybinding === 'string' ? command.keybinding : undefined;
            const label = binding ? `${command.name} (${formatKeybinding(binding)})` : command.name;
            const icon =
              COMMAND_ICONS[command.id] ??
              (typeof command.octicon === 'string' ? ICONS[command.octicon] : undefined);
            const pressed = PRESSED[command.id];
            const common = {
              ref: (el: HTMLButtonElement | null) => {
                buttons.current[i] = el;
              },
              tabIndex: i === focused ? 0 : -1,
              onFocus: () => setFocused(i),
              onClick: () => run(command.id),
              'aria-pressed': pressed === undefined ? undefined : pressed(style),
              'data-command': command.id,
            };
            return icon !== undefined ? (
              <IconButton
                key={item.id}
                {...common}
                icon={icon}
                aria-label={label}
                size="small"
                variant="invisible"
              />
            ) : (
              <Button key={item.id} {...common} aria-label={label} size="small" variant="invisible">
                {command.name}
              </Button>
            );
          })}
        </div>
      ))}
      {props.colors !== false && (
        <div
          role="group"
          aria-label="colours"
          data-cells-toolbar-group="colours"
          style={{ display: 'flex', gap: 2 }}
        >
          <ColorMenu
            property="color"
            label="Text colour"
            none="Default"
            icon={TextColorIcon}
            choices={TOOLBAR_COLORS}
            current={style.color || undefined}
            onError={props.onError}
          />
          <ColorMenu
            property="fill"
            label="Fill colour"
            none="No fill"
            icon={FillColorIcon}
            choices={TOOLBAR_FILLS}
            current={style.fill || undefined}
            onError={props.onError}
          />
        </div>
      )}
      {props.functions !== false && (
        <div role="group" aria-label="functions" data-cells-toolbar-group="functions">
          <FunctionMenu />
        </div>
      )}
      {props.charts !== false && (
        <div role="group" aria-label="charts" data-cells-toolbar-group="charts">
          <ChartTypePicker onError={props.onError} />
        </div>
      )}
      {props.collaboration !== false && <CollaborationStatus />}
    </div>
  );
}
