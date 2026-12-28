// Putting furniture and fittings into a building: where a thing can stand, which way its back goes, and what the building is with it.
// A thing never ends up in a wall, a window, an open door or another thing. A chair goes under a table, as far as its back lets it.
// A small thing may stand on another one, or on a window sill: `up` says how high. It goes along when what it stands on is moved, turned or taken out.
import { partsOf, tallOf, wallsOf, pointOn, type Building, type Fixture, type Level, type Point } from './building.ts';
import { floorsOf } from './edit.ts';
import { meets, roomsNamed, thingName } from './find.ts';
import { clear, holds, roomsOf, type Room } from './rooms.ts';
import { cell, over, placeOf, putIn, type Box, type Place } from './walk.ts';

/** What there is to add, at the size it usually has. The page lists them under these names. */
export const CATALOG: { name: string; kind: string; size: [number, number] }[] = [
  { name: 'Desk', kind: 'desk', size: [1.6, 0.8] }, { name: 'Table', kind: 'table', size: [1.8, 0.9] }, { name: 'Chair', kind: 'chair', size: [0.5, 0.5] }, { name: 'Armchair', kind: 'armchair', size: [0.85, 0.85] }, { name: 'Sofa', kind: 'sofa', size: [2, 0.9] },
  { name: 'Cabinet', kind: 'cabinet', size: [1, 0.45] }, { name: 'Shelves', kind: 'shelves', size: [1, 0.35] }, { name: 'Wardrobe', kind: 'wardrobe', size: [1.2, 0.6] }, { name: 'Bed', kind: 'bed', size: [1.6, 2.05] }, { name: 'Single bed', kind: 'bed', size: [0.95, 2.05] },
  { name: 'Worktop', kind: 'counter', size: [1.8, 0.6] }, { name: 'Sink', kind: 'sink', size: [0.8, 0.6] }, { name: 'Fridge', kind: 'fridge', size: [0.6, 0.65] }, { name: 'Toilet', kind: 'wc', size: [0.4, 0.65] }, { name: 'Washbasin', kind: 'basin', size: [0.55, 0.45] }, { name: 'Plant', kind: 'planter', size: [0.5, 0.5] },
];
/** What stands in each room, counted: things of one name and size together. Stairs are not in it. */
export function inventory(b: Building) {
  const all = new Map<string, { level: number; room: Room | null; name: string; size: [number, number, number]; count: number }>();
  b.levels.forEach((lv, level) => {
    const rooms = roomsOf(b, lv);
    for (const f of (lv.fixtures ?? []).filter(loose)) {
      const i = rooms.findIndex((r) => holds(r, f.at)), name = thingName(f), size: [number, number, number] = [...f.size, tallOf(f)], key = JSON.stringify([level, i, name, size]), had = all.get(key);
      if (had) had.count++; else all.set(key, { level, room: rooms[i] ?? null, name, size, count: 1 });
    }
  });
  return [...all.values()];
}
/** Which thing of a floor is meant. */
export type Thing = { level: number; i: number };
/** Stairs hold a building together, so they are not moved about like a chair. */
export const loose = (f: Fixture | undefined) => !!f && f.kind !== 'stair' && f.kind !== 'landing';

