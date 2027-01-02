// A building out of rooms that somebody named: "a living room 5 by 4, the kitchen beside it". A model sends the rooms, each a rectangle with its
// clear size, and the walls, doors and windows follow from them here, by fixed rules. What was not said is assumed, and `notes` says so.
import { area, outlineOf, pointOn, problems, wallsOf, type Building, type Fixture, type Level, type Opening, type Point } from './building.ts';
import { floorsOf } from './edit.ts';
import { add, boxesOf, CATALOG, placeFor, stands } from './furnish.ts';
import { called, cutOff, roomsNamed } from './find.ts';
import { bare, laid } from './layout.ts';
import { holds, roomsOf, type Room } from './rooms.ts';
import { free, placeOf, putIn, stands as standsIn, type Box, type Place, type Spot } from './walk.ts';

export type Asked = { name: string; x: number; y: number; width: number; depth: number; windows?: number };
export type Plan = {
  name: string; roof?: 'flat' | 'gable' | 'hip'; empty?: boolean; // without the furniture
  asked?: string; // what somebody said they want, word for word: small models forget a room, and this finds out
  floors: { name?: string; height?: number; rooms: (Omit<Asked, 'x' | 'y'> & { x?: number; y?: number })[]; doors?: { from: string; to: string; open?: boolean }[] }[]; // no places: lib/layout.ts finds them
};
type Floor = Omit<Plan['floors'][number], 'rooms'> & { rooms: Asked[] };

const OUT = 0.25, IN = 0.12, SLAB = 0.2; // m: outside walls, inside walls, and the floor between two storeys
const NEAR = 0.3; // m: edges closer than this are meant to be one wall; who leaves out the walls between rooms is off by so much
const DOOR = 0.9, LEAST = DOOR + 0.16; // m: a door, and the shortest wall that takes one
const mm = (v: number) => Math.round(v * 1000) / 1000, m = (v: number) => `${+v.toFixed(2)} m`, low = (s: string) => s.trim().toLowerCase();
/** What a room is for, by its name. */
export const IS = {
  hall: /hall|corridor|passage|landing|lobby|foyer/i, way: /hall|corridor|passage|landing|lobby|foyer|reception|entrance|stair/i, living: /living|lounge|sitting|family|kitchen|dining|open/i, bed: /bed/i,
  wet: /bath|shower|toilet|\bwc\b|washroom|restroom|powder|ensuite|en-suite/i, dark: /store|storage|closet|pantry|cupboard|plant room|server|stair/i,
};
const { way: WAY, living: LIVING, wet: WET, dark: DARK } = IS;

/** What a room of this name usually holds. The first line that fits counts. */
const USUAL: [RegExp, (m2: number) => [string, number][]][] = [
  [WET, () => [['Toilet', 1], ['Washbasin', 1]]],
  [/bed/i, (a) => [[a < 9 ? 'Single bed' : 'Bed', 1], ['Wardrobe', 1]]],
  [/living|lounge|sitting|family/i, (a) => [['Sofa', 1], ['Armchair', 1], ['Shelves', 1], ...(a > 20 ? [['Table', 1], ['Chair', 4]] as [string, number][] : []), ['Plant', 1]]],
  [/kitchen/i, (a) => [['Worktop', 1], ['Sink', 1], ['Fridge', 1], ...(a > 11 ? [['Table', 1], ['Chair', 4]] as [string, number][] : [])]],
  [/dining|meeting|conference|board/i, () => [['Table', 1], ['Chair', 6]]],
  [/office|study|work|studio/i, (a) => { const n = Math.max(1, Math.min(12, Math.floor(a / 7))); return [['Desk', n], ['Chair', n], ['Cabinet', 1]]; }],
  [/class/i, (a) => { const n = Math.min(12, Math.floor(a / 5)); return [['Desk', n], ['Chair', n]]; }],
  [/store|storage|pantry|closet/i, () => [['Shelves', 1]]],
  [/reception|lobby|waiting/i, () => [['Desk', 1], ['Chair', 3], ['Plant', 1]]],
];

/** One number for all edges that are meant to be one wall: the one that most of them have. */
function together(all: number[]): (v: number) => number {
  const sorted = [...all].sort((a, z) => a - z), groups: number[][] = [];
  for (const v of sorted) { const g = groups.at(-1); if (g && v - g[0] < NEAR) g.push(v); else groups.push([v]); }
  const to = groups.map((g) => ({ g, at: [...new Set(g)].sort((a, z) => g.filter((v) => v === z).length - g.filter((v) => v === a).length || a - z)[0] }));
  return (v) => to.find(({ g }) => g.includes(v))!.at;
}

type Edges = { x0: number; x1: number; y0: number; y1: number }; // a room, by the number of its grid lines
type Stretch = { a: number; b: number | null; side: -1 | 0 | 1; way: 0 | 1; line: number; from: number; to: number }; // a wall between two rooms, or a room and outside: on which grid line, and from which to which. way 0: it runs along x; side: whether the room is after or before the line, when outside is on the other side

const titled = (f: { name?: string }, i: number) => f.name?.trim() || (i ? `Floor ${i + 1}` : 'Ground floor');

