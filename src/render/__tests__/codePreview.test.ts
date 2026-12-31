/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import { describe, expect, it } from 'vitest';
import { firstOutputLine, firstPicture } from '../../builtins/cellTypes.js';
import type { CodeOutput } from '../../core/code.js';

/** What a code cell shows of its outputs in the grid: a picture's thumbnail, else a line of text. */
describe("a code cell's preview in the grid", () => {
  const display = (data: Record<string, unknown>): CodeOutput =>
    ({ output_type: 'display_data', data, metadata: {} }) as CodeOutput;
  const SVG = "<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/>";

  it('takes the PNG first, else the SVG, of a display', () => {
    expect(firstPicture([display({ 'image/svg+xml': SVG, 'image/png': 'AA\nBB' })])).toEqual({
      mime: 'image/png',
      data: 'AABB',
    });
    expect(
      firstPicture([
        display({ 'text/plain': '<IPython.core.display.SVG object>', 'image/svg+xml': SVG }),
      ]),
    ).toEqual({ mime: 'image/svg+xml', data: SVG });
    expect(firstPicture([display({ 'image/svg+xml': ['<svg ', "xmlns='x'/>"] })])).toEqual({
      mime: 'image/svg+xml',
      data: "<svg xmlns='x'/>",
    });
    expect(firstPicture([display({ 'text/html': '<table></table>' })])).toBeUndefined();
    expect(
      firstPicture([{ output_type: 'stream', name: 'stdout', text: '<svg/>' } as CodeOutput]),
    ).toBeUndefined();
  });

  it("does not show the bare name of a displayed object as the output's text", () => {
    expect(
      firstOutputLine([
        display({
          'text/plain': '<IPython.core.display.HTML object>',
          'text/html': '<table></table>',
        }),
      ]),
    ).toBeUndefined();
    expect(
      firstOutputLine([display({ 'text/plain': '<Figure object at 0x7f3a2c>' })]),
    ).toBeUndefined();
    // A text that says something stays, and so does a stream that prints such a name.
    expect(firstOutputLine([display({ 'text/plain': '   Month  Units' })])).toBe('Month  Units');
    expect(
      firstOutputLine([
        { output_type: 'stream', name: 'stdout', text: '<a.B object>\n' } as CodeOutput,
      ]),
    ).toBe('<a.B object>');
    expect(
      firstOutputLine([
        display({ 'text/plain': '<x.Y object>' }),
        { output_type: 'stream', name: 'stdout', text: 'done\n' } as CodeOutput,
      ]),
    ).toBe('done');
  });
});