const withThings = (b: Building, level: number, change: (all: Fixture[]) => Fixture[]): Building => ({ ...b, levels: b.levels.map((lv, l) => {
  if (l !== level) return lv;
  const all = change(lv.fixtures ?? []), next: Level = { ...lv, fixtures: all };
  if (!all.length) delete next.fixtures;
  return next;
}) });
const mm = (f: Fixture) => { const turned = ((Math.round((f.rot ?? 0) * 10) / 10) % 360 + 360) % 360, next: Fixture = { ...f, at: f.at.map((v) => Math.round(v * 1000) / 1000) as Point, rot: turned };
  if (!turned) delete next.rot;
  if (f.up) next.up = Math.round(f.up * 1000) / 1000; else delete next.up;
  return next;
};
export const add = (b: Building, level: number, f: Fixture) => withThings(b, level, (all) => [...all, mm(f)]);
/** What it is with a thing changed or moved. What stands on that goes along. */
export const change = (b: Building, t: Thing, f: Fixture) => { const { was, on } = loadOf(b, t); return withThings(b, t.level, (all) => all.map((x, k) => (k === t.i ? mm(f) : on.has(k) ? mm(along(x, was, f)) : x))); };
/** What it is without a thing, and without what stands on that. */
export const takeOut = (b: Building, t: Thing) => { const { on } = loadOf(b, t); return withThings(b, t.level, (all) => all.filter((_, k) => k !== t.i && !on.has(k))); };
/** A thing carried to a place, maybe on another floor, with what stands on it; and which one it is there. */
export function carried(b: Building, was: Thing, level: number, f: Fixture): { b: Building; t: Thing } {
  if (was.level === level) return { b: change(b, was, f), t: was };
  const load = loadOf(b, was), bare = takeOut(b, was), i = bare.levels[level].fixtures?.length ?? 0;
  return { b: [f, ...[...load.on.values()].map((x) => along(x, load.was, f))].reduce((next, x) => add(next, level, x), bare), t: { level, i } };
}

/** A thing, and what stands on it: directly, or on something else that does. By their places in the floor's list. */
export type Load = { was: Fixture; on: Map<number, Fixture> };
export function loadOf(b: Building, { level, i }: Thing): Load {
  const all = b.levels[level].fixtures ?? [], on = new Map<number, Fixture>(), look = (under: Fixture) => all.forEach((x, k) => {
    if (k === i || on.has(k) || !x.up || !loose(x) || !boxesOf(under, 0).some((o) => Math.abs(o.top - x.up!) < 0.01 && within(o, x.at))) return;
    on.set(k, x); look(x);
  });
  if (all[i]) look(all[i]);
  return { was: all[i], on };
}
/** Where something is that stands on a thing, once that is no longer as it was but `f`. */
export function along(x: Fixture, was: Fixture, f: Fixture): Fixture {
  const turn = (f.rot ?? 0) - (was.rot ?? 0), [r0, r1] = [was.rot ?? 0, f.rot ?? 0].map((v) => (v * Math.PI) / 180), [dx, dy] = [x.at[0] - was.at[0], x.at[1] - was.at[1]];
  const [s, d] = [((dx * Math.cos(r0) + dy * Math.sin(r0)) * f.size[0]) / was.size[0], ((dy * Math.cos(r0) - dx * Math.sin(r0)) * f.size[1]) / was.size[1]]; // a wider desk: as far along it as before
  return { ...x, at: [f.at[0] + s * Math.cos(r1) - d * Math.sin(r1), f.at[1] + s * Math.sin(r1) + d * Math.cos(r1)], rot: (x.rot ?? 0) + turn, up: (x.up ?? 0) + (f.up ?? 0) - (was.up ?? 0) + tallOf(f) - tallOf(was) };
}

/** The boxes a thing is made of, where it stands. */
export function boxesOf(f: Fixture, floor: number): Box[] {
  const r = ((f.rot ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(r), Math.sin(r)];
  return partsOf(f).map(([x0, x1, y0, y1, z0, z1]) => { const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2]; return { c: [f.at[0] + x * c - y * s, f.at[1] + x * s + y * c], u: [c, s], half: [(x1 - x0) / 2, (y1 - y0) / 2], low: floor + z0, top: floor + z1 }; });
}
const CLOSE = 1e-3; // m: things that touch are not in each other
/** Whether two upright boxes are in each other. */
function meet(a: Box, z: Box): boolean {
  if (Math.min(a.top, z.top) - Math.max(a.low, z.low) < CLOSE) return false;
  const d: Point = [z.c[0] - a.c[0], z.c[1] - a.c[1]], cos = Math.abs(a.u[0] * z.u[0] + a.u[1] * z.u[1]), sin = Math.abs(a.u[0] * z.u[1] - a.u[1] * z.u[0]);
  const apart = (u: Point, [h, w]: Point, [p, q]: Point) => Math.abs(d[0] * u[0] + d[1] * u[1]) > h + p * cos + q * sin - CLOSE || Math.abs(d[1] * u[0] - d[0] * u[1]) > w + p * sin + q * cos - CLOSE;
  return !apart(a.u, a.half, z.half) && !apart(z.u, z.half, a.half);
}

