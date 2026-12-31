// Walking through a building at eye height: where a person can stand, what stops them, and how stairs lead from floor to floor.
// No drawing here, so lib/walk.test.ts can walk every room of a building without a browser.
import { FillRule } from 'clipper2-ts';
import { grounds, outlineOf, pieces, pointOn, wallsOf, type Building, type Fixture, type Piece, type Point } from './building.ts';
import { roomsOf, shapes, type Room } from './rooms.ts';

export const EYE = 1.6; // metres above the feet
const R = 0.2; // half a person's width
export const STEP = 0.3; // the highest step up or down; a stair's are about 0.175
const HEAD = 1.75;
const FOOT = 0.1; // a foot reaches this far over a gap, as between a flight and its landing
const FAR = 25; // how far from the building a walk may go

/** Where a person stands: a point on the plan, and the height of their feet. */
export type Spot = { at: Point; feet: number };
export type Box = { c: Point; u: Point; half: Point; low: number; top: number; sky?: boolean; step?: boolean }; // sky: ground of a capture with nothing over it; step: of a stair or a landing
type Flat = { outline: Point[]; holes: Point[][]; top: number };
export type Place = { boxes: Box[]; near: Map<string, Box[]>; flats: Flat[]; middle: Point; reach: number };

export const cell = (x: number, y: number) => `${Math.floor(x)},${Math.floor(y)}`; // a metre square
/** Whether a point is in a ring or on its edge. Written out, not asked of Clipper, because a walk asks it at every step and a search for a way a million times. */
const inside = ([x, y]: Point, ring: Point[]) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j], over = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(over) < 1e-7 && x >= Math.min(ax, bx) - 1e-7 && x <= Math.max(ax, bx) + 1e-7 && y >= Math.min(ay, by) - 1e-7 && y <= Math.max(ay, by) + 1e-7) return true;
    if (ay > y !== by > y && over > 0 === by > ay) odd = !odd;
  }
  return odd;
};
/** How far a point is from the edge of an outline. */
export const away = ([x, y]: Point, ring: Point[]) => Math.min(...ring.map(([ax, ay], i) => {
  const [bx, by] = ring[(i + 1) % ring.length], [dx, dy] = [bx - ax, by - ay], t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}));
const squares = new WeakMap<Flat, Map<string, boolean | null>>(); // for each square metre of a floor: all of it, none of it, or (null) an edge goes through
/** Whether a floor is under this point. */
export function over(p: Point, f: Flat): boolean {
  const asked = (q: Point) => inside(q, f.outline) && !f.holes.some((h) => inside(q, h));
  let known = squares.get(f);
  if (!known) squares.set(f, known = new Map());
  const k = cell(...p);
  let all = known.get(k);
  if (all === undefined) {
    const mid: Point = [Math.floor(p[0]) + 0.5, Math.floor(p[1]) + 0.5];
    const near = [f.outline, ...f.holes].some((ring) => away(mid, ring) < 0.75);
    known.set(k, all = near ? null : asked(mid));
  }
  return all ?? asked(p);
}

/** The part of the plan a stair or a landing covers. */
function covers(f: Fixture): Point[] {
  const r = ((f.rot ?? 0) * Math.PI) / 180, [w, d] = [f.size[0] / 2, f.size[1] / 2];
  return ([[-w, -d], [w, -d], [w, d], [-w, d]] as Point[]).map(([x, y]) => [f.at[0] + x * Math.cos(r) - y * Math.sin(r), f.at[1] + x * Math.sin(r) + y * Math.cos(r)]);
}

/** What a stair comes up through, in the floor of a level: the stairs of the level below that reach it, and its own that go down. */
export function wells(b: Building, level: number): Point[][] {
  const under = b.levels[level - 1], stairs = (fs?: Fixture[]) => (fs ?? []).filter((f) => f.kind === 'stair' || f.kind === 'landing');
  if (!under) return [];
  const rise = under.height + (b.slab ?? 0.2), up = stairs(under.fixtures);
  return [...(up.some((f) => f.kind === 'stair' && (f.to ?? 0) > rise - STEP) ? up : []), ...stairs(b.levels[level].fixtures).filter((f) => (f.kind === 'stair' ? f.from ?? 0 : f.h ?? 1.4) < -0.01)].map(covers);
}

