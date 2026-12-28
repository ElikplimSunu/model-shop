// Correcting a reading: each function takes a building and gives back a changed copy, never touching the first.
import { circleOf, pointOn, straights, wallsOf, type Building, type Level, type Mark, type Opening, type Point, type Wall } from './building.ts';

/** One wall, door or window of a floor; a wall is numbered as openings number it. `maybe`: what the reader left out, a pair of lines or a door in no wall. */
export type Part = { level: number; kind: 'wall' | 'opening' | 'maybe'; i: number };

const YOU: Mark = { from: 'you', sure: true, checked: true };
const round = (v: number) => +v.toFixed(3);
const near = ([x, y]: Point): Point => [round(x), round(y)];
const dist = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
type Line = { from: Point; to: Point; bow?: number };

/** A point's place along a wall and its distance from the wall's line. */
export function along(w: Line, [x, y]: Point) {
  const o = circleOf(w);
  if (o) { // how far round from the wall's middle, so that a point past either end stays past that end
    const d = [x - o.c[0], y - o.c[1]], a = o.side * (o.start - Math.atan2(d[1], d[0])) - o.turn / 2, L = o.r * o.turn;
    return { s: L / 2 + o.r * (a - 2 * Math.PI * Math.round(a / (2 * Math.PI))), off: Math.abs(Math.hypot(d[0], d[1]) - o.r), L };
  }
  const L = dist(w.from, w.to) || 1, u = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L], d = [x - w.from[0], y - w.from[1]];
  return { s: d[0] * u[0] + d[1] * u[1], off: Math.abs(d[0] * u[1] - d[1] * u[0]), L };
}
/** The point of a wall nearest to p, and how far that is. */
export const nearest = (w: Line, p: Point) => { const { s, L } = along(w, p), at = pointOn(w, Math.max(0, Math.min(L, s))); return { at, gap: dist(at, p) }; };

/** Where a part starts and ends, how long it is, and for a curved wall the points along its curve. */
export const ends = (lv: Level, part: Part): { from: Point; to: Point; length: number; via?: Point[] } => {
  if (part.kind === 'maybe') { const [from, to] = lv.maybe![part.i]; return { from, to, length: dist(from, to) }; }
  const walls = wallsOf(lv);
  if (part.kind === 'wall') { const w = walls[part.i]; return { ...w, ...(w.bow && { via: [w.from, ...straights(w, 0).map((p) => p.to)] }) }; }
  const o = lv.openings![part.i], w = walls[o.wall];
  const [from, to] = [pointOn(w, o.at), pointOn(w, o.at + o.width)];
  return { from, to, length: o.width, ...(w.bow && { via: [from, ...straights(w, 0, [o.at, o.at + o.width]).map((p) => p.to)] }) };
};
export const markOf = (lv: Level, part: Part): Partial<Mark> | undefined => part.kind === 'opening' ? lv.openings?.[part.i] : part.kind === 'wall' ? wallsOf(lv)[part.i]?.mark : undefined;
const open = (m?: Partial<Mark>) => m?.sure === false && !m.checked;

/** The door that a wall is there for, when that is all it is there for: a swing was drawn with no wall to stand in, so the reader gave it a short one. */
export function ownWall(lv: Level, wall: number): number | null {
  const w = wallsOf(lv)[wall], on = (lv.openings ?? []).flatMap((o, i) => (o.wall === wall ? [i] : [])), o = lv.openings?.[on[0]];
  return wall >= lv.outline.length && on.length === 1 && o!.kind === 'door' && !!o!.door && open(o) && open(w.mark) && w.length <= o!.width + 0.25 ? on[0] : null;
}
/** The same door in a building read before the reader did that: left out, and listed. */
export const loose = (lv: Level, part: Part) => part.kind === 'maybe' && lv.maybe![part.i][3] === 'door';
/** The pairs of lines that were left out of a floor. */
export const linesOut = (lv: Level, level: number) => (lv.maybe ?? []).map((_, i): Part => ({ level, kind: 'maybe', i })).filter((p) => !loose(lv, p));