/** What is in or beside this part of the plan. */
const about = (place: Place, points: Point[], all = new Set<Box>()) => {
  const [xs, ys] = [0, 1].map((k) => points.map((p) => p[k]));
  for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) for (const o of place.near.get(cell(x, y)) ?? []) all.add(o);
  return all;
};
/** Whether a point of the plan is over a box. */
const within = ({ c, u, half }: Box, [x, y]: Point) => Math.abs((x - c[0]) * u[0] + (y - c[1]) * u[1]) <= half[0] + CLOSE / 2 && Math.abs((y - c[1]) * u[0] - (x - c[0]) * u[1]) <= half[1] + CLOSE / 2;
/** Whether a thing can stand where it is: on the floor all over, or on the top of something, and in nothing. */
export function stands(place: Place, f: Fixture, floor: number, more: Box[] = [], load?: Load): boolean {
  const r = ((f.rot ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(r), Math.sin(r)], [w, d] = [f.size[0] / 2 - CLOSE, f.size[1] / 2 - CLOSE], top = floor + (f.up ?? 0);
  const feet = [[0, 0], [-w, -d], [w, -d], [w, d], [-w, d]].map(([x, y]): Point => [f.at[0] + x * c - y * s, f.at[1] + x * s + y * c]);
  const near = about(place, feet, new Set(more));
  const under = f.up ? [...near].filter((o) => !o.step && Math.abs(o.top - top) < 0.01) : [], flats = f.up ? [] : place.flats.filter((g) => Math.abs(g.top - floor) < 0.01);
  if (!feet.every((p) => under.some((o) => within(o, p)) || flats.some((g) => over(p, g)))) return false;
  if (boxesOf(f, floor).some((p) => [...near].some((o) => meet(p, o)))) return false;
  return ![...load?.on.values() ?? []].some((x) => boxesOf(along(x, load!.was, f), floor).some((p) => { const r = Math.hypot(...p.half); return [...about(place, [[p.c[0] - r, p.c[1] - r], [p.c[0] + r, p.c[1] + r]])].some((o) => meet(p, o)); })); // what stands on it needs room too
}

/**
 * The thing as near to where it is wanted as it can stand, in the same room, or null when there is no room for it within `most` metres.
 * It goes right up to what is in its way: a cabinet that is pushed into a wall stands with its back against it.
 */
export function settle(place: Place, room: Room | null, f: Fixture, floor: number, most = 1.6, load?: Load): Fixture | null {
  const at = (p: Point): Fixture => ({ ...f, at: p }), good = (p: Point) => stands(place, at(p), floor, [], load) && (!room || holds(room, p)), [x, y] = f.at;
  if (good(f.at)) return f;
  let found: Point | null = null;
  for (let r = 0.1; r <= most + 1e-9 && !found; r += 0.1) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / 0.12));
    for (let k = 0; k < n && !found; k++) { const a = (k * 2 * Math.PI) / n, p: Point = [x + r * Math.cos(a), y + r * Math.sin(a)]; if (good(p)) found = p; }
  }
  if (!found) return null;
  let p: Point = found;
  const r = ((f.rot ?? 0) * Math.PI) / 180, ways: Point[] = [[Math.cos(r), Math.sin(r)], [-Math.sin(r), Math.cos(r)]];
  for (let k = 0; k < 3; k++) for (const u of [null, ...ways]) { // closer in a straight line, then along its own two sides
    const d: Point = [x - p[0], y - p[1]], go = u ? d[0] * u[0] + d[1] * u[1] : 1, by: Point = u ? [u[0] * go, u[1] * go] : d;
    let [ok, no] = [0, 1];
    if (good([p[0] + by[0], p[1] + by[1]])) ok = 1;
    else for (let i = 0; i < 9; i++) { const t = (ok + no) / 2; if (good([p[0] + by[0] * t, p[1] + by[1] * t])) ok = t; else no = t; }
    p = [p[0] + by[0] * ok, p[1] + by[1] * ok];
  }
  const whole = p.map((v) => Math.round(v * 1000)) as Point; // to the millimetre, as it is written down, and still in nothing
  return at([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([i, j]): Point => [(whole[0] + i) / 1000, (whole[1] + j) / 1000]).find(good) ?? p);
}

