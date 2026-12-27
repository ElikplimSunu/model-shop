// The rooms of a level, worked out from its walls: what is left of the floor once every wall is cut away.
// The .ts ending lets tools/check_ifc.py run this with plain node.
import { booleanOpDWithPolyTree, ClipType, FillRule, pointInPolygonD, PointInPolygonResult, PolyTreeD, type PolyPathD } from 'clipper2-ts';
import { area, outlineOf, pointOn, runOf, straights, wallsOf, type Building, type Level, type Point, type Wall } from './building.ts';

/** How a room is measured, doorways closed: to the inside faces of its walls, or to the middle of them. */
export type Rule = 'faces' | 'centres';
/** No label inside: name and number are null. `at` is its first label's point, or else a point inside it. Outlines run anticlockwise, holes clockwise. */
export type Room = { name: string | null; number: string | null; labels: number; at: Point; area: number; outline: Point[]; holes: Point[][] };

const MIN = 0.5; // m2: smaller gaps are ducts and leftovers between walls, not rooms
const path = (pts: Point[]) => pts.map(([x, y]) => ({ x, y }));
export type Shape = [outline: Point[], holes: Point[][]];
export const net = ([outline, holes]: Shape) => area(outline) - holes.reduce((s, h) => s + area(h), 0);

/** Every separate piece of `keep` once `cut` is taken away, pieces standing inside a hole included. */
export function shapes(keep: Point[][], cut: Point[][], fill: FillRule, type = cut.length ? ClipType.Difference : ClipType.Union): Shape[] {
  const left = new PolyTreeD(), out: Shape[] = [];
  try {
    booleanOpDWithPolyTree(type, keep.map(path), cut.map(path), left, fill, 6); // 6 decimals: a thousandth of a millimetre
  } catch { return []; } // corners millions of kilometres out overflow its whole numbers: no rooms, and the page carries on
  const ring = (p: PolyPathD) => (p.poly ?? []).map(({ x, y }): Point => [x, y]);
  const walk = (node: PolyPathD) => {
    for (let i = 0; i < node.count; i++) {
      const p = node.child(i);
      if (!p.isHole) out.push([ring(p), Array.from({ length: p.count }, (_, k) => ring(p.child(k)))]);
      walk(p);
    }
  };
  walk(left);
  return out;
}

type Piece = Wall & { bent?: Piece[] }; // bent: all the straight pieces of the curved wall it is one of, in order

/** A room's edges moved from the faces of the walls to their middle: each by half the thickness of the wall it lies on. */
function toCentres(ring: Point[], walls: Piece[], t: number): Point[] {
  const lines = ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length], n = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, near = (a: number, b: number) => Math.abs(a - b) < 1e-5;
    let by = 0, on: Piece | undefined;
    for (const w of walls) {
      const h = (w.thickness ?? t) / 2, [r0, r1] = runOf(w, t), u = [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length];
      const [a, z] = [p, q].map(([x, y]) => [(x - w.from[0]) * u[0] + (y - w.from[1]) * u[1], (y - w.from[1]) * u[0] - (x - w.from[0]) * u[1]]); // along the wall, and off its middle
      const m = (a[0] + z[0]) / 2;
      if (near(Math.abs(a[1]), h) && near(a[1], z[1]) && m > -r0 && m < w.length + r1) { by = h; on = w; break; } // its side
      if ((near(a[0], w.length + r1) && near(z[0], w.length + r1) || near(a[0], -r0) && near(z[0], -r0)) && Math.abs(a[1] + z[1]) / 2 < h) by = h; // its end
    }
    const d = [(q[0] - p[0]) / n, (q[1] - p[1]) / n]; // the wall is on the right of every edge
    return { p: [p[0] + d[1] * by, p[1] - d[0] * by], q: [q[0] + d[1] * by, q[1] - d[0] * by], d, by, on };
  });
  type Line = (typeof lines)[number];
  /** The end of a curved wall may stand wholly inside the wall it runs into, where no room sees it: its middle is followed on until it meets the middle of that wall. */
  const hidden = (a: Line, b: Line, back: boolean): Point[] => {
    const all = a.on?.bent;
    if (!all || !b.by || b.on?.bent === all) return [];
    const w = a.on!, on = ((w.to[0] - w.from[0]) * a.d[0] + (w.to[1] - w.from[1]) * a.d[1] > 0) !== back, via: Point[] = []; // on: towards the curve's last piece
    const off = ([x, y]: Point) => (x - b.p[0]) * b.d[1] - (y - b.p[1]) * b.d[0], side = Math.sign(off(on ? w.from : w.to));
    for (let k = all.indexOf(w); all[k]; k += on ? 1 : -1) {
      const [p, q] = on ? [all[k].from, all[k].to] : [all[k].to, all[k].from], [u, v] = [off(p), off(q)];
      if (v * side <= 1e-6) return all[k] === w ? [] : [...via, [p[0] + ((q[0] - p[0]) * u) / (u - v), p[1] + ((q[1] - p[1]) * u) / (u - v)]];
      via.push(q);
    }
    return [];
  };
  return lines.flatMap((b, i): Point[] => { // each corner is where its two moved edges meet
    const a = lines.at(i - 1)!, cross = a.d[0] * b.d[1] - a.d[1] * b.d[0];
    const s = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / cross;
    const c: Point = [a.p[0] + a.d[0] * s, a.p[1] + a.d[1] * s], via = hidden(a, b, false), into = hidden(b, a, true);
    if (via.length || into.length) return via.length ? via : into.reverse();
    // two edges almost in line meet far away, or never: step from one to the other instead
    return Math.hypot(c[0] - ring[i][0], c[1] - ring[i][1]) <= 4 * Math.max(a.by, b.by) + 1e-6 ? [c] : [a.q as Point, b.p as Point];
  });
}

