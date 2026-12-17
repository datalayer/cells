/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The toolbar's icons that octicons do not have: alignment, wrap, borders,
 * underline, the number formats, merge, freeze, rows and columns. Drawn on a
 * 16×16 box in the current colour, with the props Primer hands an icon.
 *
 * @module chrome/icons
 */

import type { Icon } from '@primer/octicons-react';
import type { ReactNode } from 'react';

type GlyphProps = {
  size?: number | string;
  className?: string;
  'aria-label'?: string;
  fill?: string;
};

/** An icon from what is drawn in its 16×16 box. */
function glyph(name: string, drawn: ReactNode): Icon {
  const Glyph = ({
    size = 16,
    className,
    'aria-label': label,
    fill = 'currentColor',
  }: GlyphProps) => (
    <svg
      viewBox="0 0 16 16"
      width={typeof size === 'number' ? size : 16}
      height={typeof size === 'number' ? size : 16}
      className={className}
      fill={fill}
      stroke="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-cells-icon={name}
      style={{ display: 'inline-block', verticalAlign: 'text-bottom', overflow: 'visible' }}
    >
      {drawn}
    </svg>
  );
  Glyph.displayName = `CellsIcon(${name})`;
  return Glyph as unknown as Icon;
}

const line = (x: number, y: number, width: number) => (
  <rect key={`${x}-${y}`} x={x} y={y} width={width} height={1.5} rx={0.75} />
);
const frame = (
  <rect
    x={2}
    y={2}
    width={12}
    height={12}
    rx={1}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
  />
);
const letters = (text: string, size = 10) => (
  <text x={8} y={12} textAnchor="middle" fontSize={size} fontWeight={700} fontFamily="inherit">
    {text}
  </text>
);

/**
 * Digits as strokes, each 3 wide and 6.5 tall. Never as text: a button's
 * visible text must be in its name, and "123" is not in "General format".
 */
const DIGITS: Record<string, string> = {
  '0': 'M0 1.5a1.5 1.5 0 0 1 3 0v3.5a1.5 1.5 0 0 1-3 0Z',
  '1': 'M.3 1.3 1.8 0v6.5',
  '2': 'M0 1.5a1.5 1.5 0 0 1 3 0C3 3 0 4.5 0 6.5h3',
  '3': 'M0 .4h3L1.4 2.8A1.8 1.8 0 1 1 0 5.8',
  '.': 'M.2 6.4h.1',
};
const digits = (said: string, x: number, advance = 4.4) => (
  <g
    fill="none"
    stroke="currentColor"
    strokeWidth={1.3}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {[...said].map((digit, i) => (
      <path
        key={i}
        // A point takes half a digit's room.
        transform={`translate(${x + i * advance - (said[0] === '.' && i > 0 ? advance / 2 : 0)} 4.75)`}
        d={DIGITS[digit]}
      />
    ))}
  </g>
);

export const AlignLeftIcon = glyph('align-left', [
  line(2, 3, 12),
  line(2, 6, 7),
  line(2, 9, 12),
  line(2, 12, 7),
]);
export const AlignCenterIcon = glyph('align-center', [
  line(2, 3, 12),
  line(4.5, 6, 7),
  line(2, 9, 12),
  line(4.5, 12, 7),
]);
export const AlignRightIcon = glyph('align-right', [
  line(2, 3, 12),
  line(7, 6, 7),
  line(2, 9, 12),
  line(7, 12, 7),
]);
export const WrapIcon = glyph(
  'wrap',
  <>
    {line(2, 3, 12)}
    <path
      d="M2 7.25h9a2.25 2.25 0 0 1 0 4.5H8.5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
    />
    <path
      d="M9.75 9.5 7.5 11.75 9.75 14"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {line(2, 11, 3.5)}
  </>,
);
export const UnderlineIcon = glyph(
  'underline',
  <>
    <path
      d="M4.5 2.5v5a3.5 3.5 0 0 0 7 0v-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
    />
    {line(3.5, 13, 9)}
  </>,
);
export const BorderAllIcon = glyph(
  'border-all',
  <>
    {frame}
    <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth={1.5} />
  </>,
);
export const BorderNoneIcon = glyph(
  'border-none',
  <rect
    x={2}
    y={2}
    width={12}
    height={12}
    rx={1}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.2}
    strokeDasharray="1.5 2"
  />,
);
export const ClearFormattingIcon = glyph(
  'clear-formatting',
  <>
    <path
      d="M4 3h8M8 3 6.5 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
    />
    <path
      d="m10 10 4 4m0-4-4 4"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
    />
  </>,
);
export const CurrencyIcon = glyph('currency', letters('$', 12));
export const PercentIcon = glyph('percent', letters('%', 11));
export const GeneralFormatIcon = glyph('general', digits('123', 2));
export const MoreDecimalsIcon = glyph('more-decimals', digits('.00', 2.6));
export const FewerDecimalsIcon = glyph('fewer-decimals', digits('.0', 4.8));
export const MergeIcon = glyph(
  'merge',
  <>
    {frame}
    <path
      d="M4.5 8h7M6.5 6 4.5 8l2 2M9.5 6l2 2-2 2"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </>,
);
export const UnmergeIcon = glyph(
  'unmerge',
  <>
    {frame}
    <path d="M8 2v12" stroke="currentColor" strokeWidth={1.2} strokeDasharray="1.5 1.5" />
  </>,
);
export const FreezeIcon = glyph(
  'freeze',
  <>
    {frame}
    <rect x={2} y={2} width={12} height={4} opacity={0.45} />
    <rect x={2} y={2} width={4} height={12} opacity={0.45} />
  </>,
);
export const UnfreezeIcon = glyph(
  'unfreeze',
  <>
    {frame}
    <path d="M2 6h12M6 2v12" stroke="currentColor" strokeWidth={1} strokeDasharray="1.5 1.5" />
  </>,
);
export const InsertRowIcon = glyph(
  'insert-row',
  <>
    <rect
      x={2}
      y={2}
      width={12}
      height={5}
      rx={1}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
    <path d="M8 9.5v5M5.5 12h5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  </>,
);
export const InsertColumnIcon = glyph(
  'insert-column',
  <>
    <rect
      x={2}
      y={2}
      width={5}
      height={12}
      rx={1}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
    <path d="M9.5 8h5M12 5.5v5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  </>,
);
export const DeleteRowIcon = glyph(
  'delete-row',
  <>
    <rect
      x={2}
      y={2}
      width={12}
      height={5}
      rx={1}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
    <path d="M5.5 12h5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  </>,
);
export const DeleteColumnIcon = glyph(
  'delete-column',
  <>
    <rect
      x={2}
      y={2}
      width={5}
      height={12}
      rx={1}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
    />
    <path d="M9.5 8h5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  </>,
);
export const TextColorIcon = glyph(
  'text-color',
  <path
    d="M4 12 8 2.5 12 12M5.5 8.75h5"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
  />,
);
export const FillColorIcon = glyph(
  'fill-color',
  <path d="M7 2 2.5 6.5a1.5 1.5 0 0 0 0 2.1l3 3a1.5 1.5 0 0 0 2.1 0L12 7.2 7 2Zm6 7.5s-1.5 1.8-1.5 2.8a1.5 1.5 0 0 0 3 0c0-1-1.5-2.8-1.5-2.8Z" />,
);
export const FunctionIcon = glyph('function', letters('Σ', 13));
