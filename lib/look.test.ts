import { expect, test } from 'vitest';
import { HALF } from './imagine';
import { heldBy, judge, lightOf, linesOf, madeUp, OUT, past, pullOf, RIM, strange, type Shape } from './look';

// A room of 6 by 5 m and 2.7 m high, seen from a corner at 1.5 m, worked out ray by ray: the far wall has a window and the right one a doorway.
const PX = 384, ROOM = { w: 6, d: 5, h: 2.7 }, EYE = [0.5, 0.5, 1.5], LOOK = Math.PI / 4;
type Hit = { n: number[]; far: number; own: number; tone: number };
function hit(d: number[]): Hit {
  let best: Hit & { t: number } = { t: Infinity, n: [0, 0, 0], far: 0, own: 1, tone: 0 };
  const [c, s] = [Math.cos(LOOK), Math.sin(LOOK)];
  for (const [axis, at, n, tone] of [[0, ROOM.w, [-1, 0, 0], 205], [1, ROOM.d, [0, -1, 0], 180], [0, 0, [1, 0, 0], 190], [1, 0, [0, 1, 0], 215], [2, 0, [0, 0, 1], 90], [2, ROOM.h, [0, 0, -1], 235]] as [number, number, number[], number][]) {
    const t = (at - EYE[axis]) / d[axis];
    if (!(t > 0) || t >= best.t) continue;
    const p = d.map((v, i) => EYE[i] + v * t), window = axis === 1 && at > 0 && p[0] > 2 && p[0] < 3.8 && p[2] > 0.9 && p[2] < 2.1, door = axis === 0 && at > 0 && p[1] > 2.5 && p[1] < 3.4 && p[2] < 2.1;
    best = { t, n, far: (door ? 3 : 0) + t, own: window ? 2 : 1, tone: window ? 250 : door ? 120 : tone }; // t is along the look, since the look has length one
  }
  return { ...best, n: [best.n[0] * s - best.n[1] * c, best.n[2], 0] }; // across and up, as the eye has it
}
const shape: Shape = new Float32Array(PX * PX * 4), ours = new Uint8ClampedArray(PX * PX * 4);
for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
  const u = (((x + 0.5) / PX) * 2 - 1) * HALF, v = (1 - ((y + 0.5) / PX) * 2) * HALF, h = hit([Math.cos(LOOK) + Math.sin(LOOK) * u, Math.sin(LOOK) - Math.cos(LOOK) * u, v]), i = (y * PX + x) * 4;
  shape.set([h.n[0], h.n[1], h.far, h.own], i); ours.set([h.tone, h.tone, h.tone, 255], i);
}
const plain = lightOf(ours), lines = linesOf(shape, PX, HALF, plain);
/** A picture that somebody painted: ours with other colours, a carpet's pattern and some grain, looked up through `from`, and `more` on top. */
function painted(from = (x: number, y: number): [number, number] => [x, y], more?: (x: number, y: number) => number | undefined) {
  const out = new Uint8ClampedArray(PX * PX * 4);
  let r = 7;
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    r = (r * 16807) % 2147483647;
    const [X, Y] = from(x, y).map((v) => Math.max(0, Math.min(PX - 1, Math.round(v)))), t = ours[(Y * PX + X) * 4], v = more?.(x, y) ?? 255 - (255 - t) * 0.8 + (t === 90 ? ((x >> 2) + (y >> 2)) % 2 * 14 : 0) + (r % 9) - 4;
    out.set([v, v * 0.97, v * 0.93, 255], (y * PX + x) * 4);
  }
  return out;
}
const said = (p: Uint8ClampedArray<ArrayBuffer>) => judge(shape, lines, plain, p, PX, HALF);

