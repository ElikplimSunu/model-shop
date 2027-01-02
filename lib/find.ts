// Finding one's way in a building: what a person is looking at, what there is to look for, and the way there on foot.
// Like lib/walk.ts, no drawing here: lib/find.test.ts asks the demo clinic without a browser.
import { leavesOf, partsOf, pointOn, straights, wallsOf, type Building, type Fixture, type Point } from './building.ts';
import { floorsOf, heightOf, markOf, nameOf, type Part } from './edit.ts';
import { holds, roomsOf, type Room } from './rooms.ts';
import { floorAt, free, over, STEP, walk, type Box, type Place, type Spot, type Stand } from './walk.ts';

export type Eye = { at: Point; up: number; look: number; tilt: number }; // radians: anticlockwise from the plan's right, and up from level
export type Sight = Box & { level: number; part?: Part; leaf?: boolean; thing?: string; i?: number }; // leaf: of a door, standing open; i: which of the floor's things it is a part of
/** What someone sees in the middle of their view: its name, its sizes, and whether the reading of it was in doubt. */
export type Seen = { name: string; size: string; doubt: boolean; level: number; part?: Part; far: number };

export const called = (r: Room) => [r.number, r.name].filter(Boolean).join(' ') || 'Room without a name';
/** Every room of the building, and those that somebody means by a number or a name as the page shows it. */
export function roomsNamed(b: Building, words: string) {
  const low = (s: string) => s.trim().toLowerCase(), want = low(words), every = b.levels.flatMap((lv, level) => roomsOf(b, lv).map((room) => ({ level, room, name: called(room) })));
  return { every, fits: [(r: Room) => low(r.number ?? '') === want || low(called(r)) === want, (r: Room) => low(r.name ?? '') === want, (r: Room) => !!want && low(called(r)).includes(want)].map((f) => every.filter((x) => f(x.room))).find((l) => l.length) ?? [] };
}
const THINGS: Record<string, string> = { wc: 'Toilet', stair: 'Stairs', planter: 'Plant', basin: 'Washbasin', counter: 'Worktop' };
/** What people call a piece of furniture or a fitting. */
export const thingName = (f: Fixture) => f.name || (f.kind === 'bed' && f.size[0] < 1.2 && 'Single bed') || THINGS[f.kind] || f.kind.replace(/^./, (x) => x.toUpperCase());
const m = (v: number) => `${v.toFixed(2)} m`;

/** Everything that can be looked at, as boxes. A door is one too, though one walks through it: a little thicker than its wall, so that it is met first. */
export function sightsOf(b: Building): Sight[] {
  const floors = floorsOf(b);
  return b.levels.flatMap((lv, level) => {
    const low = floors[level], walls = wallsOf(lv), out: Sight[] = [];
    const along = (from: Point, to: Point, half: number, z: [number, number], of: Partial<Sight>, more: [number, number] = [0, 0]) => {
      const L = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (L < 1e-6) return;
      const u: Point = [(to[0] - from[0]) / L, (to[1] - from[1]) / L], mid = (L + more[1] - more[0]) / 2;
      out.push({ c: [from[0] + u[0] * mid, from[1] + u[1] * mid], u, half: [(L + more[0] + more[1]) / 2, half], low: low + z[0], top: low + z[1], level, ...of });
    };
    walls.forEach((w, i) => { for (const p of straights(w, b.wallThickness)) along(p.from, p.to, (w.thickness ?? b.wallThickness) / 2, [0, lv.height], { part: { level, kind: 'wall', i } }); });
    (lv.openings ?? []).forEach((o, i) => {
      const w = walls[o.wall], part: Part = { level, kind: 'opening', i }, z = o.kind === 'door' ? 0 : o.sill ?? 0;
      along(pointOn(w, o.at), pointOn(w, o.at + o.width), (w.thickness ?? b.wallThickness) / 2 + 0.02, [z, z + o.height], { part });
      if (!z) for (const { hinge, tip } of leavesOf(w, o, b.wallThickness)) along(hinge, tip, 0.04, [0, o.height], { part, leaf: true });
    });
    for (const [i, f] of (lv.fixtures ?? []).entries()) {
      const r = ((f.rot ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(r), Math.sin(r)], name = thingName(f);
      for (const [x0, x1, y0, y1, z0, z1] of partsOf(f)) { const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2]; out.push({ c: [f.at[0] + x * c - y * s, f.at[1] + x * s + y * c], u: [c, s], half: [(x1 - x0) / 2, (y1 - y0) / 2], low: low + z0, top: low + z1, level, i, thing: `${name}|${m(f.size[0])} by ${m(f.size[1])}` }); }
    }
    return out;
  });
}