/** The pieces of a building, with its floors open where the stairs come through. A floor in two parts, or with a hole, is still one or more slabs. */
export function openPieces(b: Building, covered = false): Piece[] {
  let level = 0;
  return pieces(b, covered).flatMap((p) => {
    if (p.kind !== 'slab' || p.roof) return [p];
    const cut = wells(b, level++);
    return cut.length ? shapes([p.outline], cut, FillRule.NonZero).map(([outline, holes]) => ({ ...p, outline, holes })) : [p];
  });
}

/** Notes a box in each metre of the plan that it is in or beside. */
export function putIn(near: Place['near'], b: Box) {
  const [ex, ey] = [0, 1].map((k) => Math.abs(b.u[k]) * b.half[0] + Math.abs(b.u[1 - k]) * b.half[1] + R);
  for (let x = Math.floor(b.c[0] - ex); x <= b.c[0] + ex; x++) for (let y = Math.floor(b.c[1] - ey); y <= b.c[1] + ey; y++) { const k = cell(x, y), l = near.get(k); if (l) l.push(b); else near.set(k, [b]); }
}

/** Everything that can be stood on or walked into. */
export function placeOf(b: Building): Place {
  const all = openPieces(b), xs = b.levels.flatMap(outlineOf);
  const lo = [0, 1].map((k) => Math.min(...xs.map((p) => p[k]))), hi = [0, 1].map((k) => Math.max(...xs.map((p) => p[k])));
  const reach = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2 + FAR;
  const boxes = all.flatMap((p): Box[] => (p.kind === 'slab' || p.kind === 'solid' ? [] : [{ c: [p.center[0], -p.center[2]], u: [Math.cos(p.rotY), Math.sin(p.rotY)], half: [p.size[0] / 2, p.size[2] / 2], low: p.center[1] - p.size[1] / 2, top: p.center[1] + p.size[1] / 2, ...('step' in p && p.step && { step: true }) }]));
  const near: Place['near'] = new Map(); // what is in or beside each metre of the plan, so that a step does not look at the whole building
  for (const b of boxes) putIn(near, b);
  return {
    boxes, near,
    flats: [...all.flatMap((p): Flat[] => (p.kind === 'slab' ? [{ outline: p.outline, holes: p.holes ?? [], top: p.y + p.thickness }] : [])), ...grounds(b, reach + 1).map((g) => ({ outline: g.outline, holes: g.holes, top: g.y }))],
    middle: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2], reach,
  };
}

/** Where a point lies from a box: along it, and off its middle. */
const local = ([x, y]: Point, { c, u }: Box): Point => [(x - c[0]) * u[0] + (y - c[1]) * u[1], (y - c[1]) * u[0] - (x - c[0]) * u[1]];

/** The height a person at this point would stand at: the highest thing no more than a step above their feet. */
export function floorAt({ near, flats }: Place, p: Point, feet: number): number | null {
  const tops = [...flats.filter((f) => f.top <= feet + STEP && over(p, f)).map((f) => f.top),
    ...(near.get(cell(...p)) ?? []).filter((b) => b.top <= feet + STEP && local(p, b).every((v, k) => Math.abs(v) <= b.half[k] + FOOT)).map((b) => b.top)];
  return tops.length ? Math.max(...tops) : null;
}

/** What stands in the way of a person here: how deep they are in it, and the way out. */
function hit({ near: by }: Place, p: Point, feet: number): { deep: number; out: Point } | null {
  let worst: { deep: number; out: Point } | null = null;
  for (const b of by.get(cell(...p)) ?? []) {
    if (b.top <= feet + STEP || b.low >= feet + HEAD) continue;
    const [s, d] = local(p, b), near: Point = [Math.max(-b.half[0], Math.min(b.half[0], s)), Math.max(-b.half[1], Math.min(b.half[1], d))];
    let v: Point = [s - near[0], d - near[1]], gap = Math.hypot(...v), deep = R - gap;
    if (deep <= 1e-9) continue;
    if (gap < 1e-9) { // the middle of the person is in it: out by the nearest side
      const [ex, ey] = [b.half[0] - Math.abs(s), b.half[1] - Math.abs(d)];
      v = ex < ey ? [Math.sign(s) || 1, 0] : [0, Math.sign(d) || 1]; gap = 1; deep = R + Math.min(ex, ey);
    }
    if (!worst || deep > worst.deep) worst = { deep, out: [(v[0] * b.u[0] - v[1] * b.u[1]) / gap, (v[0] * b.u[1] + v[1] * b.u[0]) / gap] };
  }
  return worst;
}