/** One floor on the grid that all floors share: whose each cell is, every stretch of wall, and the way round it. Or why not. */
function gridOf(f: Floor, i: number, xs: number[], ys: number[], sx: (v: number) => number, sy: (v: number) => number, issues: string[]) {
  const where = titled(f, i), seen = new Map<string, number>(), before = issues.length;
  const named = f.rooms.map((r) => ({ ...r, name: r.name.trim() || 'Room' })), twice = new Set(named.map((r) => low(r.name)).filter((n, k, all) => all.indexOf(n) !== k));
  const rooms = named.map((r) => { const n = low(r.name); if (!twice.has(n)) return r; seen.set(n, (seen.get(n) ?? 0) + 1); return { ...r, name: `${r.name} ${seen.get(n)}` }; });
  const at = rooms.map((r): Edges => ({ x0: xs.indexOf(sx(r.x)), x1: xs.indexOf(sx(mm(r.x + r.width))), y0: ys.indexOf(sy(r.y)), y1: ys.indexOf(sy(mm(r.y + r.depth))) }));
  const nx = xs.length - 1, ny = ys.length - 1, cells = Array.from({ length: nx }, () => Array<number>(ny).fill(-1)), cell = (x: number, y: number) => cells[x]?.[y] ?? -1;
  const clash = new Set<string>();
  at.forEach((r, k) => { for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) {
    const other = cells[x][y];
    if (other < 0) cells[x][y] = k;
    else if (!clash.has(`${other} ${k}`)) { clash.add(`${other} ${k}`); const o = at[other];
      issues.push(`${where}: ${rooms[k].name} and ${rooms[other].name} are in the same place, by ${m(xs[Math.min(r.x1, o.x1)] - xs[Math.max(r.x0, o.x0)])} along x and ${m(ys[Math.min(r.y1, o.y1)] - ys[Math.max(r.y0, o.y0)])} along y.`); }
  } });
  if (issues.length > before) return null;

  // every stretch of wall: between two cells that are not of one room
  const stretches: Stretch[] = [], put = (p: number, q: number, way: 0 | 1, line: number, k: number) => {
    if (p === q) return;
    const [a, b] = p < 0 ? [q, null] : [p, q < 0 ? null : q], side = p < 0 ? 1 : q < 0 ? -1 : 0, had = stretches.find((s) => s.way === way && s.line === line && s.to === k && s.a === a && s.b === b && s.side === side);
    if (had) had.to = k + 1; else stretches.push({ a, b, side, way, line, from: k, to: k + 1 });
  };
  for (let y = 0; y <= ny; y++) for (let x = 0; x < nx; x++) put(cell(x, y - 1), cell(x, y), 0, y, x);
  for (let x = 0; x <= nx; x++) for (let y = 0; y < ny; y++) put(cell(x - 1, y), cell(x, y), 1, x, y);

  // all of it in one piece
  const reached = new Set([0]);
  for (let more = true; more;) { more = false; for (const s of stretches) if (s.b !== null && reached.has(s.a) !== reached.has(s.b)) { reached.add(s.a); reached.add(s.b); more = true; } }
  rooms.forEach((r, k) => { if (reached.has(k)) return;
    const gaps = [...reached].map((o) => ({ o, x: Math.max(0, xs[at[k].x0] - xs[at[o].x1], xs[at[o].x0] - xs[at[k].x1]), y: Math.max(0, ys[at[k].y0] - ys[at[o].y1], ys[at[o].y0] - ys[at[k].y1]) })).sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y))[0];
    issues.push(`${where}: ${r.name} touches no other room. ${rooms[gaps.o].name} is nearest, ${gaps.x || gaps.y ? [gaps.x && `${m(gaps.x)} away along x`, gaps.y && `${m(gaps.y)} away along y`].filter(Boolean).join(' and ') : 'but only at a corner'}. Rooms side by side share an edge.`);
  });
  if (issues.length > before) return null;

  // the outside wall, anticlockwise
  const next = new Map<string, [number, number][]>(), key = (p: [number, number]) => p.join();
  const go = (p: [number, number], q: [number, number]) => next.set(key(p), [...next.get(key(p)) ?? [], q]);
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) if (cell(x, y) >= 0) {
    if (cell(x, y - 1) < 0) go([x, y], [x + 1, y]);
    if (cell(x + 1, y) < 0) go([x + 1, y], [x + 1, y + 1]);
    if (cell(x, y + 1) < 0) go([x + 1, y + 1], [x, y + 1]);
    if (cell(x - 1, y) < 0) go([x, y + 1], [x, y]);
  }
  if ([...next.values()].some((l) => l.length > 1)) { issues.push(`${where}: two parts of it meet only at a corner. Move one so that they share a wall.`); return null; }
  const rings: [number, number][][] = [];
  while (next.size) { const ring: [number, number][] = []; for (let p = next.keys().next().value!; next.has(p);) { const q = next.get(p)![0]; next.delete(p); ring.push(q); p = key(q); } rings.push(ring); }
  const signed = (r: [number, number][]) => r.reduce((s, [x, y], k) => { const [x2, y2] = r[(k + 1) % r.length]; return s + xs[x] * ys[y2] - xs[x2] * ys[y]; }, 0) / 2;
  const hole = rings.find((r) => signed(r) < 0);
  if (hole) { const [x, y] = [0, 1].map((k) => Math.min(...hole.map((p) => p[k]))); issues.push(`${where}: nothing is said about ${+(-signed(hole)).toFixed(1)} square metres in the middle, at x ${xs[x]}, y ${ys[y]}. Give that place a room, or make one beside it larger.`); return null; }

  return { rooms, at, stretches, ring: rings[0] };
}
type Grid = NonNullable<ReturnType<typeof gridOf>>;

/** How thick the wall is at an edge of a room: outside walls are thicker. */
const thickAt = (g: Grid, k: number, way: 0 | 1, line: number) => (g.stretches.some((s) => s.b === null && s.way === way && s.line === line && s.a === k) ? OUT : IN);

/** Where each grid line comes to lie, so that every room is as large inside as was asked, or a little larger where the walls of its neighbours ask for it. */
function placed(grids: Grid[], lines: number[], way: 0 | 1): number[] {
  const rooms = grids.flatMap((g) => g.at.map((r, k) => { const [lo, hi] = way ? [r.x0, r.x1] : [r.y0, r.y1]; return { lo, hi, need: lines[hi] - lines[lo] + (thickAt(g, k, way, lo) + thickAt(g, k, way, hi)) / 2 }; }));
  return lines.reduce<number[]>((all, _, i) => [...all, i ? mm(Math.max(all[i - 1] + NEAR, ...rooms.filter((r) => r.hi === i).map((r) => all[r.lo] + r.need))) : 0], []);
}

