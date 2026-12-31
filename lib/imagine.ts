// What the image model is asked for. It is told exactly what is in the picture, since what it is not told it makes up: asked for "an office",
// it put a second window and two more desks into a room of the demo clinic; told what was there and that there is nothing else, it added nothing.
import type { Tone } from './blend.ts';
import { partsOf, pointOn, wallsOf, type Building, type Point } from './building.ts';
import { floorsOf } from './edit.ts';
import { meets, sightsOf, type Sight } from './find.ts';
import { past, type Shape } from './look.ts';
import { holds, type Room } from './rooms.ts';
import { finishOf, type Finish } from './surfaces.ts';
import { EYE, free, placeOf, wells, type Place } from './walk.ts';

/** Where a picture is taken from: a point of the plan, metres up, and which way it looks (radians, anticlockwise from the plan's right, and up from level). */
export type From = { at: Point; up: number; look: number; tilt?: number };
export const SIGHT = 100; // degrees that a picture takes in, both ways: four of them go all the way round and lap over each other a little
export const HALF = Math.tan((SIGHT * Math.PI) / 360);

const FLOOR: Record<string, string> = { oak: 'oak floorboards', walnut: 'dark walnut floorboards', carpet: 'grey carpet tiles', carpetblue: 'blue-grey carpet tiles', vinyl: 'a smooth light grey vinyl floor', tiles: 'light stone-coloured floor tiles', slate: 'dark slate floor tiles', terrazzo: 'a terrazzo floor', concrete: 'a polished concrete floor' };
const WALL: Record<string, string> = { white: 'plain white painted walls', cream: 'plain cream painted walls', grey: 'plain light grey painted walls', green: 'plain sage green painted walls', blue: 'plain soft blue painted walls', clay: 'plain clay red painted walls', tiles: 'glossy white wall tiles', brick: 'walls of red brick', panel: 'walls of upright wood panels', concrete: 'bare concrete walls' };
const CEILING: Record<string, string> = { plaster: 'a smooth white ceiling', grid: 'a suspended ceiling of white mineral tiles', boards: 'a ceiling of pale wood boards', concrete: 'a bare concrete ceiling' };

const MANY = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n: number, one: string) => `${MANY[n] ?? 'many'} ${n === 1 ? one : /(ss|sh|ch|x)$/.test(one) ? `${one}es` : one === 'shelf' ? 'shelves' : one.endsWith('s') ? one : `${one}s`}`;
const listed = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);

/** Where a point of a picture lies, on the plan and up, at one metre along the look: for `past` in lib/look.ts. */
export const rayOf = ({ look, tilt = 0 }: From, px: number) => { const [c, s, ct, st] = [Math.cos(look), Math.sin(look), Math.cos(tilt), Math.sin(tilt)]; return (x: number, y: number): [number, number, number] => { const u = (((x + 0.5) / px) * 2 - 1) * HALF, v = (1 - ((y + 0.5) / px) * 2) * HALF, on = ct - v * st; return [c * on + s * u, s * on - c * u, st + v * ct]; }; };
/** Marks in the shape of a picture what lies past its room, for `judge`: `round` as in app/components/coat.ts. */
export const roomOnly = (shape: Shape, px: number, b: Building, level: number, room: Room, from: From, round: number): Shape => past(shape, px, from.at, rayOf(from, px), room.outline, round, from.up - floorsOf(b)[level]);