/** What to check on a floor, first what changes the rooms most: walls, the longest first, then doors, those in no wall before the rest, then windows. */
export function toCheck(lv: Level, level: number): Part[] {
  const own = (o: Opening) => ownWall(lv, o.wall) !== null; // asked once, as a door, and not a second time as a wall
  const walls = wallsOf(lv).map((w, i) => ({ w, i })).filter(({ w, i }) => open(w.mark) && ownWall(lv, i) === null).sort((a, z) => z.w.length - a.w.length).map(({ i }): Part => ({ level, kind: 'wall', i }));
  const holes = (lv.openings ?? []).map((o, i) => ({ o, i })).filter(({ o }) => open(o)).sort((a, z) => Number(a.o.kind === 'window') - Number(z.o.kind === 'window') || Number(own(z.o)) - Number(own(a.o))).map(({ i }): Part => ({ level, kind: 'opening', i }));
  return [...walls, ...(lv.maybe ?? []).map((_, i): Part => ({ level, kind: 'maybe', i })).filter((p) => loose(lv, p)), ...holes];
}

export const nameOf = (lv: Level, part: Part) => {
  if (part.kind === 'maybe') return loose(lv, part) ? 'Door in no wall' : 'Lines left out';
  if (part.kind === 'wall') return part.i < lv.outline.length ? 'Outside wall' : 'Inside wall';
  const o = lv.openings![part.i];
  return `${o.kind === 'window' ? 'Window' : 'Door'}${o.tag ? ` ${o.tag}` : ''}`;
};
/** Why a part is sure or not, in words. */
export function why(lv: Level, part: Part): string {
  if (loose(lv, part)) return 'A door\'s swing is drawn here, but no wall was found for it to stand in, so it is not in the model.';
  if (part.kind === 'maybe') return 'Two lines side by side, taken for furniture or a stair, so not built.';
  const m = markOf(lv, part);
  if (!m?.from) return '';
  if (m.from === 'you') return 'You put it here.';
  if (m.checked) return 'You checked it.';
  if (m.from === 'tag') return 'Placed from its tag alone: no glass was found drawn there.';
  const o = part.kind === 'opening' ? lv.openings![part.i] : null;
  if (o && ownWall(lv, o.wall) !== null) return 'A door\'s swing is drawn here, but no wall was found for it to stand in, so it was given a short wall of its own.';
  if (m.sure) return m.from === 'ai' ? 'Read by the AI model, and the drawing confirms it.' : 'Measured from the drawing, with a second sign that it is there.';
  if (lv.sheet?.scan) return 'Traced from a scan, so look at it yourself.';
  return m.from === 'ai' ? 'Read by the AI model. Nothing in the drawing\'s own lines confirms it.' : o?.kind === 'window' ? 'Thin lines across a wall, with no window tag beside them.' : o ? 'A gap in a wall, with no door swing drawn in it.' : 'Two lines side by side, and little else to say that it is there.';
}

/** A door's or window's heights in words, and whether anything in the drawing gives them. */
export const heightOf = (o: Opening) => `${o.height.toFixed(2)} m high${o.sill !== undefined ? `, ${o.sill.toFixed(2)} m above the floor` : ''}${o.assumed === 'height' ? ' (assumed)' : o.assumed ? ' (that last one is assumed)' : ''}.`;

/** What of a floor's heights nothing in the drawing gives; empty when all are known. */
export function assumedOn(lv: Level): string {
  const n = (lv.openings ?? []).filter((o) => o.assumed).length, all = lv.openings?.length ?? 0;
  const said = [lv.assumed && 'the height of the storey', n > 0 && (n === all ? 'how high its doors and windows are' : `how high ${n} of its ${all} doors and windows ${n === 1 ? 'is' : 'are'}`)].filter(Boolean).join(', nor ');
  return said && `Nothing in the drawing says ${said}. The usual heights stand in.`;
}

const change = (b: Building, level: number, f: (lv: Level) => Partial<Level>): Building => ({ ...b, levels: b.levels.map((lv, i) => (i === level ? { ...lv, ...f(lv) } : lv)) });

/** Openings keep their place in the building when their walls move. One that no longer fits its wall goes. */
function settle(before: Wall[], after: Wall[], openings: Opening[]): Opening[] {
  return openings.flatMap((o) => {
    const [w, v] = [before[o.wall], after[o.wall]];
    if (w.from.join() === v.from.join() && w.to.join() === v.to.join() && w.bow === v.bow) return [o];
    const s = along(v, pointOn(w, o.at + o.width / 2)).s - o.width / 2;
    return o.width > v.length + 1e-6 ? [] : [{ ...o, at: round(Math.max(0, Math.min(v.length - o.width, s))) }];
  });
}