type Rect = [x: Point, y: Point];
const touch = (a: Rect, b: Rect) => [0, 1].every((k) => a[k][0] < b[k][1] && b[k][0] < a[k][1]);

/** One floor as the page knows it: walls in their places, and the doors and windows in them. */
function levelOf(f: Floor, i: number, { rooms, at, stretches, ring }: Grid, real: [number[], number[]], notes: string[], issues: string[]): Level {
  const where = titled(f, i);
  const pt = ([x, y]: [number, number]): Point => [real[0][x], real[1][y]];
  const outline = ring.filter((p, k) => { const a = ring[(k + ring.length - 1) % ring.length], z = ring[(k + 1) % ring.length]; return (a[0] === p[0]) !== (p[0] === z[0]); }).map(pt);
  const walls: [Point, Point, number][] = [], run = (s: Stretch): [Point, Point] => (s.way ? [pt([s.line, s.from]), pt([s.line, s.to])] : [pt([s.from, s.line]), pt([s.to, s.line])]);
  for (const s of stretches.filter((t) => t.b !== null).sort((p, q) => p.way - q.way || p.line - q.line || p.from - q.from)) { // what goes on in one line is one wall
    const [p, q] = run(s), last = walls.at(-1);
    if (last && last[1][0] === p[0] && last[1][1] === p[1] && last[0][s.way ? 0 : 1] === p[s.way ? 0 : 1]) last[1] = q; else walls.push([p, q, IN]);
  }
  const level: Level = { name: where, height: f.height ?? 2.7, outline, walls, openings: [], rooms: rooms.map((r, k) => ({ name: r.name, at: [mm((real[0][at[k].x0] + real[0][at[k].x1]) / 2), mm((real[1][at[k].y0] + real[1][at[k].y1]) / 2)] })) };
  if (!walls.length) delete level.walls;

  // doors and windows, each in the wall it belongs to
  const every = wallsOf(level), clearOf = (s: Stretch): [number, number] => { const on = real[s.way], t = (n: number) => (stretches.some((o) => o.b === null && o.way !== s.way && o.line === n) ? OUT : IN) / 2; return [on[s.from] + t(s.from), on[s.to] - t(s.to)]; }, longOf = (s: Stretch) => { const [p, q] = clearOf(s); return q - p; };
  const taken: { s: Stretch; from: number; to: number }[] = [];
  const open = (s: Stretch, from: number, width: number, o: Partial<Opening> & { height: number }, hung?: { low: boolean; side: -1 | 1 }) => { // hung: a door, its hinge at the low end or the high one, and the side it opens to
    const line = real[1 - s.way][s.line], k = s.way, wall = every.findIndex((w) => { const [lo, hi] = [Math.min(w.from[k], w.to[k]), Math.max(w.from[k], w.to[k])]; return w.from[1 - k] === line && w.to[1 - k] === line && lo <= from && from + width <= hi; });
    const w = every[wall], up = w.to[k] > w.from[k], left = hung && (hung.side > 0) === (k ? !up : up);
    level.openings!.push({ wall, at: mm(up ? from - w.from[k] : w.from[k] - from - width), width: mm(width), ...o, ...(hung && { hinge: hung.low === up ? 'start' as const : 'end' as const, opens: left ? 'left' as const : 'right' as const }) });
    taken.push({ s, from, to: from + width });
  };
  const hung: { way: Rect; leaf: Rect }[] = []; // in front of each door there is room to walk, and no other door stands open there
  const door = (s: Stretch, into: number, width = DOOR) => {
    const [a, z] = clearOf(s), w = mm(Math.min(width, z - a - 0.1)), off = Math.min(0.15, (z - a - w) / 2), line = real[1 - s.way][s.line], half = (s.b === null ? OUT : IN) / 2, other = s.a === into ? s.b : s.a;
    const rect = (along: Point, across: Point): Rect => (s.way ? [across, along] : [along, across]), span = (k: number, way: 0 | 1): Point => (way ? [real[1][at[k].y0], real[1][at[k].y1]] : [real[0][at[k].x0], real[0][at[k].x1]]);
    const spots = [a + off, z - off - w]; for (let v = a + off + 0.25; v < z - off - w; v += 0.25) spots.push(v); // by a corner, where the door stands against a wall when it is open; else along the wall
    let best: { score: number; from: number; low: boolean; side: -1 | 1; way: Rect; leaf: Rect } | null = null;
    for (const room of [into, other]) for (const from of spots) for (const low of from - a <= z - from - w ? [true, false] : [false, true]) {
      const side = ((span(room ?? into, (1 - s.way) as 0 | 1)[0] + 0.01 > line) === (room !== null) ? 1 : -1) as -1 | 1, h = low ? from : from + w, far = (d: number): Point => [line + side * half, line + side * (half + d)].sort((p, q) => p - q) as Point;
      const way = rect([from, from + w], [line - half - 0.7, line + half + 0.7]), leaf = rect([h - 0.05, h + 0.05], far(w));
      const [lo, hi] = room === null ? [0, 99] : span(room, (1 - s.way) as 0 | 1), ends = room === null ? [h, h] : span(room, s.way), shuts = hi - lo < w + 0.9 && Math.min(h - ends[0], ends[1] - h) > 0.5; // it would stand across a narrow room
      const score = hung.filter((o) => touch(o.way, leaf) || touch(o.leaf, way) || touch(o.leaf, leaf)).length + (shuts ? 1 : 0) + (room === into ? 0 : 0.5);
      if (!best || score < best.score) best = { score, from: mm(from), low, side, way, leaf };
    }
    hung.push(best!);
    open(s, best!.from, w, { height: 2.1, kind: 'door', door: 'single' }, best!);
  };
  const gap = (s: Stretch) => { const [a, z] = clearOf(s), w = Math.min(3, z - a - 0.2); open(s, mm((a + z - w) / 2), w, { height: Math.min(2.4, mm(level.height - 0.15)), kind: 'door' }); };
  const between = (a: number, b: number | null) => stretches.filter((s) => (s.a === a && s.b === b) || (b !== null && s.a === b && s.b === a)).sort((p, q) => longOf(q) - longOf(p))[0];
  const joined = new Set<number>(), links: [number, number][] = [], find = (n: string) => { const want = low(n), fits = (test: (r: string) => boolean) => rooms.findIndex((r) => test(low(r.name))); return [fits((r) => r === want), fits((r) => r === `${want} 1`), fits((r) => r.includes(want))].find((k) => k >= 0) ?? -1; };
  const outside = (n: string) => /^(the )?(outside|out|outdoors|exterior|street|garden|front|entrance door|yard)$/i.test(n.trim());
  for (const d of f.doors ?? []) {
    const [p, q] = outside(d.from) ? [d.to, d.from] : [d.from, d.to], a = find(p), b = outside(q) ? null : find(q);
    if (a < 0 || (b !== null && b < 0)) { notes.push(`No door between ${d.from} and ${d.to}: there is no room called ${a < 0 ? p : q}.`); continue; }
    if (a === b) continue;
    const s = between(a, b);
    if (!s || longOf(s) < LEAST) { notes.push(`No door between ${d.from} and ${d.to}: ${s ? `they share only ${m(longOf(s))} of wall` : b === null ? `${rooms[a].name} has no outside wall` : 'they share no wall'}.`); continue; }
    if (b === null) { door(s, a, 1); joined.add(a); } else if (!links.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) { links.push([a, b]); if (d.open) gap(s); else door(s, WAY.test(rooms[b].name) ? a : b); }
  }
  const rank = (k: number) => (WAY.test(rooms[k].name) ? 3 : LIVING.test(rooms[k].name) ? 2 : WET.test(rooms[k].name) || DARK.test(rooms[k].name) || /bed/i.test(rooms[k].name) ? 0 : 1);
  const sizeOf = (k: number) => (real[0][at[k].x1] - real[0][at[k].x0]) * (real[1][at[k].y1] - real[1][at[k].y0]);
  const byRank = rooms.map((_, k) => k).sort((p, q) => rank(q) - rank(p) || sizeOf(q) - sizeOf(p));
  if (!i && !joined.size) { // the way in, at the front where there is a choice
    const s = byRank.map((k) => stretches.filter((t) => t.a === k && t.b === null && longOf(t) >= LEAST).sort((p, q) => Number(q.way === 0 && q.line === 0) - Number(p.way === 0 && p.line === 0) || longOf(q) - longOf(p))[0]).find(Boolean);
    if (s) { door(s, s.a, 1); joined.add(s.a); notes.push(`Front door: assumed in ${rooms[s.a].name}.`); }
  }
  if (!joined.size) joined.add(byRank[0]); // upstairs one starts where the stairs come up
  for (const guessed: string[] = [];;) { // every room has a way in
    for (let more = true; more;) { more = false; for (const [p, q] of links) if (joined.has(p) !== joined.has(q)) { joined.add(p); joined.add(q); more = true; } }
    const best = stretches.filter((s) => s.b !== null && joined.has(s.a) !== joined.has(s.b) && longOf(s) >= LEAST).sort((p, q) => { const r = (s: Stretch) => rank(joined.has(s.a) ? s.a : s.b!); return r(q) - r(p) || longOf(q) - longOf(p); })[0];
    if (!best) { if (guessed.length) notes.push(`Doors assumed: ${guessed.join('; ')}.`); break; }
    const [p, q] = joined.has(best.a) ? [best.a, best.b!] : [best.b!, best.a];
    door(best, q); links.push([p, q]); guessed.push(`${rooms[p].name} to ${rooms[q].name}`);
  }
  const shut = rooms.filter((_, k) => !joined.has(k)).map((r) => r.name);
  if (shut.length) issues.push(`${titled(f, i)}: no way into ${shut.join(', ')}. A room needs ${m(LEAST)} of wall with a room that one can get to, for a door.`);

  let assumed = 0;
  rooms.forEach((r, k) => {
    const wet = WET.test(r.name), want = r.windows ?? (DARK.test(r.name) || (WAY.test(r.name) && !/reception|lobby|living/i.test(r.name)) ? 0 : 1), [w, h, sill] = wet ? [0.6, 0.6, 1.5] : [Math.min(1.8, Math.max(0.9, Math.sqrt(sizeOf(k)) * 0.42)), 1.3, 0.9];
    let put = 0;
    for (; put < Math.min(want, 8); put++) { // the middle of the longest outside wall that is still free
      const gaps = stretches.filter((s) => s.a === k && s.b === null).flatMap((s) => { const [a, z] = clearOf(s), busy = taken.filter((t) => t.s === s).sort((p, q) => p.from - q.from); return [a, ...busy.map((t) => t.to)].map((from, n) => ({ s, from, to: busy[n]?.from ?? z })); }).sort((p, q) => q.to - q.from - (p.to - p.from));
      const g = gaps[0], wide = g ? Math.min(w, g.to - g.from - 0.4) : 0;
      if (wide < 0.5) break;
      open(g.s, mm((g.from + g.to - wide) / 2), wide, { height: Math.min(h, level.height - sill - 0.15), sill, kind: 'window' });
      if (r.windows === undefined) assumed++;
    }
    if (r.windows && put < r.windows) notes.push(`${r.name} has room for ${put} of its ${r.windows} windows.`);
  });
  if (assumed) notes.push(`${where}: ${assumed} window${assumed === 1 ? '' : 's'} assumed, one in each room with an outside wall that usually has one.`);
  return level;
}

