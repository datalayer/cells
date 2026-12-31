/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The built-in cell types, contributed through `datalayer.cells.cellType` as
 * any plugin would (§3.11): a checkbox (Space or a click toggles it), a link
 * (Enter or a click opens it) and a progress bar (its fraction typed). A cell
 * takes one through its style: `{ type: 'checkbox' }`.
 *
 * @module builtins/cellTypes
 */

import { contribution, definePlugin } from '@datalayer/reactor';
import {
  type CellActivation,
  type CellRect,
  CellsCellTypes,
  type CellType,
  type CellTypeCell,
} from '../points/index.js';
import type { CellsModel } from '../core/model.js';
import type { CodeOutput } from '../core/code.js';
import { display } from '../render/numberFormat.js';
import type { Style } from '../core/styles.js';
import { type CellValue, isCellError } from '../core/values.js';
import type { CellsTheme } from '../render/theme.js';

/** The name of `CellsCellTypesPlugin`, for `usePlugin` and `reactor.disable`. */
export const CELLS_CELL_TYPES_PLUGIN = '@datalayer/cells-cell-types';

const PADDING = 3;

function font(style: Style, theme: CellsTheme, zoom: number): string {
  const size = (style.size ?? theme.fontSize) * zoom;
  return `${style.italic ? 'italic ' : ''}${style.bold ? 'bold ' : ''}${size}px ${style.font ?? theme.fontFamily}`;
}

/** The text a value shows, as the grid would show it unformatted. */
function textOf(value: CellValue): string {
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (isCellError(value)) return value.error;
  return String(value);
}

function drawPlainText(
  ctx: CanvasRenderingContext2D,
  rect: CellRect,
  text: string,
  style: Style,
  theme: CellsTheme,
  color: string,
  align: 'left' | 'center' | 'right',
): { x: number; width: number; baseline: number } {
  ctx.font = font(style, theme, rect.zoom);
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width;
  const pad = PADDING * rect.zoom;
  const x =
    align === 'right'
      ? rect.x + rect.width - pad - w
      : align === 'center'
        ? rect.x + (rect.width - w) / 2
        : rect.x + pad;
  const baseline = rect.y + rect.height / 2;
  ctx.fillText(text, x, baseline);
  return { x, width: w, baseline };
}

// ------------------------------------------------------------------ checkbox

/** A checkbox is checked for `true` and for a number other than 0; anything else is unchecked. */
export function isChecked(value: CellValue): boolean {
  return value === true || (typeof value === 'number' && value !== 0);
}

/** The checkbox's square inside a cell: centred unless the style aligns it, at most 14 px at zoom 1. */
export function checkboxBox(
  rect: { width: number; height: number; zoom: number },
  align?: Style['align'],
): { x: number; y: number; size: number } {
  const size = Math.max(6, Math.min(14 * rect.zoom, rect.height - 6 * rect.zoom));
  const pad = PADDING * rect.zoom;
  const x =
    align === 'left' ? pad : align === 'right' ? rect.width - pad - size : (rect.width - size) / 2;
  return { x, y: (rect.height - size) / 2, size };
}

