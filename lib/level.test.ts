import { expect, test } from 'vitest';
import { level } from './level';

/** What pictures of a wall of w by h cells show: each from one column to another, that much lighter than it is. */
const wall = (x: number, y: number) => 120 + x * 0.6 + (y > 10 ? 8 : 0);
const seen = (w: number, h: number, from: number, to: number, by: number) => { const s = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = from; x < to; x++) s.set([wall(x, y) + by, wall(x, y) + by, wall(x, y) + by, 1], (y * w + x) * 4); return s; };

test('two pictures of a wall that were lit differently come out as one wall, whether they lap over each other or only meet', () => {
  for (const [a, b] of [[60, 40], [50, 50]]) {
    const w = 100, h = 20, out = level({ w, h, seen: [seen(w, h, 0, a, -15), seen(w, h, b, w, 15)] })!, at = (x: number, y: number) => out[(y * w + x) * 3];
    for (let x = 1; x < w; x++) expect(Math.abs(at(x, 5) - at(x - 1, 5)), `from ${x - 1} to ${x}`).toBeLessThan(2.2); // it was a step of 30
    expect(at(30, 15) - at(30, 5)).toBeGreaterThan(6); // what is in the picture stays
    expect(Math.abs(at(50, 5) - wall(50, 5))).toBeLessThan(12);
  }
});
test('what no picture saw goes on from what is round it', () => {
  const w = 40, h = 12, s = seen(w, h, 0, w, 0);
  for (let y = 3; y < 9; y++) for (let x = 15; x < 25; x++) s.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 4);
  const out = level({ w, h, seen: [s] })!;
  expect(Math.abs(out[(6 * w + 20) * 3] - wall(20, 6))).toBeLessThan(4);
});
test('one picture stays as it is, and none is nothing', () => {
  for (const [w, h] of [[30, 20], [7, 5], [4, 3], [1, 9]]) { // small ones too
    const out = level({ w, h, seen: [seen(w, h, 0, w, 0)] })!;
    for (const [x, y] of [[0, 0], [w >> 1, h >> 1], [w - 1, h - 1]]) expect(Math.abs(out[(y * w + x) * 3] - wall(x, y))).toBeLessThan(0.5);
  }
  expect(level({ w: 4, h: 4, seen: [new Float32Array(64)] })).toBeNull();
});
test('a step that is steeper than light can be is taken out, a gentle one stays', () => {
  const w = 60, h = 12, s = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = x * 0.01 + (x >= 30 ? 1 : 0); s.set([v, v, v, 1], (y * w + x) * 4); } // the shadow of something that was painted there
  const at = (o: Float32Array, x: number) => o[(6 * w + x) * 3], all = level({ w, h, seen: [s] })!, calm = level({ w, h, seen: [s] }, 0.06)!;
  expect(at(all, 45) - at(all, 15)).toBeGreaterThan(1.2);
  expect(at(calm, 45) - at(calm, 15)).toBeLessThan(at(all, 45) - at(all, 15) - 0.3); expect(at(calm, 25) - at(calm, 5)).toBeGreaterThan(0.1);
});