/** Whether a thing is small enough to go on a desk or a shelf, when somebody looks there. */
export const small = (f: Fixture) => f.kind === 'model' && tallOf(f) <= 0.8;
const REACH = 1.3; // m: what one puts things on by moving them over it on the plan. A wardrobe is higher
/** The same as `settle`, seen from above: a small thing goes on what is under it when there is room for it there, and else on the floor. */
export function rest(place: Place, room: Room | null, f: Fixture, floor: number, most?: number, load?: Load): Fixture | null {
  const tops = small(f) ? [...new Set((place.near.get(cell(...f.at)) ?? []).filter((o) => !o.step && o.top > floor + 0.05 && o.top <= floor + REACH && within(o, f.at)).map((o) => Math.round((o.top - floor) * 1000) / 1000))].sort((p, q) => q - p) : [];
  for (const up of tops) { const got = settle(place, null, { ...f, up }, floor, 0.4, load); if (got) return got; }
  return settle(place, room, { ...f, up: 0 }, floor, most, load);
}

const DEG = 180 / Math.PI, turnOf = (dx: number, dy: number) => Math.atan2(dx, -dy) * DEG; // the turn that makes a front, which faces down the plan at 0, face this way
/** The wall of the room that is nearest to a point: how far, and the way into the room from it. */
function wallBy(room: Room, [x, y]: Point): { far: number; into: Point; along: Point } {
  let best = { far: Infinity, into: [0, 1] as Point, along: [1, 0] as Point };
  for (const ring of [room.outline, ...room.holes]) ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 0.05) return;
    const u: Point = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], t = Math.max(0, Math.min(L, (x - p[0]) * u[0] + (y - p[1]) * u[1])), far = Math.hypot(x - p[0] - u[0] * t, y - p[1] - u[1] * t);
    if (far < best.far - 1e-9) { const n: Point = [-u[1], u[0]], m: Point = [p[0] + u[0] * L * 0.5 + n[0] * 0.02, p[1] + u[1] * L * 0.5 + n[1] * 0.02]; best = { far, along: u, into: holds(room, m) ? n : [-n[0], -n[1]] }; }
  });
  return best;
}
/** Which way a thing is put down: its back to a wall that is near, or else square to the room and facing whoever puts it there. */
export function turnFor(room: Room | null, at: Point, eye: Point, deep: number): number {
  const [dx, dy] = [eye[0] - at[0], eye[1] - at[1]];
  if (!room) return Math.round(turnOf(dx, dy) / 90) * 90;
  const { far, into, along } = wallBy(room, at);
  if (far < deep / 2 + 0.35) return turnOf(...into);
  const sides: Point[] = [into, along, [-into[0], -into[1]], [-along[0], -along[1]]];
  return turnOf(...sides.sort((p, q) => q[0] * dx + q[1] * dy - p[0] * dx - p[1] * dy)[0]);
}

/** Where somebody who looks this way would put a thing: on the floor they look at, or before what they look at, no more than `most` metres off. */
export function lookedAt(place: Place, at: Point, up: number, [dx, dy, dz]: [number, number, number], floor: number, most = 7): Point {
  let far = dz < -1e-6 ? (floor - up) / dz : Infinity;
  for (const b of place.boxes) { const t = meets(b, at, up, [dx, dy, dz]); if (t !== null && t < far) far = t; }
  const flat = Math.hypot(dx, dy) || 1, t = Math.max(0, Math.min(far, most / flat) - 0.02 / flat);
  return [at[0] + dx * t, at[1] + dy * t];
}
const DROP = 0.6; // m
/**
 * What somebody may mean to put a small thing on, best first: the top of a desk that they look at, or what is right under the place they look at, such as the shelf before the back of a bookcase,
 * the desk under a piece of wall, the sill before a window. Where, how high above the floor, and which way it lies. Nothing when it is the floor.
 */