export const checkbox: CellType = {
  id: 'checkbox',
  activateOn: [' '],
  render(ctx, rect, value, style, theme) {
    const box = checkboxBox(rect, style.align);
    const x = rect.x + box.x;
    const y = rect.y + box.y;
    const checked = isChecked(value);
    const accent = theme.forcedColors ? theme.text : theme.activeCellBorder;
    ctx.lineWidth = Math.max(1, rect.zoom);
    if (checked) {
      ctx.fillStyle = accent;
      ctx.fillRect(x, y, box.size, box.size);
      ctx.strokeStyle = theme.forcedColors ? theme.background : '#ffffff';
      ctx.lineWidth = Math.max(1.5, 2 * rect.zoom);
      ctx.beginPath();
      ctx.moveTo(x + box.size * 0.22, y + box.size * 0.52);
      ctx.lineTo(x + box.size * 0.42, y + box.size * 0.74);
      ctx.lineTo(x + box.size * 0.78, y + box.size * 0.3);
      ctx.stroke();
    } else {
      ctx.strokeStyle = theme.forcedColors ? theme.text : (style.color ?? theme.textMuted);
      ctx.strokeRect(x + 0.5, y + 0.5, box.size - 1, box.size - 1);
    }
    if (isCellError(value)) {
      ctx.fillStyle = theme.errorText;
      ctx.font = `${Math.max(8, theme.headerFontSize - 2) * rect.zoom}px ${theme.fontFamily}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(value.error, x + box.size + 4 * rect.zoom, rect.y + rect.height / 2);
    }
  },
  measure: (_value, _style, _text) => 24,
  hitTest(point, rect) {
    const box = checkboxBox({ ...rect, zoom: 1 });
    const slack = 4;
    return (
      point.x >= box.x - slack &&
      point.x <= box.x + box.size + slack &&
      point.y >= box.y - slack &&
      point.y <= box.y + box.size + slack
    );
  },
  activate(cell, value): CellActivation {
    return {
      command: {
        type: 'SET_CELLS',
        sheet: cell.sheet,
        at: { row: cell.row, col: cell.col },
        cells: [[!isChecked(value)]],
      },
    };
  },
  accessibleName: (value) => (isChecked(value) ? 'checked' : 'not checked'),
};

// ---------------------------------------------------------------------- link

/** The URL a link cell opens: `http(s)://` and `mailto:` as they are, `www.` under https; anything else opens nothing. */
export function linkHref(value: CellValue): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (/^(https?:\/\/|mailto:)/i.test(text)) return text;
  if (/^www\.[^\s/]+\.[^\s]+$/i.test(text)) return `https://${text}`;
  return undefined;
}

export const link: CellType = {
  id: 'link',
  activateOn: ['Enter'],
  render(ctx, rect, value, style, theme) {
    const text = textOf(value);
    if (text === '') return;
    const color = isCellError(value) ? theme.errorText : (style.color ?? theme.linkText);
    const drawn = drawPlainText(ctx, rect, text, style, theme, color, style.align ?? 'left');
    if (linkHref(value) !== undefined && !style.strike) {
      const size = (style.size ?? theme.fontSize) * rect.zoom;
      ctx.fillRect(drawn.x, drawn.baseline + size * 0.45, drawn.width, Math.max(1, rect.zoom));
    }
  },
  measure: (value, _style, text) => text(textOf(value)) + 2 * PADDING,
  activate(_cell, value): CellActivation {
    const href = linkHref(value);
    return href === undefined ? undefined : { open: href };
  },
  accessibleName: (value) => {
    const text = textOf(value);
    if (text === '') return '';
    return linkHref(value) === undefined ? text : `${text}, link`;
  },
};

// ------------------------------------------------------------------ progress

/** A progress value as a fraction of 1 (a number clamped to 0..1), or `undefined` for anything but a number. */
export function progressOf(value: CellValue): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(1, Math.max(0, value));
}

export const progress: CellType = {
  id: 'progress',
  render(ctx, rect, value, style, theme) {
    const fraction = progressOf(value);
    if (fraction === undefined) {
      const text = textOf(value);
      if (text !== '')
        drawPlainText(
          ctx,
          rect,
          text,
          style,
          theme,
          isCellError(value) ? theme.errorText : (style.color ?? theme.text),
          style.align ?? 'left',
        );
      return;
    }
    const z = rect.zoom;
    const pad = PADDING * z;
    const label = `${Math.round(fraction * 100)}%`;
    ctx.font = `${Math.max(8, theme.headerFontSize - 1) * z}px ${theme.fontFamily}`;
    const labelWidth = ctx.measureText(label).width;
    const barX = rect.x + pad;
    const barWidth = Math.max(0, rect.width - 3 * pad - labelWidth);
    const barHeight = Math.max(4, Math.min(8 * z, rect.height - 2 * pad));
    const barY = rect.y + (rect.height - barHeight) / 2;
    ctx.fillStyle = theme.forcedColors ? theme.background : theme.gridline;
    ctx.fillRect(barX, barY, barWidth, barHeight);
    if (theme.forcedColors) {
      ctx.strokeStyle = theme.text;
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, barY + 0.5, barWidth - 1, barHeight - 1);
    }
    ctx.fillStyle = style.color ?? (theme.forcedColors ? theme.text : theme.activeCellBorder);
    ctx.fillRect(barX, barY, barWidth * fraction, barHeight);
    ctx.fillStyle = theme.textMuted;
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rect.x + rect.width - pad - labelWidth, rect.y + rect.height / 2);
  },
  measure: () => 80,
  accessibleName: (value) => {
    const fraction = progressOf(value);
    return fraction === undefined ? textOf(value) : `${Math.round(fraction * 100)} percent`;
  },
};

