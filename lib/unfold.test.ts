import { expect, test } from 'vitest';
import { unfold, type Tri } from './unfold';

type P3 = [number, number, number];
const quad = (a: P3, b: P3, c: P3, d: P3, stuff: string): Tri[] => [{ p: [a, b, c], stuff }, { p: [a, c, d], stuff }];
// a floor of 4 by 3 m, a wall along it that goes on past the room, and a board that lies on the wall
const tris = [...quad([0, 0, 0], [4, 0, 0], [4, 0, -3], [0, 0, -3], 'carpet'), ...quad([-5, 0, -3], [9, 0, -3], [9, 2.5, -3], [-5, 2.5, -3], 'plaster'), ...quad([1, 1, -2.997], [2, 1, -2.997], [2, 1.5, -2.997], [1, 1.5, -2.997], 'wood')];
const flat = unfold(tris, [0, 0, -3], [4, 2.5, 0], 256);

test('a room is laid out face by face, cut off at its walls, as large as fits and without one face over another', () => {
  expect(flat.faces).toHaveLength(2); // the board is on the wall's own face
  expect(flat.faces.map((f) => [f.w / flat.fine, f.h / flat.fine].map((v) => Math.round(v * 10) / 10)).sort()).toEqual([[4, 2.5], [4, 3]]);
  const [a, b] = flat.faces; expect(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y).toBe(true);
  for (const f of flat.faces) { expect(f.x + f.w).toBeLessThan(256); expect(f.y + f.h).toBeLessThan(256); }
  expect(flat.fine).toBeGreaterThan(25);
});
test('each point of the room has its own place on the sheet, at the same scale everywhere', () => {
  for (let t = 0; t < flat.faceOf.length; t++) for (const [i, j] of [[0, 1], [1, 2]]) {
    const at = (k: number) => [...flat.position.subarray((t * 3 + k) * 3, (t * 3 + k) * 3 + 3)], on = (k: number) => [...flat.uv.subarray((t * 3 + k) * 2, (t * 3 + k) * 2 + 2)];
    const long = Math.hypot(...at(i).map((v, c) => v - at(j)[c])), wide = Math.hypot(...on(i).map((v, c) => v - on(j)[c])) * flat.size;
    expect(Math.abs(wide / flat.fine - long)).toBeLessThan(0.01);
  }
});
test('a row of narrow edges in one plane is known to be narrow, however far it goes, and a wall is known to stand', () => {
  const row = [0.5, 1.5, 2.5].flatMap((x) => quad([x, 0.9, -1], [x + 0.6, 0.9, -1], [x + 0.6, 0.9, -1.05], [x, 0.9, -1.05], 'cloth')), { faces } = unfold([...tris, ...row], [0, 0, -3], [4, 2.5, 0], 256), of = (stuff: string) => faces.find((f) => f.stuff === stuff)!;
  expect(of('cloth').thin).toBeCloseTo(0.05, 2); expect(of('cloth').upright).toBe(false);
  expect(of('plaster').thin).toBeGreaterThan(0.4); expect(of('plaster').upright).toBe(true);
});
test('two things whose edges happen to lie in one plane keep each their own stuff', () => {
  const as = (tris: Tri[]) => tris.map((t) => ({ ...t, how: 'thing' })), { faces } = unfold(as([...quad([0, 0.7, 0], [1, 0.7, 0], [1, 0.7, -1], [0, 0.7, -1], 'cloth'), ...quad([2, 0.7, 0], [3, 0.7, 0], [3, 0.7, -1], [2, 0.7, -1], 'wood')]), [0, 0, -3], [4, 2.5, 0], 256);
  expect(faces.map((f) => f.stuff).sort()).toEqual(['cloth', 'wood']);
});