export function topsAt(place: Place, at: Point, up: number, d: [number, number, number], floor: number, most = 4): { at: Point; up: number; rot: number }[] {
  const flat = Math.hypot(d[0], d[1]) || 1, out: { at: Point; up: number; rot: number }[] = [];
  let far = most / flat, first: Box | null = null;
  for (const b of place.boxes) { const t = meets(b, at, up, d); if (t !== null && t < far) { far = t; first = b; } }
  if (first) for (const back of d[2] < 0 && Math.abs(up + d[2] * far - first.top) < CLOSE ? [0] : [0.02, 0.1, 0.2]) { // a desk need not stand right against its wall
    const t = Math.max(0, far - back / flat), p: Point = [at[0] + d[0] * t, at[1] + d[1] * t], z = up + d[2] * t;
    const under = (place.near.get(cell(...p)) ?? []).filter((o) => !o.step && o.top > floor + 0.05 && o.top <= z + CLOSE && z - o.top <= DROP && within(o, p)).sort((x, y) => y.top - x.top);
    for (const o of under) if (!out.some((x) => Math.abs(x.up - o.top + floor) < CLOSE)) out.push({ at: p, up: o.top - floor, rot: Math.atan2(o.u[1], o.u[0]) * DEG });
  }
  return out;
}
/** A small thing on what somebody looks at, in line with it and facing them unless they `turned` it themselves. Null when there is nothing to stand on, or no room for it there. */
export function onto(place: Place, f: Fixture, at: Point, up: number, d: [number, number, number], floor: number, turned: boolean, load?: Load): Fixture | null {
  if (small(f)) for (const top of topsAt(place, at, up, d, floor)) {
    const rot = turned ? f.rot : top.rot + Math.round((turnOf(at[0] - top.at[0], at[1] - top.at[1]) - top.rot) / 90) * 90, got = settle(place, null, { ...f, up: top.up, at: top.at, rot }, floor, 0.5, load);
    if (got) return got;
  }
  return null;
}
/** The thing that somebody looks at, before anything else gets in the way. */
export function thingAt(b: Building, place: Place, at: Point, up: number, d: [number, number, number]): Thing | null {
  let best: Thing | null = null, far = Infinity;
  for (const o of place.boxes) { const t = meets(o, at, up, d); if (t !== null && t < far) far = t; }
  floorsOf(b).forEach((floor, level) => (b.levels[level].fixtures ?? []).forEach((f, i) => { if (loose(f)) for (const o of boxesOf(f, floor)) { const t = meets(o, at, up, d); if (t !== null && t < far + 1e-6) { far = t; best = { level, i }; } } }));
  return best;
}

/** What a door needs free on both sides, so that nobody has to climb over a sofa to get in. */
function ways(b: Building, level: number, floor: number): Box[] {
  const lv = b.levels[level], walls = wallsOf(lv);
  return (lv.openings ?? []).filter((o) => o.kind === 'door' || o.sill === undefined).map((o) => { const w = walls[o.wall], [p, q] = [pointOn(w, o.at), pointOn(w, o.at + o.width)], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return { c: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], u: [(q[0] - p[0]) / L, (q[1] - p[1]) / L], half: [L / 2, (w.thickness ?? b.wallThickness) / 2 + 0.9], low: floor, top: floor + 2 }; });
}
const INWARD = new Set(['table', 'chair', 'planter', 'model']); // these look right away from a wall too
/**
 * A good place for a thing in a room when nobody says where: its back to a wall, room to stand before it, no door or window blocked.
 * Null when the room has none.
 */
