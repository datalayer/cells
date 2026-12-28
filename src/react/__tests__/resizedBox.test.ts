/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

import { describe, expect, it } from 'vitest';
import { resizedBox, RESIZE_EDGES } from '../CodeLayer.js';

const FROM = { width: 560, height: 300, dx: 0, dy: 0 };
const MIN = { width: 320, height: 160 };

describe('a box resized by its borders and corners', () => {
  it('has a grip on each of its four edges and four corners', () => {
    expect([...RESIZE_EDGES].sort()).toEqual(['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w']);
  });

  it('grows by its right and bottom edges without moving', () => {
    expect(resizedBox(FROM, 'e', 40, 99, MIN)).toEqual({ width: 600, height: 300, dx: 0, dy: 0 });
    expect(resizedBox(FROM, 's', 99, 50, MIN)).toEqual({ width: 560, height: 350, dx: 0, dy: 0 });
    expect(resizedBox(FROM, 'se', 40, 50, MIN)).toEqual({ width: 600, height: 350, dx: 0, dy: 0 });
  });

  it('keeps its opposite edge in place when resized by its left or top', () => {
    expect(resizedBox(FROM, 'w', -40, 0, MIN)).toEqual({ width: 600, height: 300, dx: -40, dy: 0 });
    expect(resizedBox(FROM, 'n', 0, 30, MIN)).toEqual({ width: 560, height: 270, dx: 0, dy: 30 });
    expect(resizedBox(FROM, 'nw', 20, -10, MIN)).toEqual({
      width: 540,
      height: 310,
      dx: 20,
      dy: -10,
    });
    expect(resizedBox(FROM, 'ne', 20, -10, MIN)).toEqual({
      width: 580,
      height: 310,
      dx: 0,
      dy: -10,
    });
    expect(resizedBox(FROM, 'sw', 20, 10, MIN)).toEqual({ width: 540, height: 310, dx: 20, dy: 0 });
  });

  it('is never smaller than its least size, and stops moving once there', () => {
    expect(resizedBox(FROM, 'e', -900, 0, MIN)).toEqual({ width: 320, height: 300, dx: 0, dy: 0 });
    expect(resizedBox(FROM, 'w', 900, 0, MIN)).toEqual({ width: 320, height: 300, dx: 240, dy: 0 });
    expect(resizedBox(FROM, 'n', 0, 900, MIN)).toEqual({ width: 560, height: 160, dx: 0, dy: 140 });
  });
});