// ------------------------------------------------------------------ code

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/** The first line of a source, trimmed. */
export function firstLine(source: string): string {
  return source.trim().split('\n')[0]?.trim() ?? '';
}

/** What a code cell reads as (§3.13): "Code, last run 10:42, result 42" (or not run, running, stale, an error). */
export function codeName(value: CellValue, cell: CellTypeCell | undefined): string {
  const m = cell?.model as CellsModel | undefined;
  const code = m?.code(cell!.sheet, cell!.row, cell!.col);
  const state = m?.codeState(cell!.sheet, cell!.row, cell!.col);
  const parts = ['Code'];
  if (state === 'running') parts.push('running');
  else if (code?.lastRun !== undefined) {
    const t = new Date(code.lastRun);
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    parts.push(`last run ${hh}:${mm}`);
  } else parts.push('not run');
  if (state === 'stale') parts.push('stale');
  if (state !== 'running') {
    if (value !== null)
      parts.push(`result ${isCellError(value) ? value.error : display(value).text}`);
    else if (code !== undefined && code.lastRun === undefined) parts.push(firstLine(code.source));
  }
  return parts.join(', ');
}

/**
 * A code cell (§3.13, C11-02): a badge, then the result as a value would show
 * (or, before its first run, the source's first line in monospace), `#BUSY!`
 * while it runs, and a corner mark when what it reads changed since its run.
 */
/** The decoded images of code outputs, by their PNG bytes (base64) or their SVG markup; `loading` while the browser decodes, `failed` when it could not. */
const thumbnails = new Map<string, CanvasImageSource | 'loading' | 'failed'>();
const THUMBNAILS_CAP = 100;

/** The first PNG of a code cell's outputs, base64, or `undefined`. */
export function firstPng(outputs: readonly CodeOutput[]): string | undefined {
  for (const o of outputs) {
    if (o.output_type !== 'display_data' && o.output_type !== 'execute_result') continue;
    const png = ((o as { data?: Record<string, unknown> }).data ?? {})['image/png'];
    if (typeof png === 'string') return png.replace(/\s+/g, '');
    if (Array.isArray(png)) return png.join('').replace(/\s+/g, '');
  }
  return undefined;
}

/** A picture among a code cell's outputs: what names it in the thumbnails, and what an image loads it from. */
export interface OutputPicture {
  /** `image/png` (base64) or `image/svg+xml` (markup). */
  mime: 'image/png' | 'image/svg+xml';
  /** The PNG's base64, or the SVG's markup. */
  data: string;
}

/**
 * The first picture of a code cell's outputs, or `undefined`: a display's PNG,
 * else its SVG. An SVG is drawn as an image, where a browser runs none of
 * its scripts and loads nothing from it.
 */
export function firstPicture(outputs: readonly CodeOutput[]): OutputPicture | undefined {
  const png = firstPng(outputs);
  if (png !== undefined) return { mime: 'image/png', data: png };
  for (const o of outputs) {
    if (o.output_type !== 'display_data' && o.output_type !== 'execute_result') continue;
    const svg = ((o as { data?: Record<string, unknown> }).data ?? {})['image/svg+xml'];
    if (typeof svg === 'string') return { mime: 'image/svg+xml', data: svg };
    if (Array.isArray(svg)) return { mime: 'image/svg+xml', data: svg.join('') };
  }
  return undefined;
}

/** What Python prints for an object with no text of its own (`<IPython.core.display.HTML object>`): it says nothing of the output. */
const OBJECT_REPR = /^<[\w.]+ object(?: at 0x[0-9a-fA-F]+)?>$/;

/**
 * The first line of the outputs' text, or `undefined`: a stream's, an error's, or a display's `text/plain`,
 * unless that text is only the name of the object displayed.
 */