/** A step inside each door of a room, and at its stairs. */
function steps(b: Building, place: Place, level: number, room: Room, feet: number): Spot[] {
  const lv = b.levels[level], every = wallsOf(lv);
  return [...(lv.openings ?? []).filter((o) => o.sill === undefined).flatMap((o) => { const w = every[o.wall], [p, q] = [pointOn(w, o.at), pointOn(w, o.at + o.width)], n = [(p[1] - q[1]) / o.width, (q[0] - p[0]) / o.width]; return [0.5, -0.5].map((d): Point => [(p[0] + q[0]) / 2 + n[0] * d, (p[1] + q[1]) / 2 + n[1] * d]); })]
    .filter((p) => holds(room, p)).map((at): Spot => ({ at, feet })).filter((s) => free(place, s));
}

/** Stairs from a floor to the next, in a place that both have free: in a room for stairs or a hall, else nowhere. */
function climb(b: Building, level: number, notes: string[]): Building {
  const lv = b.levels[level], up = b.levels[level + 1], rise = mm(lv.height + SLAB), long = mm(rise * 1.17), wide = 0.9, floors = floorsOf(b);
  const ways = (l: Level) => roomsOf(b, l).filter((r) => WAY.test(r.name ?? '')), [below, above] = [ways(lv), ways(up)], place = placeOf(b);
  const leaves = (next: Building, r: Room, to: Room) => { // every door of both halls can still be walked to
    const then = placeOf(next);
    return ([[level, r], [level + 1, to]] as const).every(([n, x]) => { const all = doorsOf(n, x); return all.every((s) => free(then, s)) && !cutOff(then, x, all[0], all.slice(1)).length; });
  }, known = new Map<Room, Spot[]>(), doorsOf = (n: number, x: Room) => known.get(x) ?? known.set(x, steps(b, place, n, x, floors[n])).get(x)!;
  for (const only of [true, false]) for (const r of below.filter((x) => /stair/i.test(x.name ?? '') === only)) {
    const xs = r.outline.map((p) => p[0]), ys = r.outline.map((p) => p[1]);
    for (const rot of [0, 90, 180, 270]) {
      const [hx, hy] = rot % 180 ? [long / 2, wide / 2] : [wide / 2, long / 2], a = (rot * Math.PI) / 180, head: Point = [Math.sin(a), -Math.cos(a)]; // where it leads
      for (let x = Math.min(...xs) + hx + 0.01; x <= Math.max(...xs) - hx; x += 0.1) for (let y = Math.min(...ys) + hy + 0.01; y <= Math.max(...ys) - hy; y += 0.1) {
        const at: Point = [mm(x), mm(y)], f: Fixture = { kind: 'stair', at, size: [wide, long], ...(rot && { rot }), from: 0, to: rise }, end = (k: 1 | -1, more: number): Point => [at[0] + k * head[0] * (long / 2 + more), at[1] + k * head[1] * (long / 2 + more)];
        const room = (p: Point): Fixture => ({ kind: 'landing', at: p, size: [0.8, 0.8], h: 1.9 }), well: Fixture = { kind: 'landing', at, size: [wide, long], ...(rot && { rot }), h: 1.9 };
        const to = above.find((q) => holds(q, at));
        if (to && holds(r, at) && holds(r, end(-1, 0.45)) && holds(to, end(1, 0.45)) && stands(place, { ...well }, floors[level]) && stands(place, room(end(-1, 0.45)), floors[level]) && stands(place, well, floors[level + 1]) && stands(place, room(end(1, 0.45)), floors[level + 1])
          && [...doorsOf(level, r), ...doorsOf(level + 1, to)].every((s) => Math.abs(s.at[0] - at[0]) > hx + 0.25 || Math.abs(s.at[1] - at[1]) > hy + 0.25)) { const next = add(b, level, f); if (leaves(next, r, to)) return next; }
      }
    }
  }
  notes.push(`No stairs from ${lv.name} to ${up.name}: give both a room called Stairs in the same place, about 1.1 by ${m(long + 1.8)}, or a wider hall.`);
  return b;
}