export function placeFor(b: Building, place: Place, level: number, room: Room, f: Fixture): Fixture | null {
  const floor = floorsOf(b)[level], tall = tallOf(f), front = 0.6, spots: { f: Fixture; worth: number }[] = [];
  const before = (x: Fixture): Box => { const r = ((x.rot ?? 0) * Math.PI) / 180, d = x.size[1] / 2 + front / 2; return { c: [x.at[0] + Math.sin(r) * d, x.at[1] - Math.cos(r) * d], u: [Math.cos(r), Math.sin(r)], half: [x.size[0] / 2, front / 2], low: floor + 0.05, top: floor + 1.7 }; };
  const keep = [...ways(b, level, floor), ...(b.levels[level].fixtures ?? []).filter((x) => loose(x) && !INWARD.has(x.kind) && holds(room, x.at)).map(before)]; // nor what stands before a desk or a cabinet that is there already
  const free = (x: Fixture) => { const own = before(x); return holds(room, own.c) && ![...place.near.get(cell(...own.c)) ?? []].some((o) => meet(own, o)); };
  const glass = (b.levels[level].openings ?? []).filter((o) => o.kind === 'window' && (o.sill ?? 0) < tall).map((o) => pointOn(wallsOf(b.levels[level])[o.wall], o.at + o.width / 2));
  if (!INWARD.has(f.kind)) for (const ring of [room.outline, ...room.holes]) ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < f.size[0]) return;
    const u: Point = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], m: Point = [(p[0] + q[0]) / 2 - u[1] * 0.02, (p[1] + q[1]) / 2 + u[0] * 0.02], n: Point = holds(room, m) ? [-u[1], u[0]] : [u[1], -u[0]];
    for (let s = f.size[0] / 2 + 0.005; s <= L - f.size[0] / 2; s += 0.15) { // from the corner on, as people do
      const at: Point = [p[0] + u[0] * s + n[0] * (f.size[1] / 2 + 0.005), p[1] + u[1] * s + n[1] * (f.size[1] / 2 + 0.005)];
      spots.push({ f: { ...f, at, rot: turnOf(...n) }, worth: Math.min(s, L - s) + (glass.some((g) => Math.hypot(g[0] - at[0], g[1] - at[1]) < 1.2) ? 2 : 0) });
    }
  });
  else { const { at } = clear([room.outline, room.holes]), { into } = wallBy(room, at); for (let r = 0; r < 4; r += 0.3) for (let k = 0, n = Math.max(1, Math.round(r * 16)); k < n; k++) { const a = (k * 2 * Math.PI) / n; spots.push({ f: { ...f, at: [at[0] + r * Math.cos(a), at[1] + r * Math.sin(a)], rot: turnOf(...into) }, worth: r }); } }
  if (small(f) && tallOf(f) < 0.4) for (const kind of ['desk', 'table', 'counter', 'cabinet', 'shelves']) for (const t of b.levels[level].fixtures ?? []) if (t.kind === kind && holds(room, t.at)) { // a mug belongs on a desk; what is as high as a seat may be one
    for (const up of [...new Set(boxesOf(t, 0).map((o) => o.top))].filter((v) => v > 0.05 && v <= REACH).sort((p, q) => q - p)) for (const air of [0.1, 0]) { // with some air round it, where there is room for that
      const got = settle(place, null, { ...f, at: t.at, rot: t.rot ?? 0, up, size: [f.size[0] + air, f.size[1] + air] }, floor, 0.9);
      if (got) return { ...got, size: f.size };
    }
  }
  if (f.kind === 'chair') for (const t of b.levels[level].fixtures ?? []) if ((t.kind === 'desk' || t.kind === 'table') && holds(room, t.at)) { // to where people sit, before the middle of the room
    const r = ((t.rot ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(r), Math.sin(r)], n = t.kind === 'desk' ? 1 : Math.max(1, Math.floor(t.size[0] / 0.7));
    for (const side of t.kind === 'desk' ? [-1] : [-1, 1]) for (let k = 0; k < n; k++) {
      const x = (((k + 0.5) / n - 0.5) * t.size[0]), y = side * (t.size[1] / 2 + f.size[1] / 2 - 0.1), at: Point = [t.at[0] + x * c - y * s, t.at[1] + x * s + y * c];
      if (holds(room, at) && stands(place, { ...f, at, rot: (t.rot ?? 0) + (side < 0 ? 180 : 0) }, floor)) return { ...f, at, rot: (t.rot ?? 0) + (side < 0 ? 180 : 0) };
    }
  }
  return spots.sort((x, y) => x.worth - y.worth).find((x) => holds(room, x.f.at) && free(x.f) && stands(place, x.f, floor, keep))?.f ?? null;
}

