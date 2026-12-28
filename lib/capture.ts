// A capture of the real building, from a phone, a drone or a scanner, to stand beside the model made from its drawings: upright, at true size, and firm enough to walk in.
// No drawing here, so lib/capture.test.ts can walk through one without a browser. All of it stays in the browser.
import { flatten, grain, heights, lying } from './as-built.ts';
import type { Point } from './building.ts';
import { sight, type Box, type Place, type Spot } from './walk.ts';

/** Where a capture stands: the middle of its footprint on the plan, how high its floor is, and how far it is turned (radians). */
export type Lie = { x: number; y: number; up: number; turn: number };
/** A capture on its own: its points upright, in metres, round the middle of its footprint, with its floor at 0 and its ceiling, or its flat roof, at `high`. `own` takes the file's numbers there, row by row. */
export type Shape = { points: Float64Array; colors: Uint8Array | null; own: number[]; size: [number, number, number]; high: number; sink: number };

const CELL = 0.2; // metres: a square of the ground that is looked at as one
const [STEP, HEAD] = [0.3, 1.8]; // what is lower is stepped over, what is higher is walked under

/** The heights of everything over each square of ground, the lowest first; about two million points of it are enough. */
function squares(v: ArrayLike<number>, scale = 1): Map<string, number[]> {
  const cells = new Map<string, number[]>(), most = Math.ceil(v.length / 3 / 2_000_000);
  for (let i = 0; i < v.length; i += 3 * most) {
    const key = `${Math.floor((v[i] * scale) / CELL)},${Math.floor((v[i + 1] * scale) / CELL)}`, z = v[i + 2] * scale, l = cells.get(key);
    if (l) l.push(z); else cells.set(key, [z]);
  }
  for (const z of cells.values()) z.sort((a, b) => a - b);
  return cells;
}
/** Where one stands on a square: on the lowest thing there, or on the highest thing close over it that has room above. A floor has an underside, and a drone's capture often a plate under its ground. */
function footing(z: number[]): number {
  const few = Math.max(1, Math.floor(z.length * 0.02)); let k = 0;
  while (k + few < z.length && z[k + few] - z[k] > 0.1) k++; // a lone point under the floor is a reflection
  let on = k; for (let i = k; i < z.length && z[i] - z[k] < HEAD - 0.1; i++) if (i + 1 === z.length || z[i + 1] - z[i] > 1.2) on = i;
  return z[on];
}

/** From where to where a capture reaches along one axis. What was seen through a window, or a few stray points far off, is no part of it. */
function reach(v: number[]): [number, number] {
  const cell = (q: number) => Math.floor(q / 0.25), n = new Map<number, number>(); for (const q of v) n.set(cell(q), (n.get(cell(q)) ?? 0) + 1);
  const enough = 0.03 * n.get(cell(v[v.length >> 1]))!, kept = v.filter((q) => n.get(cell(q))! >= enough);
  return [kept[Math.floor(kept.length * 0.001)], kept[Math.ceil(kept.length * 0.999) - 1]];
}

/** Stand a capture upright: its floor level, its walls along the plan, its middle at 0, its lengths in metres. `turns`: quarter turns about x more than it seems to need. */
export function upright(raw: Float64Array, colors: Uint8Array | null = null, turns = 0): Shape {
  const v = Float64Array.from(raw), n = v.length / 3;
  let rows: number[][] = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  const flip = () => { for (let i = 0; i < v.length; i += 3) [v[i + 1], v[i + 2]] = [-v[i + 2], v[i + 1]]; rows = [rows[0], rows[2].map((q) => -q), rows[1]]; };
  const spread = (k: number) => { const s: number[] = []; for (let i = k; i < v.length; i += 3 * Math.ceil(n / 50_000)) s.push(v[i]); return s.sort((a, z) => a - z); };
  if (Math.max(...[0, 1, 2].map((k) => { const s = spread(k); return s[s.length - 1] - s[0]; })) > 1000) { for (let i = 0; i < v.length; i++) v[i] /= 1000; rows = rows.map((r) => r.map((q) => q / 1000)); } // in millimetres
  if (lying(v)) flip();
  for (let i = 0; i < turns; i++) flip();
  const { walls } = flatten(v), lean = walls.length < 100 ? 0 : grain(walls), t = lean > Math.PI / 4 ? Math.PI / 2 - lean : -lean, [c, s] = [Math.cos(t), Math.sin(t)]; // the shorter way round
  for (let i = 0; i < v.length; i += 3) [v[i], v[i + 1]] = [v[i] * c - v[i + 1] * s, v[i] * s + v[i + 1] * c];
  rows = [rows[0].map((q, k) => q * c - rows[1][k] * s), rows[0].map((q, k) => q * s + rows[1][k] * c), rows[2]];
  const ends = [0, 1, 2].map((k) => reach(spread(k))), { low: least, high } = heights(v), mid = [0, 1].map((k) => (ends[k][0] + ends[k][1]) / 2);
  const all = [...squares(v).values()].map((z) => ({ z: footing(z), top: z[z.length - 1] })), open = all.filter((q) => q.top - q.z < 0.1); // nothing over them
  const ground = (open.length > 0.2 * all.length ? open : all).map((q) => q.z).sort((a, z) => a - z), often = new Map<number, number>(); for (const z of ground) often.set(Math.round(z * 10), (often.get(Math.round(z * 10)) ?? 0) + 1);
  const usual = [...often].reduce((a, z) => (z[1] > a[1] ? z : a))[0] / 10, low = usual - least > 0.3 && usual - least < HEAD ? usual : least; // the level most of it is at, when what is lowest is a plate under the ground
  rows = rows.map((r, k) => [r[0], r[1], r[2], r[3] - [...mid, low][k]]);
  let kept = 0; const paint = colors && new Uint8Array(colors);
  for (let i = 0; i < v.length; i += 3) {
    if ([0, 1, 2].some((k) => v[i + k] < ends[k][0] - 0.5 || v[i + k] > ends[k][1] + 0.5)) continue; // seen through a window, or astray
    v[kept] = v[i] - mid[0]; v[kept + 1] = v[i + 1] - mid[1]; v[kept + 2] = v[i + 2] - low; paint?.copyWithin(kept, i, i + 3); kept += 3;
  }
  const under = low - (low > least ? ground[Math.floor(ground.length * 0.02)] : ends[2][0]), [w, d, h] = ends.map(([a, z]) => z - a);
  return { points: v.slice(0, kept), colors: paint && paint.slice(0, kept), own: rows.flat(), size: [w, d, h], high: low > least ? Math.max(high - low, 2.6) : high - low, sink: under > 0.3 ? under : 0 }; // ground that falls away from its floor
}