/** What rooms of such names usually hold, as far as it fits: whoever could walk from one door to another still can. */
function filled(b: Building): Building {
  const place = placeOf(b), floors = floorsOf(b), out = (boxes: Box[]) => { for (const [k, l] of place.near) if (l.some((x) => boxes.includes(x))) place.near.set(k, l.filter((x) => !boxes.includes(x))); };
  const shuts = (room: Room, feet: number, doors: Spot[]) => { // it stands in somebody's way, or makes a corner that nobody can get to
    if (!doors.every((s) => free(place, s)) || cutOff(place, room, doors[0], doors.slice(1)).length) return true;
    const open: Spot[] = [], [xs, ys] = [0, 1].map((k) => room.outline.map((p) => p[k]));
    for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.25) for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.25) if (holds(room, [x, y]) && free(place, { at: [x, y], feet })) open.push({ at: [x, y], feet });
    return cutOff(place, room, doors[0], open).length > open.length * 0.12;
  };
  b.levels.forEach((_, level) => { for (const room of roomsOf(b, b.levels[level])) {
    const spots = steps(b, place, level, room, floors[level]), usual = USUAL.find(([name]) => name.test(room.name ?? ''))?.[1](room.area) ?? [];
    for (const [what, n] of usual) {
      const { kind, size } = CATALOG.find((c) => c.name === what)!, put: { was: Building; boxes: Box[] }[] = [];
      for (let k = 0; k < n; k++) {
        const f = placeFor(b, place, level, room, { kind, size, at: room.at });
        if (!f || (kind === 'chair' && usual.some(([w]) => w === 'Table') && !b.levels[level].fixtures?.some((t) => t.kind === 'table' && Math.hypot(t.at[0] - f.at[0], t.at[1] - f.at[1]) < 1.1))) break; // the table is full
        put.push({ was: b, boxes: boxesOf(f, floors[level]) });
        b = add(b, level, f);
        for (const box of put.at(-1)!.boxes) putIn(place.near, box);
      }
      while (spots.length && put.length && shuts(room, floors[level], spots)) { const last = put.pop()!; b = last.was; out(last.boxes); }
    }
  } });
  const lost = standsIn(b, place).filter((s) => { const [door] = steps(b, place, s.level, s.room, floors[s.level]); return door && cutOff(place, s.room, door, [s]).length; }); // nor is anybody put down where they cannot get out
  return lost.length ? { ...b, levels: b.levels.map((lv, level) => ({ ...lv, fixtures: lv.fixtures?.filter((f) => f.kind === 'stair' || !lost.some((s) => s.level === level && holds(s.room, f.at))) })) } : b;
}