export function firstOutputLine(outputs: readonly CodeOutput[]): string | undefined {
  for (const o of outputs) {
    let text: unknown;
    if (o.output_type === 'stream') text = (o as { text?: unknown }).text;
    else if (o.output_type === 'error')
      text = `${String(o.ename ?? 'Error')}: ${String(o.evalue ?? '')}`;
    else text = ((o as { data?: Record<string, unknown> }).data ?? {})['text/plain'];
    if (Array.isArray(text)) text = text.join('');
    if (typeof text !== 'string') continue;
    const line = text.split('\n').find((l) => l.trim() !== '');
    if (line === undefined) continue;
    const display = o.output_type === 'display_data' || o.output_type === 'execute_result';
    if (display && OBJECT_REPR.test(line.trim())) continue;
    return line.trim();
  }
  return undefined;
}

/**
 * The thumbnail of an output's picture (a PNG's base64, or an `OutputPicture`):
 * decoded once through the platform's `Image` (the browser's; a test lends
 * `@napi-rs/canvas`'s), the grid repainted when it arrives. `undefined` while
 * it loads or when nothing can decode.
 */
export function thumbnailOf(
  picture: string | OutputPicture,
  repaint: () => void,
): CanvasImageSource | undefined {
  const { mime, data } =
    typeof picture === 'string' ? ({ mime: 'image/png', data: picture } as OutputPicture) : picture;
  const png = mime === 'image/png' ? data : `svg:${data}`;
  const cached = thumbnails.get(png);
  if (cached === 'loading' || cached === 'failed') return undefined;
  if (cached !== undefined) return cached;
  const ImageClass = (globalThis as { Image?: new () => HTMLImageElement }).Image;
  if (ImageClass === undefined) return undefined;
  if (thumbnails.size >= THUMBNAILS_CAP) thumbnails.delete(thumbnails.keys().next().value!);
  thumbnails.set(png, 'loading');
  const image = new ImageClass();
  const done = () => {
    thumbnails.set(png, image.naturalWidth > 0 ? image : 'failed');
    repaint();
  };
  image.onload = done;
  image.onerror = () => {
    thumbnails.set(png, 'failed');
  };
  const bytes = (globalThis as { Buffer?: { from(s: string, e: string): unknown } }).Buffer;
  // Node's canvas takes the bytes and decodes at once; a browser takes the data URL and decodes later.
  (image as { src: unknown }).src =
    bytes !== undefined
      ? bytes.from(data, mime === 'image/png' ? 'base64' : 'utf8')
      : mime === 'image/png'
        ? `data:image/png;base64,${data}`
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
  if (image.complete && image.naturalWidth > 0) {
    thumbnails.set(png, image);
    return image;
  }
  return undefined;
}