test('the lines of a room are found: where its walls, floor and ceiling meet, and round its window and its doorway', () => {
  expect(lines.length).toBeGreaterThan(30);
  const near = (x: number, y: number) => lines.some((l) => Math.hypot(l.at[0] - x, l.at[1] - y) < 26);
  const on = (p: number[]) => { const d = p.map((v, i) => v - EYE[i]), far = d[0] * Math.cos(LOOK) + d[1] * Math.sin(LOOK), aside = d[0] * Math.sin(LOOK) - d[1] * Math.cos(LOOK); return [(aside / far / HALF + 1) * PX / 2, (1 - d[2] / far / HALF) * PX / 2] as [number, number]; };
  for (const p of [[6, 5, 1.5], [2, 5, 1.5], [3.8, 5, 1.5], [3, 5, 0.9], [6, 2.5, 1], [6, 3.4, 1], [3, 5, 0], [3, 5, 2.7]]) expect(near(...on(p)), `a line at ${p}`).toBe(true);
});
test('a picture that kept to the building is good, whatever its colours are', () => {
  const v = said(painted());
  expect(v.kept).toBeGreaterThan(0.98); expect(v.made).toEqual([]); expect(v.good).toBe(true);
});
test('a skirting that is plainer to see than the corner above it is no wall that moved', () => {
  const low = 8, dark = new Uint8ClampedArray(ours); // points: our own picture gets a dark board along the foot of its walls
  for (let y = 0; y < PX - low; y++) for (let x = 0; x < PX; x++) if (ours[(y * PX + x) * 4] !== 90 && ours[((y + low) * PX + x) * 4] === 90) dark.set([60, 60, 60, 255], (y * PX + x) * 4);
  const light = lightOf(dark), alone = linesOf(shape, PX, HALF), told = linesOf(shape, PX, HALF, light);
  expect(heldBy(alone, light, PX).kept).toBeLessThan(0.97);
  expect(heldBy(told, light, PX).kept).toBe(1);
  expect(heldBy(told, plain, PX).kept).toBeGreaterThan(0.98); // and a painter who left the board out did nothing wrong
});
test('one that came out a little too large is pulled straight, and then it is good', () => {
  const large = painted((x, y) => [PX / 2 + (x - PX / 2) / 1.06, PX / 2 + (y - PX / 2) / 1.06 + 3]);
  expect(pullOf(lines, lightOf(large), PX)).not.toBeNull();
  expect(heldBy(lines, lightOf(large), PX).kept).toBeLessThan(0.9);
  const v = said(large);
  expect(v.kept).toBeGreaterThan(0.94); expect(v.good).toBe(true);
  expect(v.rgba).not.toBe(large);
});
test('one of another room is refused', () => {
  expect(said(painted((x, y) => [PX - 1 - x, y])).good).toBe(false); // seen in a mirror
  expect(said(painted((x, y) => [x, y * 0.8 + 20])).good).toBe(false); // a lower room
});
test('a door that was made up on a bare wall is found, and the picture is refused', () => {
  const door = (x: number, y: number) => (x > 60 && x < 100 && y > 130 && y < 290 ? 110 : undefined), p = painted(undefined, door), v = said(p);
  expect(v.good).toBe(false);
  expect(v.made.map((m) => Math.round(m.x / 10) * 10)).toEqual(expect.arrayContaining([60]));
  expect(v.made[0].metres).toBeGreaterThan(0.9);
});
test('what is small or lies on the slant is no door: a picture on the wall, a patch of sun', () => {
  expect(madeUp(shape, lightOf(painted(undefined, (x, y) => (x > 60 && x < 90 && y > 150 && y < 180 ? 110 : undefined))), plain, PX, HALF)).toEqual([]);
  expect(madeUp(shape, lightOf(painted(undefined, (x, y) => (x - y * 0.5 > -10 && x - y * 0.5 < 25 && y > 120 && y < 230 && x < 120 ? 250 : undefined))), plain, PX, HALF)).toEqual([]);
});
test('an upright line that is in our own picture too, as between two wood panels, is no invention', () => {
  const door = (x: number, y: number) => (x > 60 && x < 100 && y > 130 && y < 290 ? 110 : undefined), p = lightOf(painted(undefined, door));
  expect(madeUp(shape, p, p, PX, HALF)).toEqual([]);
});
test('a chair that was put on a bare wall is found, and a sheen that fades away is none', () => {
  const at = (x: number, y: number) => shape[(y * PX + x) * 4 + 3], chair = (x: number, y: number) => (x > 70 && x < 112 && y > 200 && y < 250 && at(x, y) === 1 ? 25 : undefined), v = said(painted(undefined, chair));
  expect(v.things).toBeGreaterThan(0.06); expect(v.good).toBe(false);
  const sheen = strange(shape, lightOf(painted(undefined, (x, y) => { const r = Math.hypot(x - 150, y - 330), t = ours[(y * PX + x) * 4]; return r < 60 && t === 90 ? 255 - (255 - t) * 0.8 + 130 * (1 - r / 60) : undefined; })), plain, PX, HALF);
  expect(sheen.metres).toBeLessThan(0.02); expect(sheen.mask.some((m) => m)).toBe(true);
  expect(said(painted()).things).toBe(0);
});
test('a window that was painted over is missed, though nearly all the lines are in their places', () => {
  const bare = (own: (i: number) => boolean, tone: number) => painted(undefined, (x, y) => (own(y * PX + x) ? tone : undefined));
  const window = said(bare((i) => shape[i * 4 + 3] === 2, 195));
  expect(window.kept).toBeGreaterThan(0.95); expect(window.gone).toBe(1); expect(window.good).toBe(false);
  expect(said(painted()).gone).toBe(0);
});
test('a chair too many at the far end of a table is found, and a table top that came out a little rounder is not', () => {
  const at = (x0: number, x1: number, y0: number, y1: number, tone: number) => (x: number, y: number) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? tone : undefined), top = at(140, 240, 222, 240, 150);
  const set = new Float32Array(shape), own = new Uint8ClampedArray(ours); // the room again, with a table four metres away
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (top(x, y)) { set.set([0, 0, 4, 0], (y * PX + x) * 4); own.set([150, 150, 150, 255], (y * PX + x) * 4); }
  const judged = (more: (x: number, y: number) => number | undefined) => judge(set, linesOf(set, PX, HALF, lightOf(own)), lightOf(own), painted(undefined, (x, y) => more(x, y) ?? top(x, y)), PX, HALF);
  expect(judged(() => undefined).good).toBe(true);
  expect(judged(at(138, 242, 219, 223, 40)).good).toBe(true);
  const chair = judged(at(206, 230, 203, 222, 25)); // 60 by 50 cm, before the bare wall and touching the table
  expect(chair.things).toBeGreaterThan(0.06); expect(chair.good).toBe(false);
});
test('four chairs that were painted for a row of six are found, and six chairs with arms are not', () => {
  const row = (n: number, wide: number, step: number, top = 196, from = 206) => (x: number, y: number) => (y >= top && y < 222 && x >= from && x < from + n * step && (x - from) % step < wide ? 25 : undefined), six = row(6, 10, 14);
  const set = new Float32Array(shape), own = new Uint8ClampedArray(ours);
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (six(x, y)) { set.set([0, 0, 5, 0], (y * PX + x) * 4); own.set([25, 25, 25, 255], (y * PX + x) * 4); }
  const judged = (chairs: (x: number, y: number) => number | undefined) => judge(set, linesOf(set, PX, HALF, lightOf(own)), lightOf(own), painted(undefined, chairs), PX, HALF);
  expect(judged(six).good).toBe(true);
  expect(judged((x, y) => six(x, y) ?? (y >= 208 && y < 212 ? row(6, 14, 14)(x, y) : undefined)).good).toBe(true);
  expect(judged((x, y) => (x < 248 ? six(x, y) : undefined))).toMatchObject({ gone: 3, good: false }); // three of them left out
  const four = judged(row(4, 16, 21, 191)); // larger ones, 12 cm higher
  expect(four.beside).toBeGreaterThan(0.5); expect(four.good).toBe(false);
});
test('what lies past a room, and what is in the thickness of its walls, is marked', () => {
  const p = past(new Float32Array([0, 0, 2, 1, 0, 0, 4.2, 1, 0, 0, 7, 1, 0, 0, 7, 0]), 2, [0, 0], () => [1, 0], [[-1, -1], [4, -1], [4, 1], [-1, 1]], 0.35);
  expect([p[3], p[7], p[11], p[15]]).toEqual([1, RIM, OUT, 0]);
});