/** How far along a look a box is met, or null. One that the eye is in is looked through. */
export function meets(b: Box, [x, y]: Point, z: number, [dx, dy, dz]: [number, number, number]): number | null {
  let [near, far] = [1e-6, Infinity];
  const [px, py] = [x - b.c[0], y - b.c[1]];
  for (const [p, d, lo, hi] of [[px * b.u[0] + py * b.u[1], dx * b.u[0] + dy * b.u[1], -b.half[0], b.half[0]], [py * b.u[0] - px * b.u[1], dy * b.u[0] - dx * b.u[1], -b.half[1], b.half[1]], [z, dz, b.low, b.top]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return null; continue; }
    const [t0, t1] = [(lo - p) / d, (hi - p) / d];
    near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
    if (near > far) return null;
  }
  return near > 1e-6 ? near : null;
}

/** What is in the middle of the view. The floor and the ceiling say the room's area and height. */
export function seen(b: Building, sights: Sight[], eye: Eye, rooms: Room[][]): Seen | null {
  const floors = floorsOf(b), level = Math.max(0, floors.findLastIndex((f) => eye.up >= f)), lv = b.levels[level];
  const flat = Math.cos(eye.tilt), d: [number, number, number] = [Math.cos(eye.look) * flat, Math.sin(eye.look) * flat, Math.sin(eye.tilt)];
  const room = (p: Point, l = level) => rooms[l].find((r) => holds(r, p));
  let best: Sight | null = null, far = Infinity;
  for (const s of sights) { const t = meets(s, eye.at, eye.up, d); if (t !== null && t < far) { far = t; best = s; } }
  const end = d[2] < 0 ? (floors[level] - eye.up) / d[2] : d[2] > 0 ? (floors[level] + lv.height - eye.up) / d[2] : Infinity; // where the look comes to the floor or the ceiling
  if (end < far) {
    const r = room([eye.at[0] + d[0] * end, eye.at[1] + d[1] * end]);
    return r ? { name: d[2] < 0 ? `Floor of ${called(r)}` : 'Ceiling', size: d[2] < 0 ? `${r.area.toFixed(1)} m²` : `${m(lv.height)} above the floor${lv.assumed ? ' (assumed)' : ''}`, doubt: false, level, far: end } : null;
  }
  if (!best) return null;
  if (best.thing) { const [name, size] = best.thing.split('|'); return { name, size, doubt: false, level: best.level, far }; }
  const part = best.part!, on = b.levels[part.level], w = wallsOf(on)[part.kind === 'opening' ? on.openings![part.i].wall : part.i], mark = markOf(on, part), t = w.thickness ?? b.wallThickness;
  const doubt = mark?.sure === false && !mark.checked;
  if (part.kind !== 'opening') return { name: nameOf(on, part), size: `${m(w.length)} long, ${m(t)} thick`, doubt, level: part.level, part, far };
  const o = on.openings![part.i], sides = [1, -1].map((k) => pointOn(w, o.at + o.width / 2, k * (t / 2 + 0.15))).sort((p, q) => Math.hypot(q[0] - eye.at[0], q[1] - eye.at[1]) - Math.hypot(p[0] - eye.at[0], p[1] - eye.at[1])); // the far side first
  const to = o.kind === 'window' ? null : room(sides[0], part.level);
  return { name: `${nameOf(on, part)}${to ? ` to ${called(to)}` : o.kind !== 'window' && w.exterior && room(sides[1], part.level) ? ' to the outside' : ''}`, size: `${m(o.width)} wide, ${heightOf(o).replace(/\.$/, '')}`, doubt, level: part.level, part, far };
}