/** Beside a building, clear of it and of the captures that stand there already. `right`: where the last of them ends. */
export const beside = (s: Shape, right: number, middle: number, ground: number, scale = 1): Lie => ({ x: right + 3 + (s.size[0] * scale) / 2, y: middle, up: ground + s.sink * scale, turn: 0 });

/** What can be stood on and walked into in a capture, where it stands. Each square of ground has its lowest layer for a floor; what stands over that, up to a person's height, is in the way. */
export function solidOf({ points: v }: Shape, { x, y, up, turn }: Lie, scale = 1): Box[] {
  const cells = squares(v, scale), [c, s] = [Math.cos(turn), Math.sin(turn)], floor = new Map([...cells].map(([key, z]) => [key, footing(z)]));
  // a square that was not seen, under a table or behind a column, has the floor of the squares round it
  for (let round = 0; round < 3; round++) {
    const more = new Map<string, number>();
    for (const [key, z] of floor) { const [i, j] = key.split(',').map(Number); if (Math.abs(z) > 3 && round) continue; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const near = `${i + a},${j + b}`; if (!floor.has(near)) more.set(near, Math.min(z, more.get(near) ?? Infinity)); } }
    for (const [key, z] of more) floor.set(key, z);
  }
  // a square of wall has no floor of its own: what is lowest in it may be a skirting or a cable
  const low = (i: number, j: number, own: number) => { let best = own; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const z = floor.get(`${i + a},${j + b}`); if (z !== undefined && z < best && best - z < 1.2) best = z; } return best; };
  const out: Box[] = [], u: Point = [c, s];
  const put = (i: number, j: number, from: number, to: number, sky?: boolean) => { const [p, q] = [(i + 0.5) * CELL, (j + 0.5) * CELL]; out.push({ c: [p * c - q * s + x, p * s + q * c + y], u, half: [CELL / 2, CELL / 2], low: from + up, top: to + up, ...(sky !== undefined && { sky }) }); };
  for (const [key, own] of floor) {
    const [i, j] = key.split(',').map(Number), z = cells.get(key) ?? [], base = low(i, j, own), stands = z.filter((h) => h > base + STEP && h < base + HEAD);
    put(i, j, base - 0.1, base, z.length > 0 && z[z.length - 1] <= base + HEAD);
    if (stands.length > Math.max(2, 0.05 * z.length)) put(i, j, stands[0], stands[stands.length - 1]);
  }
  return out;
}