/** Take a part away. An outside wall stays: without it the floor has no outline. A wall that was only there for a door goes with it. */
export function remove(b: Building, { level, kind, i }: Part): Building {
  const all = b.levels[level], wall = kind === 'opening' ? all.openings![i].wall : -1;
  if (wall >= 0 && ownWall(all, wall) !== null) return remove(b, { level, kind: 'wall', i: wall });
  return change(b, level, (lv) => {
    if (kind === 'maybe') return { maybe: lv.maybe!.filter((_, j) => j !== i) };
    if (kind === 'opening') return { openings: lv.openings!.filter((_, j) => j !== i) };
    const n = lv.outline.length;
    if (i < n) return {};
    return { walls: lv.walls!.filter((_, j) => j !== i - n), openings: (lv.openings ?? []).filter((o) => o.wall !== i).map((o) => (o.wall > i ? { ...o, wall: o.wall - 1 } : o)),
      ...(lv.curves && { curves: lv.curves.filter((c) => c.wall !== i).map((c) => (c.wall > i ? { ...c, wall: c.wall - 1 } : c)) }) };
  });
}

/** Say a part is right: it stays as it is and leaves the list of what to check. A pair of lines that was left out becomes a wall, and a door in no wall gets a short one to stand in. */
export function accept(b: Building, { level, kind, i }: Part): Building {
  const all = b.levels[level], wall = kind === 'opening' ? all.openings![i].wall : -1;
  if (wall >= 0 && ownWall(all, wall) !== null) b = accept(b, { level, kind: 'wall', i: wall });
  return change(b, level, (lv) => {
    if (loose(lv, { level, kind, i })) {
      const [a, z] = lv.maybe![i], width = round(dist(a, z)), u = [(z[0] - a[0]) / width, (z[1] - a[1]) / width], out = (p: Point, by: number) => near([p[0] + u[0] * by, p[1] + u[1] * by]);
      return { maybe: lv.maybe!.filter((_, j) => j !== i), walls: [...(lv.walls ?? []), [out(a, -0.1), out(z, 0.1), 0.1, YOU]],
        openings: [...(lv.openings ?? []), { wall: lv.outline.length + (lv.walls ?? []).length, at: 0.1, width, height: Math.min(2.1, lv.height), kind: 'door', ...YOU }] };
    }
    if (kind === 'maybe') { const [a, z, t] = lv.maybe![i]; return { maybe: lv.maybe!.filter((_, j) => j !== i), walls: [...(lv.walls ?? []), [a, z, t, { from: 'lines', sure: true, checked: true }]] }; }
    if (kind === 'opening') return { openings: lv.openings!.map((o, j) => (j === i ? { ...o, from: o.from ?? 'you', sure: true, checked: true as const } : o)) };
    const n = lv.outline.length;
    if (i < n) return lv.sheet ? { sheet: { ...lv.sheet, outline: { ...lv.sheet.outline, sure: true, checked: true } } } : {};
    return { walls: lv.walls!.map((w, j) => (j === i - n ? [w[0], w[1], w[2] ?? b.wallThickness, { from: w[3]?.from ?? 'you', sure: true, checked: true }] : w)) };
  });
}

/** Put an inside wall's ends elsewhere, or push an outside wall in or out (its two corners go with it). Walls that met it still do. */
export function moveWall(b: Building, { level, i }: Part, from: Point, to: Point): Building {
  return change(b, level, (lv) => {
    const before = wallsOf(lv), old = before[i], n = lv.outline.length, t = old.thickness ?? b.wallThickness;
    if (dist(from, to) < 0.1) return {};
    const outline = i < n ? lv.outline.map((p, j) => (j === i ? near(from) : j === (i + 1) % n ? near(to) : p)) : lv.outline;
    const shift = [from[0] - old.from[0], from[1] - old.from[1]], slid = dist([to[0] - shift[0], to[1] - shift[1]], old.to) < 1e-6; // moved as a whole, not by one end
    const follow = (p: Point, a: Point, z: Point): Point => { // an end that stood on this wall goes with it, along its own wall
      if (!slid || nearest(old, p).gap > t / 2 + 0.12) return p;
      const L = dist(a, z) || 1, u = [(z[0] - a[0]) / L, (z[1] - a[1]) / L], d = shift[0] * u[0] + shift[1] * u[1];
      return near([p[0] + u[0] * d, p[1] + u[1] * d]);
    };
    const walls = (lv.walls ?? []).map((w, j): NonNullable<Level['walls']>[number] => j === i - n ? [near(from), near(to), w[2] ?? b.wallThickness, YOU] : [follow(w[0], w[0], w[1]), follow(w[1], w[0], w[1]), ...(w.slice(2) as [number?, Mark?])]);
    const curves = lv.curves?.map((c) => { const w = wallsOf({ ...lv, outline, walls, curves: undefined })[c.wall]; return { ...c, bow: Math.max(-w.length, Math.min(w.length, c.bow)) }; }); // a wall made shorter bends no further than it can
    const next = { ...lv, outline, walls, ...(curves && { curves }) };
    return { outline, walls, ...(curves && { curves }), openings: settle(before, wallsOf(next), lv.openings ?? []), ...(i < n && lv.sheet && { sheet: { ...lv.sheet, outline: YOU } }) };
  });
}