/**
 * Where someone who points at the floor would stand: on the first thing their line meets, if that is a floor, a stair or a landing and there
 * is room for them. No spot where it meets a wall, a window or furniture. `far` is how far the line goes until it meets something.
 */
export function landing(place: Place, at: Point, up: number, d: [number, number, number], feet: number, most = 14): { spot: Spot | null; far: number } {
  let far = most, on: { top: number; box?: Box } | null = null;
  for (const b of place.boxes) { const t = meets(b, at, up, d); if (t !== null && t < far) { far = t; on = { top: b.top, box: b }; } }
  for (const f of place.flats) {
    const t = (f.top - up) / d[2];
    if (t > 1e-6 && t < far && over([at[0] + d[0] * t, at[1] + d[1] * t], f)) { far = t; on = d[2] < 0 ? { top: f.top } : null; } // from below it is a ceiling
  }
  const p: Point = [at[0] + d[0] * far, at[1] + d[1] * far];
  if (!on || (on.box && (on.top - (up + d[2] * far) > STEP || !(on.box.step || Math.abs(on.top - feet) <= STEP)))) return { spot: null, far }; // the side of something high, or the top of a table
  const spot = walk(place, { at: p, feet: on.top }, [0, 0]); // who points close to a wall stands beside it, not in it
  return { spot: free(place, spot) && Math.hypot(spot.at[0] - p[0], spot.at[1] - p[1]) < 0.4 ? spot : null, far };
}

/** A place one can ask for, with every spot that will do: any of five toilets, or either side of a door. */
export type Goal = { name: string; at: (Spot & { level: number; look: number })[] };

/** What one can ask the way to: every room by its number and name, names that several rooms share, and doors by their mark. */
export function goalsOf(b: Building, place: Place, rooms: Stand[]): Goal[] {
  const all = new Map<string, Goal>(), floors = floorsOf(b);
  const add = (name: string, at: Goal['at'][number]) => { const k = name.toLowerCase(), g = all.get(k); if (g) g.at.push(at); else all.set(k, { name, at: [at] }); };
  const many = new Set(rooms.map((r) => r.room.name).filter((n, i, all) => n && all.indexOf(n) !== i)); // names that several rooms have: the nearest of them will do
  for (const { room, level, at, feet, look } of rooms) {
    if (room.name || room.number) add(called(room), { at, feet, level, look });
    if (room.number && many.has(room.name)) add(room.name!, { at, feet, level, look });
  }
  b.levels.forEach((lv, level) => {
    const walls = wallsOf(lv);
    for (const o of lv.openings ?? []) {
      if (o.kind === 'window' || !o.tag) continue;
      const w = walls[o.wall], mid = pointOn(w, o.at + o.width / 2);
      for (const k of [1, -1]) { const at = pointOn(w, o.at + o.width / 2, k * ((w.thickness ?? b.wallThickness) / 2 + 0.45)), s = { at, feet: floors[level], level, look: Math.atan2(mid[1] - at[1], mid[0] - at[0]) }; if (free(place, s) && floorAt(place, s.at, s.feet) === s.feet) add(`Door ${o.tag}`, s); }
    }
  });
  return [...all.values()];
}

/** What somebody typed: the whole name, else the one name that holds it. */
export function goalFor(goals: Goal[], typed: string): Goal | null {
  const q = typed.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return null;
  const word = (g: Goal) => ` ${g.name.toLowerCase()}`;
  return goals.find((g) => g.name.toLowerCase() === q) ?? goals.find((g) => word(g).includes(` ${q}`)) ?? goals.find((g) => word(g).includes(q)) ?? null;
}

const flatly = (p: Spot, q: Spot) => Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1]);

/**
 * The shortest way on foot to the nearest of these spots, through doors and over stairs, as corners to walk between; null when there is none.
 * Looked for from both ends in turn, so that a room nobody can get into is known as soon as that room has been searched, not the whole site round it.
 * In steps of 20 cm, and when that finds nothing, of 10: furniture may leave less room.
 */