/** Whether a person can stand here without touching anything. */
export const free = (place: Place, { at, feet }: Spot) => (hit(place, at, feet)?.deep ?? 0) < 1e-3;

/** Walk by [dx, dy]: along walls that are met at an angle, up and down stairs, never through anything or over an edge. */
export function walk(place: Place, from: Spot, [dx, dy]: Point): Spot {
  let now = from;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.05)); // short steps, so that no wall is jumped
  for (let i = 0; i < n; i++) {
    let at: Point = [now.at[0] + dx / n, now.at[1] + dy / n];
    const was = hit(place, now.at, now.feet)?.deep ?? 0;
    for (let k = 0; k < 4; k++) { const h = hit(place, at, now.feet); if (!h) break; at = [at[0] + h.out[0] * (h.deep + 1e-6), at[1] + h.out[1] * (h.deep + 1e-6)]; }
    const feet = floorAt(place, at, now.feet), still = hit(place, at, feet ?? now.feet)?.deep ?? 0;
    // someone who starts among furniture may walk out of it, not further in
    if (feet === null || now.feet - feet > STEP || (still > 1e-4 && still >= was) || Math.hypot(at[0] - now.at[0], at[1] - now.at[1]) > 0.3 || Math.max(Math.abs(at[0] - place.middle[0]), Math.abs(at[1] - place.middle[1])) > place.reach) break;
    now = { at, feet };
  }
  return now;
}

/**
 * Someone with a headset on takes real steps, and nothing here can stop those. Where they stand after one: under their head where a
 * person can stand, or else as near to it as walls and furniture let them. `blind`: their head has gone into a wall, or through one.
 */
export function follow(place: Place, spot: Spot, head: Point, up: number): { spot: Spot; blind: boolean } {
  const [dx, dy] = [head[0] - spot.at[0], head[1] - spot.at[1]], far = Math.hypot(dx, dy);
  if (far < 1e-4) return { spot, blind: false };
  const clear = sight(place, spot, Math.atan2(dy, dx), far, up, 0.03) >= far, feet = floorAt(place, head, spot.feet);
  if (clear && feet !== null && spot.feet - feet <= STEP && free(place, { at: head, feet })) return { spot: { at: head, feet }, blind: false };
  return { spot: walk(place, spot, [dx, dy]), blind: !clear };
}

/** How far one sees from here before something is in the way, up to `most`. Looked at every `each` metres, from `up` above the feet. */
export function sight(place: Place, { at, feet }: Spot, angle: number, most = 12, up = EYE, each = 0.1) {
  const u: Point = [Math.cos(angle), Math.sin(angle)];
  for (let s = each; s < most; s += each) {
    const p: Point = [at[0] + u[0] * s, at[1] + u[1] * s];
    if (place.near.get(cell(...p))?.some((b) => b.top > feet + up && b.low < feet + up && local(p, b).every((v, k) => Math.abs(v) <= b.half[k]))) return s;
  }
  return most;
}