export const setThickness = (b: Building, { level, i }: Part, t: number): Building => change(b, level, (lv) => (!(t >= 0.03 && t <= 1.5) ? {} : i < lv.outline.length ? { sides: lv.outline.map((_, j) => (j === i ? round(t) : lv.sides?.[j] ?? b.wallThickness)) } : { walls: lv.walls!.map((w, j) => (j === i - lv.outline.length ? [w[0], w[1], round(t), YOU] : w)) }));

/** Bend a wall: its middle stands `bow` metres to the left of the straight line from its start to its end, to the right when negative, and 0 makes it straight. */
export function setBow(b: Building, { level, i }: Part, bow: number): Building {
  return change(b, level, (lv) => {
    const before = wallsOf(lv), { from, to, thickness: t = b.wallThickness } = before[i], L = dist(from, to), k = Math.max(-L, Math.min(L, round(bow)));
    if (k && (circleOf({ from, to, bow: k })?.r ?? 0) <= t / 2 + 0.1) return {};
    const curves = [...(lv.curves ?? []).filter((c) => c.wall !== i), ...(k ? [{ wall: i, bow: k }] : [])], n = lv.outline.length;
    return { curves: curves.length ? curves : undefined, openings: settle(before, wallsOf({ ...lv, curves }), lv.openings ?? []),
      ...(i >= n ? { walls: lv.walls!.map((w, j) => (j === i - n ? [w[0], w[1], w[2] ?? b.wallThickness, YOU] : w)) } : lv.sheet && { sheet: { ...lv.sheet, outline: YOU } }) };
  });
}

/** Move an opening along its wall or change its size, keeping it on the wall and under the ceiling. A height a person gives is no longer assumed. */
export function setOpening(b: Building, { level, i }: Part, next: { at?: number; width?: number; height?: number; sill?: number }): Building {
  return change(b, level, (lv) => ({ openings: lv.openings!.map((o, j) => {
    if (j !== i) return o;
    const L = wallsOf(lv)[o.wall].length, width = Math.min(L, Math.max(0.3, next.width ?? o.width)), at = next.at ?? o.at + (o.width - width) / 2;
    const { assumed, ...rest } = o, up = o.sill !== undefined, sill = up ? Math.max(0, Math.min(lv.height - 0.3, next.sill ?? o.sill!)) : 0, height = Math.max(0.3, Math.min(lv.height - sill, next.height ?? o.height));
    const left = next.height !== undefined ? (up && assumed && next.sill === undefined ? 'sill' : undefined) : next.sill !== undefined && assumed === 'sill' ? undefined : assumed;
    return { ...rest, ...YOU, width: round(width), at: round(Math.max(0, Math.min(L - width, at))), height: round(height), ...(up && { sill: round(sill) }), ...(left && { assumed: left }) };
  }) }));
}

/** How high a storey is, floor to ceiling; never lower than its tallest door or window. */
export const setStorey = (b: Building, level: number, height: number): Building => change(b, level, (lv) => ({ height: round(Math.max(1.5, Math.min(30, height), ...(lv.openings ?? []).map((o) => (o.sill ?? 0) + o.height))), assumed: undefined }));

export const addWall = (b: Building, level: number, from: Point, to: Point, t = 0.12): Building => (dist(from, to) < 0.2 ? b : change(b, level, (lv) => ({ walls: [...(lv.walls ?? []), [near(from), near(to), t, YOU]] })));