export function wayTo(place: Place, from: Spot, to: Spot[]): Spot[] | null {
  for (const step of [0.2, 0.1]) {
    const there = search(place, [from], to, step), back = search(place, to, [from], step);
    for (;;) {
      const a = there.next(); if (a.done) { if (a.value) return a.value; break; }
      const z = back.next(); if (z.done) { if (z.value) return z.value.reverse(); break; }
    }
  }
  return null;
}

const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]], SQUARE = 16384; // steps of 10 cm: more than a kilometre and a half each way

/** One of the two: it stops for the other after every thousand places. Written plainly, with numbers for keys: on a large floor it looks at a million places. */
function* search(place: Place, from: Spot[], to: Spot[], G: number): Generator<undefined, Spot[] | null> {
  type Node = { i: number; j: number; feet: number; gone: number; all: number; back: Node | null };
  const [ox, oy] = from[0].at, x = (i: number) => ox + i * G, y = (j: number) => oy + j * G, key = (i: number, j: number) => (i + SQUARE / 2) * SQUARE + j + SQUARE / 2;
  const left = (i: number, j: number, feet: number) => { let least = Infinity; for (const g of to) least = Math.min(least, Math.hypot(x(i) - g.at[0], y(j) - g.at[1], 1.6 * Math.max(0, Math.abs(feet - g.feet) - 0.3))); return least; };
  const heap: Node[] = [];
  const put = (n: Node) => { let k = heap.push(n) - 1; while (k) { const up = (k - 1) >> 1; if (heap[up].all <= n.all) break; heap[k] = heap[up]; k = up; } heap[k] = n; };
  const take = () => { // the one that promises the shortest way
    const top = heap[0], last = heap.pop()!, n = heap.length;
    if (!n) return top;
    let k = 0;
    for (let c = 1; c < n; c = 2 * k + 1) { if (c + 1 < n && heap[c + 1].all < heap[c].all) c++; if (heap[c].all >= last.all) break; heap[k] = heap[c]; k = c; }
    heap[k] = last;
    return top;
  };
  const can = new Map<number, number>();
  const step = (i: number, j: number, feet: number) => { // how high one stands there, coming from this height; NaN where one cannot
    const k = key(i, j) * 32768 + Math.round(feet * 50) + 16384, got = can.get(k);
    if (got !== undefined) return got;
    const at: Point = [x(i), y(j)], f = Math.max(Math.abs(at[0] - place.middle[0]), Math.abs(at[1] - place.middle[1])) < place.reach ? floorAt(place, at, feet) : null;
    const up = f === null || feet - f > STEP || !free(place, { at, feet: f }) ? NaN : f;
    can.set(k, up);
    return up;
  };
  const best = new Map<number, number>(), once = (i: number, j: number, feet: number) => key(i, j) * 1024 + Math.round(feet / 0.5) + 512; // the shortest way so far to each place, on each floor; -1 once it is settled
  for (const s of from) { const i = Math.round((s.at[0] - ox) / G), j = Math.round((s.at[1] - oy) / G); put({ i, j, feet: s.feet, gone: 0, all: 0, back: null }); best.set(once(i, j, s.feet), 0); }
  for (let n = 1; heap.length && n < 2_000_000; n++) {
    if (n % 1000 === 0) yield;
    const now = take(), k = once(now.i, now.j, now.feet);
    if (best.get(k) === -1) continue;
    best.set(k, -1);
    for (const g of to) if (Math.abs(g.feet - now.feet) < 0.05 && Math.hypot(x(now.i) - g.at[0], y(now.j) - g.at[1]) < 0.2) {
      const path: Spot[] = [g];
      let first = now;
      for (let p: Node | null = now; p; p = p.back) { first = p; if (p.back) path.push({ at: [x(p.i), y(p.j)], feet: p.feet }); }
      path.push(from.find((s) => s.feet === first.feet && Math.hypot(s.at[0] - x(first.i), s.at[1] - y(first.j)) < G)!);
      return straighten(place, path.reverse());
    }
    for (const d of AROUND) {
      const i = now.i + d[0], j = now.j + d[1], feet = step(i, j, now.feet);
      if (Number.isNaN(feet) || (d[0] && d[1] && Number.isNaN(step(i, now.j, now.feet) + step(now.i, j, now.feet)))) continue; // blocked, or it would cut a corner
      const q = once(i, j, feet), gone = now.gone + (d[0] && d[1] ? G * Math.SQRT2 : G), was = best.get(q);
      if (was !== undefined && was <= gone) continue;
      best.set(q, gone);
      put({ i, j, feet, gone, all: gone + left(i, j, feet), back: now });
    }
  }
  return null;
}