/** The building without a thing that somebody is carrying, and what one walks in meanwhile. */
export const without = (b: Building, t: Thing | null) => (t ? takeOut(b, t) : b);
export const worldFor = (b: Building, t: Thing | null = null) => placeOf(without(b, t));
/** The room a point of a floor is in. */
export const roomOf = (b: Building, level: number, p: Point) => roomsOf(b, b.levels[level]).find((r) => holds(r, p)) ?? null;

/**
 * Things put into a room, or taken out of it, in words, as the assistant does it: the room by its number or name, the thing by its name in the list, and how many.
 * `own` is a model of the visitor's own, already open; one that stands in the building already can be put down again by its name.
 * Each finds its place by itself. When only some of them fit, those are put in and the answer says how many. What is unclear changes nothing.
 */
export function furnish(b: Building, ask: { room: string; thing: string; count?: number; out?: boolean }, own?: Fixture): { b?: Building; room?: string; thing?: string; done?: number; now?: number; reason?: string } {
  const low = (s: string) => s.trim().toLowerCase(), { fits } = roomsNamed(b, ask.room), n = ask.count ?? 1;
  const model = own ?? b.levels.flatMap((lv) => lv.fixtures ?? []).find((f) => f.kind === 'model' && low(thingName(f)) === low(ask.thing));
  const what = own ? undefined : CATALOG.find((c) => low(c.name) === low(ask.thing)), called = what?.name ?? (model ? thingName(model) : ask.thing);
  if (!Number.isInteger(n) || n < 1 || n > 50) return { reason: 'count must be a whole number from 1 to 50.' };
  if (!fits.length) return { reason: `There is no room called "${ask.room}".` };
  if (fits.length > 1) return { reason: `${fits.length} rooms fit "${ask.room}": ${fits.slice(0, 8).map((x) => x.name).join('; ')}${fits.length > 8 ? '; and more' : ''}. Name one by its number.` };
  const { level, room, name } = fits[0], here = (x: Building) => (x.levels[level].fixtures ?? []).flatMap((f, i) => (loose(f) && holds(room, f.at) && low(thingName(f)) === low(called) ? [i] : []));
  if (!what && !model && !ask.out) return { reason: `There is no "${ask.thing}" to add. It can be ${CATALOG.map((c) => c.name).join(', ')}.` };
  let next = b, done = 0;
  if (ask.out) {
    const last = here(b).slice(-n), gone = new Set(last.flatMap((i) => [i, ...loadOf(b, { level, i }).on.keys()])); // the newest first, and what stands on them
    done = last.length;
    if (!done) return { reason: `There is no ${low(ask.thing)} in ${name}.` };
    next = withThings(b, level, (all) => all.filter((_, i) => !gone.has(i)));
  } else for (const place = placeOf(b), floor = floorsOf(b)[level]; done < n; done++) {
    const f = placeFor(next, place, level, room, what ? { kind: what.kind, size: what.size, at: room.at } : { ...model!, at: room.at, rot: 0, up: 0 });
    if (!f) break;
    next = add(next, level, f);
    for (const box of boxesOf(f, floor)) putIn(place.near, box);
  }
  if (!done) return { reason: `There is no place left for a ${low(called)} in ${name} where it would not stand in a door or a way.` };
  return { b: next, room: name, thing: called, done, now: here(next).length };
}