const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/** How a room is asked for, how its name is known, and one of usual size. */
const SORTS: [string, RegExp, string, number, number][] = [
  ['bed ?rooms?', /bed/i, 'Bedroom', 3.5, 3.5], ['bath ?rooms?', /bath|shower|toilet|\bwc\b|en-?suite|wash/i, 'Bathroom', 2.2, 2.2], ['toilets?|wcs?', /toilet|\bwc\b|rest ?room|wash ?room|bath/i, 'Toilet', 1.5, 2],
  ['kitchens?', /kitchen/i, 'Kitchen', 3, 3.5], ['living rooms?', /living|lounge|sitting/i, 'Living room', 5, 4.5], ['stud(?:y|ies)', /study/i, 'Study', 3, 3], ['garages?', /garage|carport/i, 'Garage', 3, 6], ['stores?|store ?rooms?', /stor/i, 'Store', 2, 2.5],
  ['offices?', /office/i, 'Office', 3, 4], ['meeting rooms?', /meeting|conference/i, 'Meeting room', 4, 5], ['receptions?', /recep/i, 'Reception', 4, 4], ['waiting rooms?', /wait/i, 'Waiting room', 4, 4], ['class ?rooms?', /class/i, 'Classroom', 7, 8], ['librar(?:y|ies)', /librar/i, 'Library', 6, 6],
];
/** Rooms that were asked for, by number or as "a garage", and are not all there. */
function lacking({ asked = '', floors }: Plan) {
  const names = floors.flatMap((f) => f.rooms.map((r) => r.name)), all = asked.replace(/\b(?:without|no)\b[^,.;:]*/gi, ' '), rooms = all.replace(/^.*?\ban? [\w-]+/i, ''); // "an office for six" is the building, "... with an office" a room
  return SORTS.flatMap(([words, is, name, width, depth]) => {
    const one = [...rooms.matchAll(new RegExp(`\\ban? (?:[\\w-]+ ){0,2}?(${words})\\b`, 'gi'))].map((m) => ({ said: m[0], n: 1 }));
    const many = [...all.matchAll(new RegExp(`\\b(\\d{1,2}|${COUNT.slice(1).join('|')})[ -]+(?:(?:big|small|large|double|single|private|more)[ -]+)?(${words})\\b`, 'gi'))].map((m) => ({ said: `${m[1]} ${m[2]}`, n: Number(m[1]) || COUNT.indexOf(m[1].toLowerCase()) }));
    const most = [...one, ...many].sort((p, q) => q.n - p.n)[0], has = names.filter((n) => is.test(n)).length;
    return most && has < most.n ? [{ ...most, has, name, width, depth }] : [];
  });
}
const there = (n: number) => (n === 0 ? 'there is none' : n === 1 ? 'there is 1' : `there are ${n}`);
function forgotten(plan: Plan): string[] {
  const tall = storeys(plan.asked ?? ''), n = plan.floors.length;
  if (tall && tall !== n) return [`They asked for ${tall === 1 ? 'one floor' : `${tall} floors`}, and ${there(n)}. Send all of it again with ${tall === 1 ? 'every room on that one' : 'that many'}.`];
  return lacking(plan).map((l) => `They asked for ${l.said}, and ${there(l.has)}. Send all of it again, each room an entry of its own.`);
}

/** The plan with as many floors as were asked for. */
function levelled(plan: Plan): { plan: Plan; notes: string[] } {
  const tall = storeys(plan.asked ?? ''), notes: string[] = [], isStair = (n: string) => /stair/i.test(n);
  let floors = plan.floors;
  if (tall && floors.length > tall) { // those on top are kept as rooms of the last floor that was asked for
    const over = floors.slice(tall - 1), seen = new Set(floors.slice(0, tall - 1).flatMap((f) => f.rooms.map((r) => r.name.trim().toLowerCase())));
    const rooms = over.flatMap((f) => f.rooms).filter((r) => { const n = r.name.trim().toLowerCase(), is = !seen.has(n) && !(tall === 1 && isStair(n)); seen.add(n); return is; });
    floors = [...floors.slice(0, tall - 1), { ...over[0], rooms, doors: over.flatMap((f) => f.doors ?? []).filter((d) => [d.from, d.to].every((n) => rooms.some((r) => r.name.trim().toLowerCase() === n.trim().toLowerCase()))) }];
    notes.push(tall === 1 ? 'All rooms are on one floor, as asked.' : `It has ${tall} floors, as asked: what the plan had above them is on the last one.`); // no other number: a small model would pass that one on
  } else if (tall === 2 && floors.length === 1) { // as in most houses: the bedrooms upstairs
    const up = floors[0].rooms.filter((r) => IS.bed.test(r.name) || /bath|shower|en-?suite/i.test(r.name)), down = floors[0].rooms.filter((r) => !up.includes(r));
    if (up.length && down.length) { floors = [{ ...floors[0], rooms: down, doors: undefined }, { rooms: up }]; notes.push('The plan had one floor, and two were asked for: the bedrooms and bathrooms are upstairs.'); }
  }
  return { plan: { ...plan, floors }, notes };
}