/** Which of these places nobody can walk to from there without leaving the room. */
export function cutOff(place: Place, room: Room, from: Spot, to: Spot[]): Spot[] {
  let left = to;
  for (const G of [0.2, 0.1]) { // as in wayTo
    const been = new Set<string>(), next: [number, number][] = [[0, 0]], [x, y] = from.at;
    for (let n = next.pop(); n && left.length; n = next.pop()) {
      const [i, j] = n, p: Point = [x + i * G, y + j * G], k = `${i},${j}`;
      if (been.has(k)) continue;
      been.add(k);
      if ((i || j) && !(holds(room, p) && floorAt(place, p, from.feet) === from.feet && free(place, { at: p, feet: from.feet }))) continue;
      left = left.filter((g) => Math.hypot(g.at[0] - p[0], g.at[1] - p[1]) >= 0.2);
      next.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
    }
    if (!left.length) break;
  }
  return left;
}

/** Fewer corners: of the places a way goes through, those that one cannot walk straight past. On stairs every step stays. */
function straighten(place: Place, path: Spot[]): Spot[] {
  const clear = (a: Spot, z: Spot) => {
    if (Math.abs(a.feet - z.feet) > 1e-6) return false;
    const n = Math.ceil(flatly(a, z) / 0.1);
    for (let i = 1; i < n; i++) { const s = { at: [a.at[0] + ((z.at[0] - a.at[0]) * i) / n, a.at[1] + ((z.at[1] - a.at[1]) * i) / n] as Point, feet: a.feet }; if (floorAt(place, s.at, s.feet) !== a.feet || !free(place, s)) return false; }
    return true;
  };
  const out = [path[0]];
  for (let i = 0; i < path.length - 1;) {
    let [lo, hi] = [i + 1, path.length - 1];
    if (!clear(path[i], path[hi])) { // the furthest one in plain walking: tried in strides that double, then narrowed
      let k = 1;
      while (i + k < path.length - 1 && clear(path[i], path[i + k])) { lo = i + k; k *= 2; }
      hi = Math.min(i + k, path.length - 1);
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (clear(path[i], path[mid])) lo = mid; else hi = mid; }
      hi = lo;
    }
    out.push(path[hi]); i = hi;
  }
  return out;
}

/** The metres of a way, up and down stairs too. */
export const longOf = (way: Spot[]) => way.slice(1).reduce((s, p, i) => s + Math.hypot(flatly(p, way[i]), p.feet - way[i].feet), 0);

/** What is left of a way for someone who stands here: from the nearest point on it. Null when they have left it by more than `off` metres. */
export function restOf(way: Spot[], here: Spot, off = 1.5): Spot[] | null {
  let best = { gap: off, i: -1 };
  way.slice(1).forEach((q, i) => {
    const p = way[i], [dx, dy] = [q.at[0] - p.at[0], q.at[1] - p.at[1]], k = Math.max(0, Math.min(1, ((here.at[0] - p.at[0]) * dx + (here.at[1] - p.at[1]) * dy) / (dx * dx + dy * dy || 1)));
    const gap = Math.hypot(here.at[0] - p.at[0] - dx * k, here.at[1] - p.at[1] - dy * k) + Math.abs(here.feet - p.feet - (q.feet - p.feet) * k);
    if (gap < best.gap) best = { gap, i };
  });
  return best.i < 0 ? null : [here, ...way.slice(best.i + 1)];
}