/** A door or window of the usual size on the wall nearest to p, within half a metre of it; the same building when there is none. */
export function addOpening(b: Building, level: number, kind: 'door' | 'window', p: Point): Building {
  const lv = b.levels[level], best = wallsOf(lv).map((w, wall) => ({ wall, w, gap: nearest(w, p).gap })).filter(({ w }) => w.length > 0.4).sort((a, z) => a.gap - z.gap)[0];
  if (!best || best.gap > 0.5) return b;
  const like = (lv.openings ?? []).filter((o) => o.kind === kind).map((o) => o.width).sort((a, z) => a - z), usual = like[like.length >> 1] ?? (kind === 'door' ? 0.9 : 1.2);
  const width = Math.min(usual, best.w.length), at = round(Math.max(0, Math.min(best.w.length - width, along(best.w, p).s - width / 2)));
  return change(b, level, () => ({ openings: [...(lv.openings ?? []), { wall: best.wall, at, width: round(width), height: kind === 'door' ? Math.min(2.1, lv.height) : Math.min(1.5, lv.height - 0.9), ...(kind === 'window' && { sill: 0.9 }), kind, ...YOU }] }));
}

/** A drawn end jumps onto a wall that is close by, and a nearly square line becomes square. */
export function snap(lv: Level, p: Point, from?: Point, skip = -1, reach = 0.2): Point {
  let q = p;
  if (from) { const [dx, dy] = [Math.abs(p[0] - from[0]), Math.abs(p[1] - from[1])]; if (dy < 0.14 * dx) q = [p[0], from[1]]; else if (dx < 0.14 * dy) q = [from[0], p[1]]; }
  const hit = wallsOf(lv).map((w, i) => ({ w, i, ...nearest(w, q) })).filter(({ i, gap }) => i !== skip && gap < reach).sort((a, z) => a.gap - z.gap)[0];
  if (!hit) return near(q);
  if (!from || hit.w.bow) return near(hit.at);
  // keep the drawn line's direction: meet the wall where that line crosses it
  const u = [q[0] - from[0], q[1] - from[1]], v = [hit.w.to[0] - hit.w.from[0], hit.w.to[1] - hit.w.from[1]], cross = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(cross) < 0.3 * Math.hypot(...u) * Math.hypot(...v)) return near(q);
  const s = ((hit.w.from[0] - from[0]) * v[1] - (hit.w.from[1] - from[1]) * v[0]) / cross;
  return near([from[0] + u[0] * s, from[1] + u[1] * s]);
}

/** The height of each level's floor, metres from the ground, as the 3D view stacks them. */
export function floorsOf(b: Building): number[] {
  let z = b.base ?? 0;
  return b.levels.map((lv) => { const at = z; z += lv.height + (b.slab ?? 0.2); return at; });
}

/** The wall, door or window at a point in space: plan x and y, and a height. */
export function partAt(b: Building, p: Point, z: number): Part | null {
  const level = floorsOf(b).findLastIndex((f) => z >= f - 0.01), lv = b.levels[level];
  if (!lv || z > floorsOf(b)[level] + lv.height + 0.01) return null;
  const up = z - floorsOf(b)[level], walls = wallsOf(lv), reach = (w: Wall) => (w.thickness ?? b.wallThickness) / 2 + 0.06;
  const hole = (lv.openings ?? []).findIndex((o) => { const { s, off } = along(walls[o.wall], p); return off < reach(walls[o.wall]) && s >= o.at && s <= o.at + o.width && up >= (o.sill ?? 0) && up <= (o.sill ?? 0) + o.height; });
  if (hole >= 0) return { level, kind: 'opening', i: hole };
  const hit = walls.map((w, i) => ({ i, gap: nearest(w, p).gap - reach(w) })).sort((a, z) => a.gap - z.gap)[0];
  return hit && hit.gap <= 0 ? { level, kind: 'wall', i: hit.i } : null;
}
export const same = (a: Part | null, z: Part | null) => !!a && !!z && a.level === z.level && a.kind === z.kind && a.i === z.i;
/** Whether a part is really there: after an undo, a picked one may be gone. */
export const exists = (b: Building, p: Part | null): p is Part => !!p && !!b.levels[p.level] && p.i < (p.kind === 'wall' ? wallsOf(b.levels[p.level]) : (p.kind === 'opening' ? b.levels[p.level].openings : b.levels[p.level].maybe) ?? []).length;