/** The plan with what forgotten() misses put right, for a model that sends the same again. */
function completed(asked: Plan): { plan: Plan; notes: string[] } {
  const { plan, notes } = levelled(asked);
  let floors = plan.floors;
  const thin = floors.flatMap((f) => f.rooms.filter((r) => Math.min(r.width, r.depth) < 0.8).map((r) => r.name));
  if (thin.length) { floors = floors.map((f) => ({ ...f, rooms: f.rooms.map((r) => ({ ...r, width: Math.max(1, r.width), depth: Math.max(1, r.depth) })) })); notes.push(`Too narrow to go into, so made 1 m wide: ${thin.join(', ')}.`); }
  const added = lacking({ ...plan, floors }).flatMap((l) => Array.from({ length: l.n - l.has }, (_, k) => ({ name: l.n > 1 ? `${l.name} ${l.has + k + 1}` : l.name, width: l.width, depth: l.depth })));
  if (added.length) {
    const top = floors.length - 1;
    floors = floors.map((f, i) => ({ ...f, rooms: [...f.rooms, ...added.filter((r) => (IS.bed.test(r.name) || r.name.startsWith('Bathroom') ? top : 0) === i)] }));
    notes.push(`Asked for, and missing from the plan, so added at a usual size: ${added.map((r) => `${r.name} ${r.width} by ${r.depth} m`).join('; ')}.`);
  }
  return { plan: { ...plan, floors }, notes };
}

/** A home that nobody could cook or wash in, because nobody spoke of it: both are put in. Not where every room came with its place: somebody has thought about that one. */
function homely({ asked = '', floors }: Plan): { floors: Plan['floors']; added: Plan['floors'][number]['rooms'] } {
  const rooms = floors.flatMap((f) => f.rooms), sleeps = (r: { name: string }) => /bed|sleep/i.test(r.name), flat = /\b(?:flat(?! roof)|apartment|bungalow)\b/i.test(asked);
  const home = (flat || (/\b(?:house|home|cottage|villa|maisonette)\b/i.test(asked) && rooms.some(sleeps))) && !/\b(?:guest|boarding|nursing|care|only|just|nothing else)\b/i.test(asked) && !rooms.every((r) => r.x !== undefined);
  const wants = (is: RegExp) => home && !rooms.some((r) => is.test(r.name)) && !(asked.match(/\b(?:without|no)\b[^,.;:]*/gi) ?? []).some((t) => is.test(t));
  const kitchen = wants(/kitchen|cook/i) && !/\bstove|\bcook/i.test(asked) ? [{ name: 'Kitchen', width: 3, depth: 3.5 }] : [], bath = wants(/bath|shower|toilet|\bwc\b|en-?suite|wash/i) ? [{ name: 'Bathroom', width: 2.2, depth: 2.2 }] : [];
  const up = Math.max(0, floors.findLastIndex((f) => f.rooms.some(sleeps)));
  return { floors: floors.map((f, i) => ({ ...f, rooms: [...f.rooms, ...(i ? [] : kitchen), ...(i === up ? bath : [])] })), added: [...kitchen, ...bath] };
}

/** "A kitchen open to the living room": with the opening, also when the model forgot to send it. */
function opened({ asked = '', floors }: Plan): Plan['floors'] {
  const said = [...asked.matchAll(/\b([a-z]+)(?: room| area)?,? (?:(?:that|which) )?(?:is |are )?open(?:s|ing)? (?:on)?(?:in)?to (?:the |a |an )?([a-z]+)/gi)];
  return floors.map((f) => {
    const of = (word: string) => f.rooms.find((r) => r.name.toLowerCase().includes(word.toLowerCase()))?.name, has = (a: string, b: string) => f.doors?.some((d) => [d.from, d.to].every((n) => [a, b].some((x) => x.toLowerCase() === n.trim().toLowerCase())));
    const more = said.flatMap(([, p, q]) => { const [from, to] = [of(p), of(q)]; return from && to && from !== to && !has(from, to) ? [{ from, to, open: true }] : []; });
    return more.length ? { ...f, doors: [...(f.doors ?? []), ...more] } : f;
  });
}

/** How many floors somebody asked for, if they said so: a flat has one. */
function storeys(asked: string): number | undefined {
  const said = asked.match(new RegExp(`\\b(\\d|${COUNT.slice(1).join('|')}|single)[ -](?:storey(?:ed|s)?|stor(?:y|ied|ies)|floors?|levels?)\\b`, 'i'))?.[1].toLowerCase(), flat = /\b(?:flat(?! roof)|apartment|bungalow|cabin|studio)\b/i.test(asked);
  if (said) return flat ? undefined : said === 'single' ? 1 : Number(said) || COUNT.indexOf(said); // "make the two-storey house a flat", "a flat on two floors": either may be meant
  return flat && !/\b(?:flats|apartments|block|loft|upstairs|duplex|maisonette|attic|basement|cellar|mezzanine|floors|storeys|stories)\b/i.test(asked) ? 1 : undefined;
}

/** "... and take me to the kitchen": that room, for a model that stops once the building stands, and may even say that it went there. */
export function goingTo(asked: string | undefined, b: Building): string | undefined {
  const to = asked?.match(/\b(?:take|lead|bring|guide|walk|show) (?:(?:me|us) )?(?:the way |how to get |around )?(?:in)?to (?:the |a |my |our )?([^.,;:!?]+)/i)?.[1].split(/ (?:and|then) /i)[0].trim(), room = to && roomsNamed(b, to).fits[0];
  return room ? called(room.room) : undefined;
}

