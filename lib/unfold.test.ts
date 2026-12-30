import { expect, test } from 'vitest';
import { pack, unfold, type Tri } from './unfold';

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
test('rectangles are packed without one over another, and turned where that saves room', () => {
  const all = Array.from({ length: 60 }, (_, i): [number, number] => [3 + ((i * 7) % 23), 2 + ((i * 11) % 17)]), at = pack(all, 128)!, on = new Uint8Array(128 * 128);
  at.forEach(({ x, y, turned }, i) => { const [w, h] = turned ? [all[i][1], all[i][0]] : all[i]; for (let b = y; b < y + h; b++) for (let a = x; a < x + w; a++) { expect(a < 128 && b < 128).toBe(true); expect(on[b * 128 + a]++).toBe(0); } });
  expect(pack([[100, 10], [10, 100]], 105)).not.toBeNull(); expect(pack([[100, 10], [10, 100], [100, 90]], 105)).toBeNull();
  expect(pack([[60, 4], [4, 60], [60, 52]], 60)).not.toBeNull(); // the upright one lies down
});
test('what is not of the room takes no place on the sheet: the wall that goes on behind the next door, what looks down near the floor, and the top of a wall', () => {
  const more = [...quad([0, 0.4, 0], [0, 0.4, -1], [1, 0.4, -1], [1, 0.4, 0], 'below'), ...quad([0, 2.5, 0], [4, 2.5, 0], [4, 2.5, -0.2], [0, 2.5, -0.2], 'top')], flat = unfold([...tris, ...more], [0, 0, -3], [4, 2.5, 0], 256, { inside: (x) => x < 2 });
  expect(flat.faces.map((f) => f.stuff).sort()).toEqual(['carpet', 'plaster']);
  for (const f of flat.faces) expect(Math.min(f.w, f.h) / flat.fine).toBeLessThan(2.3);
  expect(Math.max(...flat.position.filter((_, i) => i % 3 === 0))).toBeLessThan(2.3);
});
test('a rounded thing is laid out side by side, not facet by facet, and what is too small shares one place', () => {
  const side = { key: 'cushion 1', n: [0, 1, 0] as P3 }, bent = [...quad([0, 0.5, 0], [0.4, 0.55, 0], [0.4, 0.55, -1], [0, 0.5, -1], 'cloth'), ...quad([0.4, 0.55, 0], [0.8, 0.5, 0], [0.8, 0.5, -1], [0.4, 0.55, -1], 'cloth')].map((t) => ({ ...t, how: 'thing', side }));
  const leaves = [0, 1, 2].flatMap((k) => quad([k, 1, 0], [k + 0.05, 1, 0], [k + 0.05, 1.05, -0.05], [k, 1.05, -0.05], 'leaf')).map((t) => ({ ...t, how: 'thing', small: true })), flat = unfold([...bent, ...leaves], [0, 0, -3], [4, 2.5, 0], 256, { cell: 4 });
  expect(flat.faces.map((f) => [f.stuff, !!f.small])).toEqual([['cloth', false], ['leaf', true]]);
  expect(flat.faces[0].x % 4 + flat.faces[0].y % 4).toBe(0);
  expect(new Set([...flat.faceOf].flatMap((f, t) => (f === 1 ? [flat.uv[t * 6]] : []))).size).toBe(1);
  const up = [...flat.faceOf].flatMap((f, t) => (f === 0 ? [flat.normal[t * 9 + 1]] : [])); expect(Math.max(...up)).toBeLessThan(0.9999); // each facet still knows which way it looks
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
  expect(of('cloth').thin).toBeCloseTo(0.05, 2); expect(of('cloth').way).toBe('up');
  expect(of('plaster').thin).toBeGreaterThan(0.4); expect(of('plaster').way).toBe('side');
});
test('two things whose edges happen to lie in one plane keep each their own stuff', () => {
  const as = (tris: Tri[]) => tris.map((t) => ({ ...t, how: 'thing' })), { faces } = unfold(as([...quad([0, 0.7, 0], [1, 0.7, 0], [1, 0.7, -1], [0, 0.7, -1], 'cloth'), ...quad([2, 0.7, 0], [3, 0.7, 0], [3, 0.7, -1], [2, 0.7, -1], 'wood')]), [0, 0, -3], [4, 2.5, 0], 256);
  expect(faces.map((f) => f.stuff).sort()).toEqual(['cloth', 'wood']);
});
