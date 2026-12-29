// What the image model is asked for. It is told exactly what is in the picture, since what it is not told it makes up: asked for "an office",
// it put a second window and two more desks into a room of the demo clinic; told what was there and that there is nothing else, it added nothing.
import type { Tone } from './blend.ts';
import { partsOf, pointOn, wallsOf, type Building, type Point } from './building.ts';
import { floorsOf } from './edit.ts';
import { meets, sightsOf, type Sight } from './find.ts';
import { holds, type Room } from './rooms.ts';
import { finishOf, type Finish } from './surfaces.ts';
import { EYE, free, placeOf, type Place } from './walk.ts';

/** Where a picture is taken from: a point of the plan, metres up, and which way it looks (radians, anticlockwise from the plan's right, and up from level). */
export type From = { at: Point; up: number; look: number; tilt?: number };
export const SIGHT = 100; // degrees that a picture takes in, both ways: four of them go all the way round and lap over each other a little
export const HALF = Math.tan((SIGHT * Math.PI) / 360);

const FLOOR: Record<string, string> = { oak: 'oak floorboards', walnut: 'dark walnut floorboards', carpet: 'grey carpet tiles', carpetblue: 'blue-grey carpet tiles', vinyl: 'a smooth light grey vinyl floor', tiles: 'light stone-coloured floor tiles', slate: 'dark slate floor tiles', terrazzo: 'a terrazzo floor', concrete: 'a polished concrete floor' };
const WALL: Record<string, string> = { white: 'plain white painted walls', cream: 'plain cream painted walls', grey: 'plain light grey painted walls', green: 'plain sage green painted walls', blue: 'plain soft blue painted walls', clay: 'plain clay red painted walls', tiles: 'glossy white wall tiles', brick: 'walls of red brick', panel: 'walls of upright wood panels', concrete: 'bare concrete walls' };
const CEILING: Record<string, string> = { plaster: 'a smooth white ceiling', grid: 'a suspended ceiling of white mineral tiles', boards: 'a ceiling of pale wood boards', concrete: 'a bare concrete ceiling' };

const MANY = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n: number, one: string) => `${MANY[n] ?? 'many'} ${n === 1 ? one : /(s|sh|ch|x)$/.test(one) ? `${one}es` : one === 'shelf' ? 'shelves' : `${one}s`}`;
const listed = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);

/** Where a point of a picture lies on the plan, at one metre along the look: for `past` in lib/look.ts. */
export const rayOf = ({ look, tilt = 0 }: From, px: number) => { const [c, s, ct, st] = [Math.cos(look), Math.sin(look), Math.cos(tilt), Math.sin(tilt)]; return (x: number, y: number): Point => { const u = (((x + 0.5) / px) * 2 - 1) * HALF, v = (1 - ((y + 0.5) / px) * 2) * HALF, on = ct - v * st; return [c * on + s * u, s * on - c * u]; }; };