/** What can be seen in a picture: how many doors and windows, and which things and how many of each. Found by looking along lines through it, as an eye would. */
type Seen = { name: string; n: number; /** In words, when the painter has to be told. */ where?: string; /** Others of the same were named before. */ more?: boolean };
type Lump = { name: string; /** Lines that end on it, and the sums of how far to the right and how far away. */ n: number; x: number; far: number; /** It goes on below the picture, or past one side of it. */ below: boolean; edge: boolean; /** Lines that would end on it outside of the picture. */ out: number };
type Leaf = { n: number; x: number; /** Where in the picture, from its left and its top. */ at: [number, number][] };
export function inView(b: Building, from: From, sights: Sight[] = sightsOf(b), across = 96) {
  const doors = new Map<string, number>(), leaves = new Map<Sight, Leaf>(), behind = new Map<Sight, Leaf>(), windows = new Map<string, number>(), things = new Map<string, Lump>();
  const floors = floorsOf(b), up = Math.max(0, floors.findLastIndex((f) => from.up >= f)), low = floors[up] - from.up, high = low + b.levels[up].height, near = sights.filter((s) => s.level === up), pits = wells(b, up).map((outline) => ({ outline, holes: [] })), below = up ? floors[up - 1] - from.up : low, pit: Leaf = { n: 0, x: 0, at: [] }, under = pits.length ? sights.filter((s) => s.level === up - 1 && s.part && (s.part.kind === 'wall' || b.levels[up - 1].openings![s.part.i].kind === 'window')) : [], [c, s] = [Math.cos(from.look), Math.sin(from.look)], [ct, st] = [Math.cos(from.tilt ?? 0), Math.sin(from.tilt ?? 0)];
  let [floor, lit] = [0, 0];
  for (let i = -across / 2; i < across * 1.5; i++) for (let j = -across / 2; j < across * 1.5; j++) { // outside of the picture too, as far again, by one line of sixteen
    const out = Math.min(i, j) < 0 || Math.max(i, j) >= across;
    if (out && (i % 4 || j % 4)) continue;
    const [u, v] = [(((i + 0.5) / across) * 2 - 1) * HALF, (1 - ((j + 0.5) / across) * 2) * HALF], [on, z] = [ct - v * st, st + v * ct], d: [number, number, number] = [c * on + s * u, s * on - c * u, z]; // to the right of the look is a turn clockwise
    const down = low / z, deep = z < 0 && pits.some((p) => holds(p, [from.at[0] + d[0] * down, from.at[1] + d[1] * down])), end = deep ? below / z : z < 0 ? down : high / z; // no further than the floor or the ceiling, or through the hole of a stairwell to the floor below
    let best: Sight | null = null, far = end;
    for (const x of near) { const t = meets(x, from.at, from.up, d); if (t !== null && t < far) { far = t; best = x; } }
    if (!out && !best && z < 0 && !deep) floor++;
    if (deep && !out && far > down) { pit.n++; pit.x += u; const t = under.reduce((m, s) => Math.min(m, meets(s, from.at, from.up, d) ?? m), far); if (t < far && under.some((s) => s.part!.kind === 'opening' && meets(s, from.at, from.up, d) === t)) lit++; }
    if (!best) continue;
    if (best.thing) { const k = String(best.i), t = things.get(k) ?? { name: best.thing.split('|')[0].toLowerCase(), n: 0, x: 0, far: 0, below: false, edge: false, out: 0 }; things.set(k, t); if (out) { t.out += 16; continue; } t.n++; t.x += u; t.far += far; t.below ||= j === across - 1; t.edge ||= !i || i === across - 1; } else if (out) continue;
    else if (best.part!.kind === 'opening') { const o = b.levels[up].openings![best.part!.i], k = String(best.part!.i), m = o.kind === 'window' ? windows : doors; const add = (to: typeof leaves, s: Sight) => { const t = to.get(s) ?? { n: 0, x: 0, at: [] }; t.n++; t.x += u; t.at.push([(i + 0.5) / across, (j + 0.5) / across]); to.set(s, t); };
      if (best.leaf) { add(leaves, best); continue; }
      m.set(k, (m.get(k) ?? 0) + 1);
      if (m === windows) continue;
      let next: Sight | null = null, beyond = end; // whether its own door stands open into the next room; a wall has no hole here where its door is. Another door further on is part of what is made up there
      for (const x of near) { const t = x === best || (x.part?.kind === 'wall' && x.part.i === o.wall) ? null : meets(x, from.at, from.up, d); if (t !== null && t < beyond) { beyond = t; next = x; } }
      if (next?.leaf && next.part!.i === best.part!.i) add(behind, next);
    }
  }
  const enough = (n: number) => n >= 5; // lines out of 9,216: of less nobody can tell whether it is still there (lib/look.ts)
  // Where they stand, if it is to one side, near or far: else what the edge of the picture cuts is painted, and a whole one beside it, a plant changes places and a row far away is left out. Of what only just comes into the picture nothing is said, nor of what is nearly all outside of it, or it comes in further: for the corner of a cistern a whole toilet is painted
  const kinds = new Map<string, Lump[]>();
  for (const t of things.values()) if (enough(t.n) && (!t.edge || t.n > 30) && t.out < 8 * t.n) kinds.set(t.name, [...(kinds.get(t.name) ?? []), t]);
  const placed = [...kinds].flatMap(([name, all]): Seen[] => {
    if (name === 'stairs') return [{ name, n: all.length }];
    const side = (some: Lump[]) => (some.every((t) => t.x < -0.3 * HALF * t.n) ? 'left' : some.every((t) => t.x > 0.3 * HALF * t.n) ? 'right' : ''), on = (some: Lump[]) => side(some) && ` on the ${side(some)}`, away = (t: Lump) => t.far / t.n;
    all.sort((a, z) => away(a) - away(z));
    const gap = all.findIndex((t, i) => i > 0 && away(t) - away(all[i - 1]) > 2.5), row = gap < 0 && all.length > 2 && !!side(all), near = row ? [] : gap > 0 ? all.slice(0, gap) : all.filter((t) => t.below), rest = all.filter((t) => !near.includes(t));
    return [...(near.length ? [{ name, n: near.length, where: near.some((t) => t.below) ? `close to the camera at the ${side(near) ? `lower ${side(near)}` : 'bottom'}` : `close to the camera${on(near)}` }] : []),
      ...(rest.length ? [{ name, n: rest.length, more: near.length > 0, where: row ? `in a row${on(all)}` : near.length ? `${rest.length > 2 && gap > 0 ? 'in a row at the far end' : 'further away'}${on(rest)}` : `${all.length === 1 && away(rest[0]) > 8 ? 'far away' : ''}${on(rest)}`.trim() }] : [])];
  });
  const side = (at: number) => (at < -0.2 * HALF ? 'on the left' : at > 0.2 * HALF ? 'on the right' : 'in the middle'), swung = new Map<string, number>(), within = new Map<string, number>(); // open doors, by where they are: without that a closed one is painted besides, where a window is
  for (const i of new Set([...leaves.keys()].map((s) => s.part!.i))) { // the two of a wide doorway are named together
    const two = [...leaves].filter(([s, t]) => s.part!.i === i && enough(t.n)).map(([, t]) => t), where = side(two.reduce((s, t) => s + t.x, 0) / two.reduce((s, t) => s + t.n, 0));
    if (two.length) swung.set(where, (swung.get(where) ?? 0) + two.length);
  }
  const large = (t: Leaf) => t.n > 0.008 * across * across, hidden = [...behind].filter(([s, t]) => large(t) && !enough(leaves.get(s)?.n ?? 0)).map(([, t]) => t);
  for (const t of hidden) within.set(side(t.x / t.n), (within.get(side(t.x / t.n)) ?? 0) + 1); // those that stand open into the next room, or a plain wall is painted there
  const grouped = (of: Map<string, number>) => [...of].map(([where, n]) => ({ n, where }));
  return { doors: [...doors.values()].filter(enough).length, leaves: grouped(swung), behind: grouped(within), /** A point on each door that is large enough to tell what it is made of (lib/look.ts). */ boards: [...[...leaves.values()].filter(large), ...hidden].map((t) => t.at[t.at.length >> 1]), windows: [...windows.values()].filter(enough).length, things: placed, /** Where the floor is open for the stairs, whether that is nearly all of it, and whether a window of the floor below shows in it. */ well: large(pit) ? { where: side(pit.x / pit.n), all: floor < 0.2 * pit.n, window: enough(lit) } : null };
}

