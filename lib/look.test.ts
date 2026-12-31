import { expect, test } from 'vitest';
import { HALF } from './imagine';
import { before, handles, heldBy, judge, LEAF, lightOf, linesOf, madeUp, missing, OUT, past, pullOf, RIM, type Shape, strange, tintOf, turned } from './look';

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
  const clear = [...Array(PX * PX).keys()].filter((i) => !v.rgba[i * 4 + 3]).map((i) => { const x = i % PX, y = (i - x) / PX; return Math.min(x, y, PX - 1 - x, PX - 1 - y); }); // how far from the edge
  expect(clear.length).toBeGreaterThan(PX); expect(Math.max(...clear)).toBeLessThan(30); // what is at the edge of ours was past the edge of the painted one
});
test('one of another room is refused, all of it', () => {
  for (const v of [said(painted((x, y) => [PX - 1 - x, y])), /* seen in a mirror */ said(painted((x, y) => [x, y * 0.8 + 20])) /* a lower room */]) { expect(v.good).toBe(false); expect(v.right).toBeLessThan(0.3); }
});
test('one that is wrong in one place is right elsewhere', () => {
  const at = (v: ReturnType<typeof said>, x: number, y: number) => v.bad![y * PX + x], covers = (x: number, y: number) => ours[(y * PX + x) * 4] === 250;
  const made = said(painted(undefined, (x, y) => (x > 60 && x < 100 && y > 130 && y < 290 ? 110 : undefined))), lost = said(painted(undefined, (x, y) => (covers(x, y) ? 192 : undefined)));
  expect(made.good).toBe(false); expect(made.right).toBeGreaterThan(0.5); expect(made.right).toBeLessThan(0.9);
  for (const [x, y] of [[62, 200], [80, 200], [98, 200]]) expect(at(made, x, y), `the door that was made up, at ${x}`).toBe(1);
  expect(at(made, 300, 340)).toBe(0); // the floor on the other side
  expect(lost.good).toBe(false); expect(lost.gone).toBe(1); expect(lost.right).toBeGreaterThan(0.5);
  const window = [...Array(PX * PX).keys()].filter((i) => covers(i % PX, Math.floor(i / PX)));
  expect(window.length).toBeGreaterThan(500); expect(window.every((i) => lost.bad![i])).toBe(true); expect(at(lost, 300, 340)).toBe(0);
  expect(said(painted()).bad).toBeNull(); expect(said(painted()).right).toBe(1);
});
test('a door that was made up on a bare wall is found, and the picture is refused', () => {
  const door = (x: number, y: number) => (x > 60 && x < 100 && y > 130 && y < 290 ? 110 : undefined), p = painted(undefined, door), v = said(p);
  expect(v.good).toBe(false);
  expect(v.made.map((m) => Math.round(m.x / 10) * 10)).toEqual(expect.arrayContaining([60]));
  expect(v.made[0].metres).toBeGreaterThan(0.9);
});
test('a step painted into a white wall is found though it is faint, and a shade that comes on slowly is none', () => {
  const lit = (more: (x: number) => number) => { const p = painted(); for (let i = 0; i < p.length; i++) if (i % 4 < 3 && shape[Math.floor(i / 4) * 4 + 1] === 0) p[i] += more(Math.floor(i / 4) % PX); return p; };
  const v = said(lit((x) => (x > 80 ? -5 : 0)));
  expect(v.good).toBe(false); expect(v.made).toHaveLength(1); expect(Math.abs(v.made[0].x - 80)).toBeLessThan(4); expect(v.made[0].metres).toBeGreaterThan(1.2);
  expect(said(lit((x) => -40 * Math.min(1, Math.max(0, (x - 30) / 100)))).made).toEqual([]);
});
test('an open door that is painted as an opening is found, in whole or in half, and its handle and its shade are none', () => {
  const door = shape.slice(), on = (x: number, y: number) => x > 40 && x < 110 && y > 110 && y < 280 && shape[(y * PX + x) * 4 + 1] === 0; // its leaf, before the wall
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (on(x, y)) door[(y * PX + x) * 4 + 3] = LEAF;
  const as = (tone: (x: number, y: number) => number) => turned(door, lightOf(painted(undefined, (x, y) => (on(x, y) ? tone(x, y) : undefined))), PX, HALF);
  expect(as((x, y) => (x > 95 && x < 106 && y > 195 && y < 201 ? 30 : 140 + (x - 40) / 4))).toBe(0);
  expect(as((x) => (x < 80 ? 230 : 140))).toBe(1);
  expect(as((_, y) => (y < 220 ? 220 : 120))).toBe(1); // the next room, with its floor
});
test('a wooden door that stands open behind a doorway and was painted as a plain wall there is missed, unless doors of another colour were asked for', () => {
  const door = shape.slice(), own = new Uint8ClampedArray(ours), on = (x: number, y: number) => x > 60 && x < 100 && y > 130 && y < 260;
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (on(x, y)) { door[(y * PX + x) * 4 + 3] = LEAF; own.set([150, 105, 65, 255], (y * PX + x) * 4); }
  const with_ = (rgb: number[]) => { const p = new Uint8ClampedArray(ours); for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (on(x, y)) p.set(rgb, (y * PX + x) * 4); return p; }, said = (rgb: number[], boards: [number, number][] = [[80 / PX, 200 / PX]]) => judge(door, [], lightOf(own), with_(rgb), PX, HALF, own, boards).gone;
  expect(said([170, 130, 85])).toBe(0);
  expect(said([145, 145, 147])).toBe(1);
  expect(said([145, 145, 147], [])).toBe(0);
  const narrow = with_([200, 175, 140]); // as bright as the wall, and a third of it is wall
  for (let y = 131; y < 260; y++) for (let x = 61; x < 74; x++) narrow.set([176, 176, 177, 255], (y * PX + x) * 4);
  expect(turned(door, lightOf(narrow), PX, HALF, undefined, { theirs: tintOf(narrow), ours: tintOf(own), at: [[80 / PX, 200 / PX]] })).toBe(1);
  const lit = (light: (x: number) => number) => { const p = with_([170, 130, 85]); for (let y = 131; y < 260; y++) for (let x = 61; x < 100; x++) p.set([170, 130, 85].map((v) => v * light(x)), (y * PX + x) * 4); return turned(door, lightOf(p), PX, HALF, undefined, { theirs: tintOf(p), ours: tintOf(own), at: [[80 / PX, 200 / PX]] }); };
  expect(lit((x) => 0.6 + (x - 61) / 45)).toBe(0); // from shade into light, and wood all over
  expect(lit((x) => (x < 74 ? 0.2 : 1))).toBe(1); // a third of it is a dark opening
});
test('a door that was painted narrower, with a second one of the same wood beside it, is found by the line between them', () => {
  const door = shape.slice(), on = (x: number, y: number) => x > 40 && x < 110 && y > 110 && y < 280 && shape[(y * PX + x) * 4 + 1] === 0;
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (on(x, y)) door[(y * PX + x) * 4 + 3] = LEAF;
  const as = (tone: (x: number, y: number) => number) => lightOf(painted(undefined, (x, y) => (on(x, y) ? tone(x, y) : undefined))), two = as((x) => (x < 70 ? 128 : 150));
  expect(turned(door, two, PX, HALF, plain)).toBe(1);
  expect(turned(door, two, PX, HALF, two)).toBe(0); // the drawing has that line too
  expect(turned(door, as((x, y) => (x < 70 && y > 200 ? 128 : 150)), PX, HALF, plain)).toBe(0); // a shade on half of it
  expect(turned(door, as((x) => (x < 44 ? 128 : 150)), PX, HALF, plain)).toBe(0); // its own edge, with the hinges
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
test('a window that was painted a little beside its place is missed, though there is one', () => {
  const window = (x: number, y: number) => shape[(y * PX + x) * 4 + 3] === 2, by = (d: number) => said(painted(undefined, (x, y) => (window(x - d, y - d) ? 250 : window(x, y) ? 195 : undefined)));
  expect(by(12).gone).toBe(1); expect(by(12).good).toBe(false);
  expect(by(3).good).toBe(true);
});
test('a white basin that was left out before a white wall is missed, and one that is there is not', () => {
  const basin = (x: number, y: number) => x >= 60 && x < 110 && y >= 190 && y < 240, set = new Float32Array(shape), tone = plain[200 * PX + 80] - 14, own = new Uint8ClampedArray(ours);
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (basin(x, y)) { set.set([0, 0, 3, 0], (y * PX + x) * 4); own.set([tone, tone, tone, 255], (y * PX + x) * 4); }
  const said = (p: Uint8ClampedArray<ArrayBuffer>) => judge(set, linesOf(set, PX, HALF, lightOf(own)), lightOf(own), p, PX, HALF, own);
  expect(said(painted(undefined, (x, y) => (basin(x, y) ? tone : undefined))).gone).toBe(0);
  expect(said(painted()).gone).toBe(1); expect(said(painted()).good).toBe(false);
});
test('a cabinet that was left out before a counter is missed, though the counter is there', () => {
  const box = (x0: number, x1: number, y0: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1, counter = box(120, 240, 200, 240), cabinet = box(80, 130, 195, 245), set = new Float32Array(shape), own = new Uint8ClampedArray(ours);
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) for (const [is, far, tone] of [[counter, 4, 90], [cabinet, 3, 110]] as const) if (is(x, y)) { set.set([0, 0, far, 0], (y * PX + x) * 4); own.set([tone, tone, tone, 255], (y * PX + x) * 4); }
  const said = (both: boolean) => judge(set, linesOf(set, PX, HALF, lightOf(own)), lightOf(own), painted(undefined, (x, y) => (both && cabinet(x, y) ? 110 : counter(x, y) ? 90 : undefined)), PX, HALF, own);
  expect(said(true).good).toBe(true); expect(said(false).gone).toBe(1); expect(said(false).good).toBe(false);
});
test('a thing of which only a third is there to see is missed, and one that lost a strip is not', () => {
  const box = (from: number) => (i: number) => { const x = i % PX, y = Math.floor(i / PX); return x >= from && x < 200 && y >= 150 && y < 200; }, all = box(150), wall = new Float32Array(PX * PX * 4), light = (is: (i: number) => boolean) => new Float32Array(PX * PX).map((_, i) => (is(i) ? 110 : 190));
  for (let i = 0; i < PX * PX; i++) wall.set([0, 0, all(i) ? 3 : 4, all(i) ? 0 : 1], i * 4);
  const lost = (from: number) => missing(wall, light(all), light((i) => box(from)(i) && i % PX < 196), PX, HALF);
  expect(lost(150)).toBe(0); expect(lost(158)).toBe(0); expect(lost(165)).toBe(1); expect(lost(180)).toBe(1);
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
test('a wooden door that is no darker than its grey wall is found by its colour, and the leaves of a plant may hang further out than the drawn one', () => {
  const at = (x0: number, x1: number, y0: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1, coloured = (is: (x: number, y: number) => boolean, rgb: number[], on = new Uint8ClampedArray(ours)) => { for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (is(x, y)) on.set(rgb, (y * PX + x) * 4); return on; };
  const wood = coloured(at(20, 70, 150, 260), [226, 180, 122]), judged = (p: Uint8ClampedArray<ArrayBuffer>, s = shape, o = ours) => judge(s, linesOf(s, PX, HALF, lightOf(o)), lightOf(o), p, PX, HALF, o), wall = plain[200 * PX + 45];
  expect(Math.abs(lightOf(wood)[200 * PX + 45] - wall)).toBeLessThan(10);
  expect(judged(new Uint8ClampedArray(ours)).good).toBe(true);
  expect(judged(wood).things).toBeGreaterThan(1); expect(judged(wood).good).toBe(false);
  const pot = at(40, 60, 200, 250), set = new Float32Array(shape), own = coloured(pot, [30, 110, 40]);
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (pot(x, y)) set.set([0, 0, 3, 0], (y * PX + x) * 4);
  const fuller = (rgb: number[], at = own) => judged(coloured((x, y) => Math.hypot(x - 50, y - 205) < 28 || pot(x, y), rgb, new Uint8ClampedArray(at)), set, at);
  expect(fuller([20, 80, 30]).good).toBe(true);
  expect(fuller([20, 20, 20]).good).toBe(false); // a black chair as large as that is another chair
  expect(fuller([20, 80, 30], coloured(pot, [90, 60, 40])).good).toBe(false); // and a plant beside a cupboard is one that nobody drew
  const sofa = at(150, 260, 230, 290), room = set.slice(), whole = coloured(sofa, [30, 30, 34], new Uint8ClampedArray(own));
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) if (sofa(x, y)) room.set([0, 0, 2, 0], (y * PX + x) * 4);
  expect(judged(new Uint8ClampedArray(whole), room, whole).good).toBe(true);
  expect(judged(coloured(at(240, 262, 240, 292), [20, 80, 30], new Uint8ClampedArray(whole)), room, whole).good).toBe(false); // nor is one in front of the sofa, though another stands in the room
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
  const p = past(new Float32Array([0, 0, 2, 1, 0, 0, 4.2, 1, 0, 0, 7, 1, 0, 0, 7, 0]), 2, [0, 0], () => [1, 0, 0], [[-1, -1], [4, -1], [4, 1], [-1, 1]], 0.35);
  expect([p[3], p[7], p[11], p[15]]).toEqual([1, RIM, OUT, 0]);
  const down = past(new Float32Array([0, 0, 2, 1, 0, 0, 2.2, 1, 0, 0, 3, 1, 0, 0, 2.5, 0]), 2, [0, 0], () => [1, 0, -0.75], [[-1, -1], [4, -1], [4, 1], [-1, 1]], 0.35, 1.5); // the floor, the edge of the hole in it, the wall below, and a stair
  expect([down[3], down[7], down[11], down[15]]).toEqual([1, OUT, OUT, OUT]);
});

test('a chair that was painted before the bare side of a desk is seen, a shadow on it and a black chair of our own are not', () => {
  const px = 192, shape = new Float32Array(px * px * 4), of = (v: number[], ...more: [number[], number[]][]) => { const out = new Uint8ClampedArray(px * px * 4); for (let i = 0; i < px * px; i++) out.set([...v, 255], i * 4); for (const [[x0, x1, y0, y1], c] of more) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.set(c, (y * px + x) * 4); return out; };
  for (let i = 0; i < px * px; i++) shape.set([0, 0, 2, 0], i * 4); // the side of a desk, two metres ahead
  const wood = [190, 140, 90], oak = [205, 180, 145], chair = [60, 100, 50, 120], black = [22, 22, 24], see = (own: Uint8ClampedArray, painted: Uint8ClampedArray) => before(shape, painted, own, px, HALF);
  const found = see(of(wood), of(oak, [chair, black]));
  expect(found.metres).toBeGreaterThan(0.2); expect(found.mask[80 * px + 80]).toBe(1); expect(found.mask[80 * px + 20]).toBe(0);
  expect(see(of(wood), of(oak, [chair, [98, 86, 69]])).metres).toBe(0); // a shadow: darker, and of the same colour
  expect(see(of(wood, [chair, black]), of(oak, [chair, black])).metres).toBe(0); // it is in our own picture too
  expect(see(of(wood), of(oak, [[60, 66, 50, 56], black])).metres).toBe(0); // a handle
});

test('a chair at the corner of a desk is one thing, though it stands before the desk, the floor and the wall at once; the dark under a desk and a chair with thicker legs are none', () => {
  const px = 384, shape = new Float32Array(px * px * 4), white = [215, 215, 212], oak = [205, 180, 145], black = [22, 22, 24];
  const desk = (x: number, y: number) => x < 60 && y >= 90 && y < 140, floor = (y: number) => y >= 120; // the end of a desk at the left, three metres off, the floor from half way up it, and a wall
  for (let i = 0; i < px * px; i++) { const [x, y] = [i % px, Math.floor(i / px)].map((v) => v / 2); shape.set(desk(x, y) ? [0, 0, 3, 0] : floor(y) ? [0, 0.97, 3, 1] : [0, 0, 4, 1], i * 4); }
  const see = (more: (x: number, y: number) => boolean, ours: (x: number, y: number) => boolean = () => false) => { const [a, o] = [more, ours].map((on) => { const p = new Uint8ClampedArray(px * px * 4); for (let i = 0; i < px * px; i++) { const [x, y] = [i % px, Math.floor(i / px)].map((v) => v / 2); p.set([...(on(x, y) ? black : desk(x, y) ? oak : white), 255], i * 4); } return p; }); return before(shape, a, o, px, HALF); };
  const chair = (x: number, y: number) => (x >= 40 && x < 66 && y >= 118 && y < 123) || (x >= 61 && x < 66 && y >= 100 && y < 123) || (((x >= 41 && x < 42) || (x >= 64 && x < 65)) && y >= 123 && y < 150);
  const found = see(chair);
  expect(found.metres).toBeGreaterThan(0.06); for (const [x, y] of [[50, 120], [63, 110], [64, 145]]) expect(found.mask[y * 2 * px + x * 2]).toBe(1);
  expect(see(chair, chair).metres).toBe(0); // it was drawn
  expect(see((x, y) => x < 60 && y >= 137.5 && y < 140).metres).toBe(0); // the gap under the desk
  expect(see((x, y) => chair(x, y) || (chair(x - 1, y) && y > 122), chair).metres).toBe(0); // legs a little thicker than ours
});

test('the handle that was painted on the leaf of a door is found, with the shadow under it, and the grain, a shade and a grey door are left', () => {
  const px = 192, shape = new Float32Array(px * px * 4), wood = [190, 150, 105], steel = [150, 150, 152], shadow = wood.map((v) => v * 0.8);
  for (let i = 0; i < px * px; i++) shape.set([0, 0, 1.5, i % px < 100 ? LEAF : 1], i * 4); // a door a metre and a half ahead, and a wall beside it
  const see = (at: (x: number, y: number) => number[]) => { const p = new Uint8ClampedArray(px * px * 4); for (let i = 0; i < px * px; i++) p.set([...at(i % px, Math.floor(i / px)), 255], i * 4); return handles(shape, p, px, HALF); };
  const handle = (x: number, y: number) => x >= 70 && x < 84 && y >= 90 && y < 94, under = (x: number, y: number) => x >= 70 && x < 84 && y === 94, at = (m: Uint8Array, x: number, y: number) => m[y * px + x];
  const found = see((x, y) => (handle(x, y) ? steel : under(x, y) ? shadow : x > 120 && x < 130 && y < 60 ? steel : wood.map((v) => v * (x % 7 < 2 ? 0.9 : 1))));
  expect(at(found, 75, 92)).toBe(1); expect(at(found, 75, 94)).toBe(1); // it, and its shadow
  expect(at(found, 75, 80)).toBe(0); expect(at(found, 30, 92)).toBe(0); expect(at(found, 125, 30)).toBe(0); // the wood, and what is on the wall
  expect(see((x, y) => (y < 40 ? wood.map((v) => v * 0.6) : wood)).some((v) => v)).toBe(false); // the shade of the ceiling
  expect(see((x, y) => (x < 60 && y < 90 ? steel : wood)).some((v) => v)).toBe(false); // too large: the light of a window on it
});