/** The widest clear stretch on a line across a room, and its middle: a point well inside, with room for words. */
export function clear([outline, holes]: Shape): { at: Point; width: number } {
  const ys = outline.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  let best: Point = outline[0], wide = -1;
  for (const f of [0.5, 0.37, 0.63]) {
    const y = lo + (hi - lo) * f;
    const xs = [outline, ...holes].flatMap((r) => r.flatMap(([x0, y0], i) => { const [x1, y1] = r[(i + 1) % r.length]; return (y0 > y) !== (y1 > y) ? [x0 + ((y - y0) * (x1 - x0)) / (y1 - y0)] : []; })).sort((a, z) => a - z);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > wide + 1e-6) { wide = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
  }
  return { at: best, width: Math.max(0, wide) };
}

const at2 = ([x, y]: Point) => ({ x, y });
/** Whether a point is in a room: inside its outline and in none of its holes. */
export const holds = (r: { outline: Point[]; holes: Point[][] }, p: Point) => pointInPolygonD(at2(p), path(r.outline), 6) !== PointInPolygonResult.IsOutside
  && !r.holes.some((h) => pointInPolygonD(at2(p), path(h), 6) === PointInPolygonResult.IsInside);

export function roomsOf(b: Building, lv: Level, rule: Rule = 'faces'): Room[] {
  const all = wallsOf(lv).filter((w) => w.length > 0).flatMap((w): Piece[] => {
    const parts: Piece[] = straights(w, b.wallThickness);
    return parts.length > 1 ? parts.map((p, _, own) => Object.assign(p, { bent: own })) : parts;
  });
  const walls = all.map((w) => { // each wall's body, run on at both ends to close its corners, like the 3D view's
    const h = (w.thickness ?? b.wallThickness) / 2, at = (s: number, d: number) => pointOn(w, s, d), [r0, r1] = runOf(w, b.wallThickness);
    return [at(-r0, -h), at(w.length + r1, -h), at(w.length + r1, h), at(-r0, h)];
  });
  const found = shapes([outlineOf(lv)], walls, FillRule.NonZero).filter((s) => net(s) >= MIN).map((s): Room => {
    const [outline, holes] = s;
    const inside = (lv.rooms ?? []).filter(({ at }) => holds({ outline, holes }, at));
    const join = (parts: (string | undefined)[]) => parts.filter(Boolean).join(' + ') || null; // two labels in one space: open plan, or a wall is missing
    // moved to the middle of its walls, a narrow corner can cross itself: joined again, the largest piece is the room
    const m = rule === 'faces' ? s : shapes([outline, ...holes].map((r) => toCentres(r, all, b.wallThickness)), [], FillRule.Positive).sort((a, z) => net(z) - net(a))[0] ?? s;
    return { name: join(inside.map((r) => r.name)), number: join(inside.map((r) => r.number)), labels: inside.length, at: inside[0]?.at ?? clear(s).at, area: net(m), outline: m[0], holes: m[1] };
  });
  const order = (r: Room) => r.number ?? r.name ?? '\uffff'; // by number, then name, those without a label last, biggest first
  return found.sort((a, z) => order(a).localeCompare(order(z), 'en', { numeric: true }) || z.area - a.area);
}

/** The building with each level's rooms worked out, for tools/to_ifc.py: the rule for a room lives only here. */
export const withRooms = (b: Building) => ({ ...b, levels: b.levels.map((lv) => ({ ...lv, spaces: roomsOf(b, lv) })) });