/** What can be seen in a picture: how many doors and windows, and which things and how many of each. Found by looking along lines through it, as an eye would. */
export function inView(b: Building, from: From, sights: Sight[] = sightsOf(b), across = 48) {
  const doors = new Map<string, number>(), windows = new Map<string, number>(), things = new Map<string, { name: string; n: number }>();
  const floors = floorsOf(b), up = Math.max(0, floors.findLastIndex((f) => from.up >= f)), low = floors[up] - from.up, high = low + b.levels[up].height, near = sights.filter((s) => s.level === up), [c, s] = [Math.cos(from.look), Math.sin(from.look)], [ct, st] = [Math.cos(from.tilt ?? 0), Math.sin(from.tilt ?? 0)];
  for (let i = 0; i < across; i++) for (let j = 0; j < across; j++) {
    const [u, v] = [(((i + 0.5) / across) * 2 - 1) * HALF, (1 - ((j + 0.5) / across) * 2) * HALF], [on, z] = [ct - v * st, st + v * ct], d: [number, number, number] = [c * on + s * u, s * on - c * u, z]; // to the right of the look is a turn clockwise
    let best: Sight | null = null, far = z < 0 ? low / z : high / z; // no further than the floor or the ceiling
    for (const x of near) { const t = meets(x, from.at, from.up, d); if (t !== null && t < far) { far = t; best = x; } }
    if (!best) continue;
    if (best.thing) { const k = String(best.i), had = things.get(k); if (had) had.n++; else things.set(k, { name: best.thing.split('|')[0].toLowerCase(), n: 1 }); }
    else if (best.part!.kind === 'opening') { const o = b.levels[up].openings![best.part!.i], m = o.kind === 'window' ? windows : doors, k = String(best.part!.i); m.set(k, (m.get(k) ?? 0) + 1); }
  }
  const enough = (n: number) => n >= 3, kinds = new Map<string, number>(); // two lines out of 2,304 are a sliver that nobody would name
  for (const { name, n } of things.values()) if (enough(n)) kinds.set(name, (kinds.get(name) ?? 0) + 1);
  return { doors: [...doors.values()].filter(enough).length, windows: [...windows.values()].filter(enough).length, things: [...kinds].map(([name, n]) => ({ name, n })) };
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
/**
 * Where to take the pictures of a room from: as few as show all of it well. A room is best taken from its corners, as photographers of houses
 * do: from one of them nearly everything is in one picture, and the opposite one shows the rest and the other side of the furniture.
 */
export function viewsOf(b: Building, level: number, room: Room, most = 6, sights: Sight[] = sightsOf(b)): { views: From[]; shown: number } {
  const all = skin(b, level, room), floor = floorsOf(b)[level], up = floor + Math.min(EYE, b.levels[level].height * 0.6), near = sights.filter((s) => s.level === level), ring = room.outline, own = { outline: ring, holes: room.holes };
  const stands: Point[] = [];
  const wide = Math.sqrt(room.area), off = Math.min(0.45, wide * 0.2);
  ring.forEach((p, i) => { // a step in from each corner, and from the middle of each long wall
    const a = ring[(i + ring.length - 1) % ring.length], z = ring[(i + 1) % ring.length], [la, lz] = [Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(z[0] - p[0], z[1] - p[1])], [ua, uz]: Point[] = [[(a[0] - p[0]) / la, (a[1] - p[1]) / la], [(z[0] - p[0]) / lz, (z[1] - p[1]) / lz]];
    stands.push([p[0] + (ua[0] + uz[0]) * off, p[1] + (ua[1] + uz[1]) * off]);
    if (lz > 5) for (const k of [1, -1]) stands.push([(p[0] + z[0]) / 2 - uz[1] * off * k, (p[1] + z[1]) / 2 + uz[0] * off * k]);
  });
  stands.push(room.at);
  // a person has to be able to stand there afterwards, to see the room just as it was painted: not in the leaf of an open door either
  const open = stands.filter((at) => holds(own, at) && free(placeIn(b), { at, feet: floor })).filter((p) => !near.some((s) => up > s.low - 0.1 && up < s.top + 0.1 && Math.abs((p[0] - s.c[0]) * s.u[0] + (p[1] - s.c[1]) * s.u[1]) < s.half[0] + CLEAR && Math.abs((p[1] - s.c[1]) * s.u[0] - (p[0] - s.c[0]) * s.u[1]) < s.half[1] + CLEAR));
  // how well each point is seen from each stand, whichever way one looks
  const looks = open.flatMap((at) => {
    const good = all.map(({ p, n }) => {
      const d: P3 = [p[0] - at[0], p[1] - at[1], p[2] - up], far = Math.hypot(...d), slant = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / far;
      if (slant < 0.05) return 0;
      const u = d.map((v) => v / far) as P3;
      return near.some((s) => { const t = meets(s, at, up, u); return t !== null && t < far - 0.07; }) ? 0 : Math.min(1, slant / Math.max(far, 1) ** 2 / FINE);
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
    if (gain < 0.035 * whole) break;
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
  const made = (name: string) => (WOODEN.test(name) ? `${wood} ${name}` : name === 'chair' ? `${soft} office chair` : SOFT.test(name) ? `${soft} ${name}` : name);
  const parts = [
    seen.windows ? `${count(seen.windows, 'window')} with ${frame} frames and daylight behind` : '', seen.doors ? `${count(seen.doors, 'plain open doorway')}` : '',
    ...seen.things.map((t) => count(t.n, made(t.name))), WALL[is('wall')] ?? 'plain painted walls', FLOOR[is('floor')] ?? 'a plain floor', CEILING[is('ceiling')] ?? 'a plain ceiling',
  ].filter(Boolean);
  const none = [seen.windows ? 'no other window' : 'no window', seen.doors ? 'no other door' : 'no door', seen.things.length ? 'no other furniture' : 'no furniture'];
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