/** The building that these rooms make, or everything that is wrong with them. `notes`: what was assumed, and what could not be had. */
export function drawn(plan: Plan): { b?: Building; issues: string[]; notes: string[] } {
  const notes: string[] = [], issues: string[] = [];
  if (!plan.floors?.length || plan.floors.some((f) => !f.rooms?.length)) return { issues: ['Every floor needs at least one room.'], notes };
  for (const [i, f] of plan.floors.entries()) for (const r of f.rooms) if (![r.x ?? 0, r.y ?? 0, r.width, r.depth].every(Number.isFinite) || r.width < 0.8 || r.depth < 0.8 || r.width > 200 || r.depth > 200) issues.push(`${titled(f, i)}: ${r.name} needs a width and a depth of 0.8 m or more.`);
  issues.push(...forgotten(plan));
  if (issues.length) return { issues, notes };
  const { floors: all } = laid(opened(plan), notes);
  const asked = all.flatMap((f) => f.rooms.map((r) => ({ r })));
  const sx = together(asked.flatMap(({ r }) => [r.x, mm(r.x + r.width)])), sy = together(asked.flatMap(({ r }) => [r.y, mm(r.y + r.depth)])); // one grid for all floors, so that walls stand on walls
  const [xs, ys] = [asked.flatMap(({ r }) => [sx(r.x), sx(mm(r.x + r.width))]), asked.flatMap(({ r }) => [sy(r.y), sy(mm(r.y + r.depth))])].map((all) => [...new Set(all)].sort((a, z) => a - z));
  const grids = all.map((f, i) => gridOf(f, i, xs, ys, sx, sy, issues));
  if (issues.length) return { issues, notes };
  const every = grids as Grid[], real: [number[], number[]] = [placed(every, xs, 1), placed(every, ys, 0)];
  let b: Building = { name: plan.name.trim() || 'Building', wallThickness: OUT, slab: SLAB, levels: all.map((f, i) => levelOf(f, i, every[i], real, notes, issues)) };
  if (issues.length) return { issues, notes };
  const top = b.levels.at(-1)!;
  if (b.levels.length > 1) b.levels.forEach((lv, k) => { if (k && area(outlineOf(lv)) > area(outlineOf(b.levels[k - 1])) * 1.02) notes.push(`${lv.name} is larger than the floor under it.`); });
  if (plan.roof && plan.roof !== 'flat') { // 30 degrees, over the shorter side
    const eaves = mm(b.levels.reduce((h, lv) => h + lv.height, SLAB * (b.levels.length - 1))), [w, d] = [0, 1].map((k) => { const v = top.outline.map((p) => p[k]); return Math.max(...v) - Math.min(...v); });
    const ridge = mm(eaves + Math.max(0.6, Math.min(w, d) * 0.29 + 0.2)), base = { eaves, ridge, overhang: 0.4 };
    const roof = (plan.roof === 'gable' ? [top.outline.length === 4 ? { ...base, along: w >= d ? 'x' as const : 'y' as const } : { ...base, wings: true as const }, { ...base, hip: true as const }] : [{ ...base, hip: true as const }]).find((r) => !problems({ ...b, roof: r }).length);
    if (roof) b = { ...b, roof }; else notes.push('The roof is flat: a pitched one does not fit this outline.');
  }
  const wrong = problems(b);
  if (wrong.length) return { issues: wrong, notes };
  for (let k = 0; k + 1 < b.levels.length; k++) b = climb(b, k, notes);
  if (!plan.empty) { b = filled(b); notes.push('The furniture is a suggestion: what such rooms usually hold, where it fits.'); }
  return { b, issues, notes };
}

const THING = /^(?:(?:single |double )?bed|sofa|couch|desk|table|(?:arm)?chair|wardrobe|tv|stove|oven|sink|fridge|(?:book)?shel(?:f|ve)|rug|lamp|window|skylight|(?:front |back )?door|wall|roof)s?(?: \d+)?$/i; // what a small model sometimes sends among the rooms

/**
 * The same for an assistant, with the plan that was drawn in the end, for a link to it. `again`: its last plan was refused. A small model then sends the very same once more,
 * so what was asked for is put right here, and said, and rooms that lie on each other are laid out anew.
 */
export function drawnFor(asked: Plan, again = false): ReturnType<typeof drawn> & { plan: Plan } {
  const things: string[] = [], rooms = (f: Plan['floors'][number]) => ({ ...f, rooms: (f.rooms ?? []).filter((r) => !THING.test(r.name.trim()) || !things.push(r.name.trim())) });
  const extra = (f: Plan['floors'][number]) => asked.asked && f.rooms.every((r) => /^(?:attic|loft|basement|cellar)$/i.test(r.name.trim())) && !/attic|loft|basement|cellar/i.test(asked.asked);
  let floors = (asked.floors ?? []).map(rooms).filter((f) => f.rooms.length), more = floors.filter(extra);
  if (floors.length === more.length) { floors = asked.floors ?? []; things.length = 0; more = []; }
  floors = floors.filter((f) => !more.includes(f));
  const flat = floors.length > 1 && /\b(?:flat|apartment|bungalow|studio)\b/i.test(asked.asked ?? '') && storeys(asked.asked ?? '') === 1 ? levelled({ ...asked, floors }) : undefined; // nothing to ask back: a flat has one floor
  if (flat) floors = flat.plan.floors;
  const home = homely({ ...asked, floors });
  floors = home.floors;
  const plan = { ...asked, floors: floors.length ? opened({ ...asked, floors }) : floors }, first = drawn(plan);
  const said = [
    ...(more.length ? [`Left out, because nobody asked for it: ${more.flatMap((f) => f.rooms.map((r) => r.name)).join(', ')}.`] : []),
    ...(things.length ? [`Left out, because that is no room: ${[...new Set(things)].join(', ')}.`] : []),
    ...(flat?.notes ?? []),
    ...(home.added.length ? [`Missing from the plan, and a home has one, so added at a usual size: ${home.added.map((r) => `${r.name} ${r.width} by ${r.depth} m`).join('; ')}.`] : []),
  ];
  first.notes.unshift(...said);
  if (first.b || !again || !plan.floors?.length || plan.floors.some((f) => !f.rooms?.length)) return { ...first, plan };
  const { plan: full, notes } = completed(plan);
  for (const next of [full, { ...full, floors: bare(full.floors) }]) {
    const r = drawn(next);
    if (r.b) return { ...r, plan: next, notes: [...notes, ...(next === full ? [] : ['The places of the rooms did not fit together, so all were laid out on both sides of a hall.']), ...said, ...r.notes] };
  }
  return { ...first, plan };
}