/** Each room one can stand in: a free spot near its middle, straight in from a door where there is one, so that nobody is put behind an open door; and the way that shows most of it (radians, anticlockwise from the plan's right). */
export type Stand = Spot & { level: number; room: Room; look: number };
export function stands(b: Building, place: Place): Stand[] {
  let floor = b.base ?? 0;
  return b.levels.flatMap((lv, level) => {
    const feet = floor;
    floor += lv.height + (b.slab ?? 0.2);
    const walls = wallsOf(lv), doors = (lv.openings ?? []).filter((o) => o.kind === 'door' || o.sill === undefined).flatMap((o) => [1, -1].map((k) => pointOn(walls[o.wall], o.at + o.width / 2, k * ((walls[o.wall].thickness ?? b.wallThickness) / 2 + R + 0.05)))); // a step in from each
    return roomsOf(b, lv).flatMap((room): Stand[] => {
      const xs = room.outline.map((p) => p[0]), ys = room.outline.map((p) => p[1]), mid: Point = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      const [w, d] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)], grid: Point[] = [];
      for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) grid.push([mid[0] + w * (i / 12 - 0.5), mid[1] + d * (j / 12 - 0.5)]);
      grid.sort((p, q) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) - Math.hypot(q[0] - mid[0], q[1] - mid[1]));
      const own = (p: Point) => Math.abs(p[0] - mid[0]) <= w / 2 && Math.abs(p[1] - mid[1]) <= d / 2 && inside(p, room.outline) && !room.holes.some((h) => inside(p, h));
      const from = doors.filter((p) => own(p) && free(place, { at: p, feet })), straightIn = (p: Point) => from.some(([x, y]) => { const n = Math.ceil(Math.hypot(p[0] - x, p[1] - y) / 0.1); for (let i = 1; i < n; i++) if (!free(place, { at: [x + ((p[0] - x) * i) / n, y + ((p[1] - y) * i) / n], feet })) return false; return true; });
      let at: Point | undefined;
      for (const p of grid) if (own(p) && floorAt(place, p, feet) === feet && free(place, { at: p, feet })) { at ??= p; if (!from.length || straightIn(p)) { at = p; break; } }
      if (!at) return []; // full of furniture, or a shaft
      const ways = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8), far = ways.map((a) => sight(place, { at, feet }, a));
      const look = far.map((_, i) => [-2, -1, 0, 1, 2].reduce((s, k) => s + far[(i + k + 16) % 16], 0)), best = look.indexOf(Math.max(...look)); // over all one sees at once, not down one line into a corner
      return [{ at, feet, level, room, look: ways[best] }];
    });
  });
}

/** The room a person is in, or null: outside, or between rooms. In a doorway upstairs that is not the room below it. */
export function roomAt(all: Stand[], { at, feet }: Spot): Stand | null {
  const floor = Math.max(...all.map((s) => (s.feet < feet + 0.01 ? s.feet : -Infinity))); // stood on, or left behind on the way up
  return all.filter((s) => s.feet >= floor && feet > s.feet - STEP && inside(at, s.room.outline) && !s.room.holes.some((h) => inside(at, h))).sort((a, z) => z.feet - a.feet)[0] ?? null;
}
/** The room a person is in, or the nearest one: somebody in a doorway, or in front of the building, sees into it all the same. */
export function roomBy(all: Stand[], spot: Spot): Stand | null {
  const here = roomAt(all, spot);
  if (here) return here;
  const far = all.map((s) => Math.hypot(away(spot.at, s.room.outline), spot.feet - s.feet));
  return all[far.indexOf(Math.min(...far))] ?? null;
}

const FLIGHT = 3; // metres: how much further away a room on another floor counts, than one on this floor
/** The rooms round about, the nearest first: those of this floor, and in a room with stairs also those of the floor that they lead to. Then the rest of the floors above and below, of which nothing is `seen` from here, so that they are ready when somebody gets there. */
export function around(b: Building, all: Stand[], here: Stand): { s: Stand; seen: boolean }[] {
  const meets = (level: number) => !!b.levels[level] && wells(b, level).some((w) => inside([w.reduce((s, p) => s + p[0], 0) / w.length, w.reduce((s, p) => s + p[1], 0) / w.length], here.room.outline));
  const up = meets(here.level + 1), down = meets(here.level), seen = (s: Stand) => s.level === here.level || (s.level > here.level ? up : down), far = (s: Stand) => Math.hypot(s.at[0] - here.at[0], s.at[1] - here.at[1]) + (s.level === here.level ? 0 : FLIGHT);
  return all.filter((s) => Math.abs(s.level - here.level) < 2).map((s) => ({ s, seen: seen(s), far: far(s) })).sort((x, y) => +y.seen - +x.seen || x.far - y.far);
}

/** Which room to get ready next, and which are to make place for it. `near`: the rooms, the most wanted first; `has`: what one takes that is there already, and whether it is as it should be; `most`: what all may take together. A room makes place only for one that is wanted more, so none comes and goes in turns. */
export function nextOf<T>(near: T[], has: (r: T) => { bytes: number; done: boolean } | undefined, most: number): { next?: T; off: T[] } {
  const at = near.findIndex((r) => !has(r)?.done), off: T[] = [];
  if (at < 0) return { off };
  let sum = near.reduce((s, r, i) => s + (i === at ? 0 : has(r)?.bytes ?? 0), 0);
  for (let i = near.length - 1; i > at && sum > most; i--) { const bytes = has(near[i])?.bytes; if (bytes) { sum -= bytes; off.push(near[i]); } }
  return sum > most ? { off: [] } : { next: near[at], off };
}