/** One place to walk in, made of a building's own (when it is shown) and of everything captured. */
export function together(own: Place | null, solid: Box[]): Place {
  const near: Place['near'] = new Map([...(own?.near ?? [])].map(([k, l]) => [k, [...l]])), R = 0.2;
  let box = own ? [own.middle[0] - own.reach, own.middle[1] - own.reach, own.middle[0] + own.reach, own.middle[1] + own.reach] : [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of solid) {
    const r = (Math.abs(b.u[0]) + Math.abs(b.u[1])) * b.half[0] + R;
    for (let x = Math.floor(b.c[0] - r); x <= b.c[0] + r; x++) for (let y = Math.floor(b.c[1] - r); y <= b.c[1] + r; y++) { const k = `${x},${y}`, l = near.get(k); if (l) l.push(b); else near.set(k, [b]); }
    box = [Math.min(box[0], b.c[0]), Math.min(box[1], b.c[1]), Math.max(box[2], b.c[0]), Math.max(box[3], b.c[1])];
  }
  return { boxes: [...(own?.boxes ?? []), ...solid], near, flats: own?.flats ?? [], middle: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], reach: Math.max(box[2] - box[0], box[3] - box[1]) / 2 };
}

/** Where to start in a capture: on its floor, with room to move, as near to its middle as that allows. */
export function startIn(solid: Box[], { x, y, up }: Lie, place: Place): (Spot & { look: number }) | null {
  const level = solid.filter((b) => b.sky !== undefined && Math.abs(b.top - up) < 0.6), stands = solid.filter((b) => b.sky === undefined);
  const open = level.filter((b) => b.sky), near = (b: Box[]) => b.map((q) => ({ b: q, d: Math.hypot(q.c[0] - x, q.c[1] - y) })).sort((a, z) => a.d - z.d);
  const sorted = (boxes: Box[]) => { const by = new Map<string, Box[]>(); for (const b of boxes) { const k = `${Math.floor(b.c[0])},${Math.floor(b.c[1])}`, l = by.get(k); if (l) l.push(b); else by.set(k, [b]); } return by; };
  const [full, flat] = [sorted(stands), sorted(level)];
  const round = (by: Map<string, Box[]>, [p, q]: Point, room: number, most: number) => { const r = Math.ceil(room); let n = 0; for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const b of by.get(`${Math.floor(p) + i},${Math.floor(q) + j}`) ?? []) if (Math.hypot(b.c[0] - p, b.c[1] - q) < room && ++n >= most) return n; return n; };
  const clear = (p: Point, room: number) => !round(full, p, room, 1) && (room < 0.8 || round(flat, p, room, Infinity) > (0.7 * Math.PI * room * room) / CELL ** 2); // nothing in the way, and a floor that was seen
  // a building captured from outside is hollow, and nobody wants to start in there: open ground with room to step back, if there is any. Rooms captured without their ceilings have none
  for (const [floors, rooms, outdoors] of [[near(open.length > 0.2 * level.length ? open : []), [5, 3], true], [near(level), [2, 1.2, 0.8, 0.5, 0.3], false]] as const) for (const room of rooms) {
    const hit = floors.find(({ b }) => clear(b.c, room)); if (!hit) continue;
    const spot = { at: hit.b.c, feet: hit.b.top }, ways = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8), far = ways.map((a) => sight(place, spot, a)).map((d) => (d > 9 ? 1 : d)); // a way with nothing in it is a hole in the capture, not a view
    const free = far.map((_, i) => [-2, -1, 0, 1, 2].reduce((n, k) => n + far[(i + k + 16) % 16], 0)); // over all one sees at once, as in stands()
    return { ...spot, look: outdoors ? Math.atan2(y - spot.at[1], x - spot.at[0]) : ways[free.indexOf(Math.max(...free))] }; // outdoors, towards what was captured
  }
  return null;
}

/** Points spread over the triangles of a mesh, so that a captured surface can be laid on a plan and walked on as a cloud of points can. */
export function pointsOn(corners: ArrayLike<number>, index: ArrayLike<number> | null, most = 1_500_000): Float64Array {
  const n = (index ? index.length : corners.length / 3) / 3, get = (t: number, k: number) => { const i = 3 * (index ? index[3 * t + k] : 3 * t + k); return [corners[i], corners[i + 1], corners[i + 2]]; };
  const areaOf = (t: number) => { const [a, b, c] = [get(t, 0), get(t, 1), get(t, 2)], p = b.map((v, i) => v - a[i]), q = c.map((v, i) => v - a[i]); return Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]) / 2; };
  let whole = 0; const every = Math.max(1, Math.floor(n / 200_000)); for (let t = 0; t < n; t += every) whole += areaOf(t) * every;
  const each = Math.max(whole / most, 0.0025), out: number[] = []; // one for every 5 by 5 cm, or fewer
  let left = 0.5, r = 0.5;
  for (let t = 0; t < n; t++) {
    left += areaOf(t) / each;
    if (left < 1) continue;
    const [a, b, c] = [get(t, 0), get(t, 1), get(t, 2)];
    for (; left >= 1; left--) { r = (r + 0.754877666) % 1; let [p, q] = [r, (r * 7919.569840) % 1]; if (p + q > 1) [p, q] = [1 - p, 1 - q]; for (let k = 0; k < 3; k++) out.push(a[k] + (b[k] - a[k]) * p + (c[k] - a[k]) * q); }
  }
  return Float64Array.from(out);
}