export const code: CellType = {
  id: 'code',
  paintsEmpty: true,
  editable: false,
  render(ctx, rect, value, style, theme, cell) {
    const m = cell?.model as CellsModel | undefined;
    const source = cell !== undefined ? m?.code(cell.sheet, cell.row, cell.col) : undefined;
    const state = cell !== undefined ? m?.codeState(cell.sheet, cell.row, cell.col) : undefined;
    const z = rect.zoom;
    const outputs = source?.outputs ?? [];
    // The badge: a small rounded square with a chevron, in the accent colour.
    const size = Math.max(6, Math.min(12 * z, rect.height - 6 * z));
    const bx = rect.x + PADDING * z;
    const by = rect.y + (rect.height - size) / 2;
    ctx.strokeStyle = theme.activeCellBorder;
    ctx.lineWidth = Math.max(1, z);
    ctx.strokeRect(bx + 0.5, by + 0.5, size - 1, size - 1);
    ctx.beginPath();
    ctx.moveTo(bx + size * 0.3, by + size * 0.3);
    ctx.lineTo(bx + size * 0.55, by + size * 0.5);
    ctx.lineTo(bx + size * 0.3, by + size * 0.7);
    ctx.moveTo(bx + size * 0.6, by + size * 0.72);
    ctx.lineTo(bx + size * 0.78, by + size * 0.72);
    ctx.stroke();
    let after = { ...rect, x: bx + size, width: rect.width - (bx + size - rect.x) };
    // A rich output's preview in the cell (§3.13): a picture's thumbnail (PNG, else SVG), scaled to the cell's height.
    const png = state === 'running' ? undefined : firstPicture(outputs);
    if (png !== undefined && m !== undefined) {
      const image = thumbnailOf(png, () => m.repaint());
      if (image !== undefined) {
        const bitmap = image as {
          naturalWidth?: number;
          naturalHeight?: number;
          width: number;
          height: number;
        };
        const iw = bitmap.naturalWidth ?? bitmap.width;
        const ih = bitmap.naturalHeight ?? bitmap.height;
        const th = Math.max(1, rect.height - 2 * z);
        const tw = Math.max(1, Math.min(after.width - PADDING * z, (iw / Math.max(1, ih)) * th));
        ctx.drawImage(image as CanvasImageSource, after.x + PADDING * z, rect.y + z, tw, th);
        after = { ...after, x: after.x + tw + PADDING * z, width: after.width - tw - PADDING * z };
      }
    }
    if (state === 'running') {
      drawPlainText(ctx, after, '#BUSY!', style, theme, theme.errorText, 'right');
      // A dot in the corner in the kernel's state colour, while the cell runs (no query: the model's last word).
      const status = m?.kernelStatus;
      const d = Math.max(3, 4 * z);
      ctx.fillStyle =
        status === 'busy' || status === 'starting' || status === 'restarting'
          ? theme.activeCellBorder
          : status === 'dead' || status === 'terminating'
            ? theme.errorText
            : theme.textMuted;
      ctx.beginPath();
      ctx.arc(rect.x + rect.width - d - 2 * z, rect.y + d + 2 * z, d, 0, Math.PI * 2);
      ctx.fill();
    } else if (value !== null) {
      const shown = display(value, style.format);
      const color = isCellError(value) ? theme.errorText : (style.color ?? theme.text);
      const align =
        style.align ?? (typeof value === 'number' || isCellError(value) ? 'right' : 'left');
      drawPlainText(
        ctx,
        after,
        shown.text,
        style,
        theme,
        color,
        align === 'center' ? 'center' : align,
      );
    } else if (source !== undefined) {
      const mono = { ...style, font: theme.monoFontFamily ?? MONO };
      drawPlainText(ctx, after, firstLine(source.source), mono, theme, theme.textMuted, 'left');
    }
    if (outputs.length > 0 && state !== 'running') {
      // The first line of a text output, muted, after the result, where there is room; and the output glyph.
      const line = png === undefined ? firstOutputLine(outputs) : undefined;
      const shown = value === null ? '' : display(value, style.format).text;
      if (line !== undefined && line !== shown) {
        ctx.font = font(style, theme, z);
        const used = shown === '' ? 0 : ctx.measureText(shown).width + 2 * PADDING * z;
        const room = { ...after, x: after.x + used, width: after.width - used - 10 * z };
        if (room.width > 24 * z) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(room.x, room.y, room.width, room.height);
          ctx.clip();
          drawPlainText(ctx, room, line, style, theme, theme.textMuted, 'left');
          ctx.restore();
        }
      }
      const g = Math.max(4, 6 * z);
      ctx.strokeStyle = theme.textMuted;
      ctx.lineWidth = Math.max(1, z);
      ctx.strokeRect(
        rect.x + rect.width - g - 2 * z + 0.5,
        rect.y + rect.height - g - 2 * z + 0.5,
        g,
        g,
      );
    }
    if (state === 'stale') {
      // The stale mark: a triangle in the top-right corner.
      const t = Math.max(4, 6 * z);
      ctx.fillStyle = theme.textMuted;
      ctx.beginPath();
      ctx.moveTo(rect.x + rect.width - t, rect.y);
      ctx.lineTo(rect.x + rect.width, rect.y);
      ctx.lineTo(rect.x + rect.width, rect.y + t);
      ctx.closePath();
      ctx.fill();
    }
  },
  measure: (value, _style, text) => text(textOf(value)) + 18 + 2 * PADDING,
  accessibleName: (value, _style, cell) => codeName(value, cell),
};

/** The built-in cell types, in the order they are contributed. */
export const CELL_TYPES: readonly CellType[] = [checkbox, link, progress, code];

/** Checkbox, link and progress bar, through the `datalayer.cells.cellType` point. */
export const CellsCellTypesPlugin = definePlugin({
  name: CELLS_CELL_TYPES_PLUGIN,
  displayName: 'Cell types',
  description: 'The built-in cell types: checkbox, link, progress bar and code.',
  octicon: 'checkbox',
  contributes: CELL_TYPES.map((type) =>
    contribution(CellsCellTypes, type, { id: type.id, order: 100 }),
  ),
});