type P3 = [number, number, number];
/** Points all over a room, each with the way its surface faces: floor, ceiling, walls, and the tops and sides of what stands in it. */
function skin(b: Building, level: number, { outline, holes }: Room): { p: P3; n: P3 }[] {
  const lv = b.levels[level], floor = floorsOf(b)[level], out: { p: P3; n: P3 }[] = [], STEP = 0.4, xs = outline.map((q) => q[0]), ys = outline.map((q) => q[1]), own = { outline, holes };
  for (let x = Math.min(...xs) + STEP / 2; x < Math.max(...xs); x += STEP) for (let y = Math.min(...ys) + STEP / 2; y < Math.max(...ys); y += STEP) if (holds(own, [x, y])) out.push({ p: [x, y, floor], n: [0, 0, 1] }, { p: [x, y, floor + lv.height], n: [0, 0, -1] });
  for (const ring of [outline, ...holes]) ring.forEach((a, i) => {
    const z = ring[(i + 1) % ring.length], L = Math.hypot(z[0] - a[0], z[1] - a[1]), u: Point = [(z[0] - a[0]) / L, (z[1] - a[1]) / L], m: Point = [a[0] + (u[0] * L) / 2 - u[1] * 0.02, a[1] + (u[1] * L) / 2 + u[0] * 0.02], k = holds(own, m) ? 1 : -1;
    for (let s = Math.min(STEP, L) / 2; s < L; s += STEP) for (let h = 0.2; h < lv.height; h += STEP) out.push({ p: [a[0] + u[0] * s, a[1] + u[1] * s, floor + h], n: [-u[1] * k, u[0] * k, 0] });
  });
  for (const f of lv.fixtures ?? []) {
    if (!holds(own, f.at)) continue;
    const r = ((f.rot ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(r), Math.sin(r)], put = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => out.push({ p: [f.at[0] + x * c - y * s, f.at[1] + x * s + y * c, floor + z], n: [nx * c - ny * s, nx * s + ny * c, nz] });
    for (const [x0, x1, y0, y1, z0, z1] of partsOf(f)) {
      const [x, y, z] = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [w, d, h] = [x1 - x0, y1 - y0, z1 - z0];
      if (w * d > 0.05) put(x, y, z1, 0, 0, 1);
      if (d * h > 0.05) { put(x0, y, z, -1, 0, 0); put(x1, y, z, 1, 0, 0); }
      if (w * h > 0.05) { put(x, y0, z, 0, -1, 0); put(x, y1, z, 0, 1, 0); }
    }
  }
  return out;
}

const CLEAR = 0.25; // metres round where a picture is taken, to what stands about
const places = new WeakMap<Building, Place>(), placeIn = (b: Building) => { const had = places.get(b) ?? placeOf(b); places.set(b, had); return had; };
const FINE = 0.03; // how well a point is seen that counts as well enough: from 4 m, on the slant
const SEEN = 0.4; // what it is worth that a point is seen at all: who walks about sees every corner, and one that no picture shows has only its colour
/**
 * Where to take the pictures of a room from: as few as show all of it well. A room is best taken from its corners, as photographers of houses
 * do: from one of them nearly everything is in one picture, and the opposite one shows the rest and the other side of the furniture.
 */
export function viewsOf(b: Building, level: number, room: Room, most = 9, sights: Sight[] = sightsOf(b)): { views: From[]; shown: number } {
  const all = skin(b, level, room), floor = floorsOf(b)[level], up = floor + Math.min(EYE, b.levels[level].height * 0.6), near = sights.filter((s) => s.level === level), ring = room.outline, own = { outline: ring, holes: room.holes };
  const stands: Point[] = [];
  const wide = Math.sqrt(room.area), off = Math.min(0.45, wide * 0.2);
  ring.forEach((p, i) => { // a step in from each corner, and from the middle of each long wall
    const a = ring[(i + ring.length - 1) % ring.length], z = ring[(i + 1) % ring.length], [la, lz] = [Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(z[0] - p[0], z[1] - p[1])], [ua, uz]: Point[] = [[(a[0] - p[0]) / la, (a[1] - p[1]) / la], [(z[0] - p[0]) / lz, (z[1] - p[1]) / lz]];
    stands.push([p[0] + (ua[0] + uz[0]) * off, p[1] + (ua[1] + uz[1]) * off]);
    if (lz > 5) for (const k of [1, -1]) stands.push([(p[0] + z[0]) / 2 - uz[1] * off * k, (p[1] + z[1]) / 2 + uz[0] * off * k]);
  });
  stands.push(room.at);
  // a person has to be able to stand there afterwards, to look round from there: not in the leaf of an open door either
  const open = stands.filter((at) => holds(own, at) && free(placeIn(b), { at, feet: floor })).filter((p) => !near.some((s) => up > s.low - 0.1 && up < s.top + 0.1 && Math.abs((p[0] - s.c[0]) * s.u[0] + (p[1] - s.c[1]) * s.u[1]) < s.half[0] + CLEAR && Math.abs((p[1] - s.c[1]) * s.u[0] - (p[0] - s.c[0]) * s.u[1]) < s.half[1] + CLEAR));
  // how well each point is seen from each stand, whichever way one looks
  const looks = open.flatMap((at) => {
    const good = all.map(({ p, n }) => {
      const d: P3 = [p[0] - at[0], p[1] - at[1], p[2] - up], far = Math.hypot(...d), slant = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / far;
      if (slant < 0.05) return 0;
      const u = d.map((v) => v / far) as P3;
      return near.some((s) => { const t = meets(s, at, up, u); return t !== null && t < far - 0.07; }) ? 0 : SEEN + (1 - SEEN) * Math.min(1, slant / Math.max(far, 1) ** 2 / FINE);
    });
    return Array.from({ length: 16 }, (_, k) => {
      const look = (k * Math.PI) / 8, [c, s] = [Math.cos(look), Math.sin(look)];
      return { from: { at, up, look } as From, sees: all.map(({ p }, i) => { const [x, y] = [p[0] - at[0], p[1] - at[1]], on = x * c + y * s; return good[i] && on > 0.05 && Math.abs(y * c - x * s) < on * HALF * 0.97 && Math.abs(p[2] - up) < on * HALF * 0.97 ? good[i] : 0; }) };
    });
  });
  const views: From[] = [], best = new Array<number>(all.length).fill(0), can = all.map((_, i) => looks.reduce((m, l) => Math.max(m, l.sees[i]), 0)), whole = can.reduce((s, v) => s + v, 0);
  const sum = () => best.reduce((s, v) => s + v, 0);
  while (views.length < most && looks.length) {
    let gain = 0, pick = looks[0];
    for (const l of looks) { let g = 0; for (let i = 0; i < best.length; i++) if (l.sees[i] > best[i]) g += l.sees[i] - best[i]; if (g > gain) { gain = g; pick = l; } }
    if (gain < 0.02 * whole) break;
    views.push(pick.from); pick.sees.forEach((v, i) => { best[i] = Math.max(best[i], v); });
  }
  return { views, shown: whole ? sum() / whole : 0 };
}

/** A look for the whole building: how each thing is made in it. Only what is in a picture is named, or the model puts the rest in as well. */
type Made = { name: string; wood: string; soft: string; frame: string; light: string; /** What that light makes of a white wall: every room of the building gets the same (lib/blend.ts). */ tone: Tone };
export const STYLES = {
  plain: { name: 'Bright and plain', wood: 'light oak', soft: 'black', frame: 'thin dark', light: 'soft even daylight', tone: [-0.06, -0.06, -0.06] },
  warm: { name: 'Warm wood', wood: 'walnut', soft: 'cognac leather', frame: 'dark bronze', light: 'warm late-afternoon light', tone: [-0.05, -0.09, -0.15] },
  cool: { name: 'White and steel', wood: 'white', soft: 'pale grey', frame: 'white', light: 'cool clear daylight', tone: [-0.06, -0.04, -0.02] },
  loft: { name: 'Old workshop', wood: 'reclaimed timber', soft: 'worn brown leather', frame: 'black steel', light: 'soft overcast daylight', tone: [-0.12, -0.12, -0.13] },
} as const satisfies Record<string, Made>;
export type Style = keyof typeof STYLES;
const WOODEN = /desk|table|shel|cupboard|wardrobe|counter|worktop|bed|cabinet/, SOFT = /chair|sofa|bench|stool/;

/** What the image model is asked for one picture. `words` are somebody's own, on top of the style. */
export function promptFor(b: Building, level: number, room: Room, from: From, style: Style, words = '', seen = inView(b, from)): string {
  const looks = finishOf(b, b.levels[level], room), is = (side: keyof Finish) => looks[side].is ?? '', { wood, soft, frame, light } = STYLES[style];
  const made = (name: string) => (WOODEN.test(name) ? `${wood} ${name}` : name === 'chair' ? `${soft} four-legged chair` : SOFT.test(name) ? `${soft} ${name}` : name);
  const pit = seen.well && !seen.well.all && (seen.things.find((t) => t.name === 'stairs')?.n ?? 2); // the stairs in it, named with it: named on their own, there is a second flight beside it
  const parts = [
    seen.windows ? `${count(seen.windows, 'window')} with ${frame} frames and daylight behind` : '', seen.doors ? count(seen.doors, 'plain open doorway') : '',
    ...seen.leaves.map(({ n, where }) => `${count(n, `flat ${wood} door`)} with ${n === 1 ? 'a handle' : 'handles'} ${where}`), // the leaves of open doors: called open, they are painted narrower, with an opening beside them that is not there, and called closed, there is another door besides
    ...seen.behind.map(({ n, where }) => `${count(n, `${seen.leaves.length ? 'more ' : ''}flat ${wood} door`)} standing open behind the ${n === 1 ? 'doorway' : 'doorways'} ${where}`),
    ...seen.things.filter((t) => !pit || !/^(stairs|landing)$/.test(t.name)).map((t) => (t.name === 'stairs' ? `${count(t.n, 'flight')} of stairs` : `${count(t.n, `${t.more ? 'more ' : ''}${made(t.name)}`)}${t.where ? ` ${t.where}` : ''}`)),
    !seen.well ? '' : seen.well.all ? `an open stairwell instead of a floor: one looks down past concrete beams at the walls${seen.well.window ? ' and the window' : ''} of the storey below` : `an open stairwell in the floor ${seen.well.where}, with straight edges and no railing, in which ${pit === 1 ? 'one flight of concrete stairs goes' : 'concrete stairs go'} down`,
    WALL[is('wall')] ?? 'plain painted walls', seen.well?.all ? '' : FLOOR[is('floor')] ?? 'a plain floor', CEILING[is('ceiling')] ?? 'a plain ceiling',
  ].filter(Boolean);
  const none = [seen.windows ? 'no other window' : 'no window', seen.doors || seen.leaves.length ? 'no other door' : 'no door', seen.things.length ? 'no other furniture' : 'no furniture'];
  return [
    'Turn this plain 3D render into a realistic photograph of the same room, taken with the same camera.',
    'Keep every wall, corner, door, window and opening exactly where it is, at the same size.',
    `In view: ${listed(parts)}. There is ${listed(none)}, and there are no people and no writing. Where a wall is bare, it stays bare.`,
    words.trim() && `For what is in view, this style: ${words.trim().replace(/\.$/, '')}.`,
    `${light[0].toUpperCase()}${light.slice(1)}, true materials, an architectural photograph.`,
  ].filter(Boolean).join(' ');
}

/** A short name for a room as it is now: its shape, its doors and windows, what stands in it and its surfaces. When any of that changes so does this, and a picture that was painted of it is no longer of this room. */
export function stampOf(b: Building, level: number, room: Room): string {
  const lv = b.levels[level], walls = wallsOf(lv), round = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)), looks = finishOf(b, lv, room);
  const near = (p: Point) => [room.outline, ...room.holes].some((ring) => ring.some((a, i) => { const z = ring[(i + 1) % ring.length], [dx, dy] = [z[0] - a[0], z[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < 0.6; }));
  const all = round([level, floorsOf(b)[level], lv.height, room.outline, room.holes, b.colors ?? null, [looks.floor.is, looks.wall.is, looks.ceiling.is],
    (lv.openings ?? []).flatMap((o) => { const p = pointOn(walls[o.wall], o.at + o.width / 2); return near(p) ? [[p, o.width, o.height, o.sill ?? null, o.kind, o.door ?? null, o.hinge ?? null, o.opens ?? null]] : []; }),
    (lv.fixtures ?? []).filter((f) => holds(room, f.at))]);
  let [h, k] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < all.length; i++) { const c = all.charCodeAt(i); h = Math.imul(h ^ c, 2654435761); k = Math.imul(k ^ c, 1597334677); }
  h = Math.imul(h ^ (h >>> 16), 2246822507) ^ Math.imul(k ^ (k >>> 13), 3266489909); k = Math.imul(k ^ (k >>> 16), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
  return (k >>> 0).toString(16).padStart(8, '0') + (h >>> 0).toString(16).padStart(8, '0');
}
