// Roofs over any plan whose corners are square, all their slopes equally steep, with a valley where two wings meet. Hipped: every outside
// wall has a slope. Winged: each wing has a ridge of its own and a gable at its end. Its own file, because it cuts shapes with the same library as lib/rooms.ts.
import { ClipType, FillRule } from 'clipper2-ts';
import { area, type Point } from './building.ts';
import { shapes } from './rooms.ts';

type Box = [x0: number, y0: number, x1: number, y1: number];
/** One slope: the part of the plan it covers, and how far a point lies in from the edge of the roof it rises from. */
export type Face = { outline: Point[]; inward: (p: Point) => number };

/** What of a shape lies where `f`, a flat function over the plan, is not below zero. */
export const trim = (ring: Point[], f: (p: Point) => number): Point[] => ring.flatMap((p, i) => {
  const q = ring[(i + 1) % ring.length], [a, z] = [f(p), f(q)];
  return [...(a >= 0 ? [p] : []), ...(a * z < 0 ? [[p[0] + ((q[0] - p[0]) * a) / (a - z), p[1] + ((q[1] - p[1]) * a) / (a - z)] as Point] : [])];
});
/** Without the corners that are none: a point given twice, or one in the middle of a straight edge. */
const tidy = (ring: Point[]) => {
  let out = ring;
  for (let n = -1; n !== out.length;) { n = out.length; out = out.filter((p, i) => { const [a, z] = [out[(i + n - 1) % n], out[(i + 1) % n]], u = [p[0] - a[0], p[1] - a[1]], v = [z[0] - p[0], z[1] - p[1]], L = Math.hypot(...u) * Math.hypot(...v); return L > 1e-10 && Math.abs(u[0] * v[1] - u[1] * v[0]) > 1e-5 * Math.sqrt(L); }); }
  return out;
};
/** Two shapes that touch in one point come as one ring that passes it twice: told apart, or the solid made from it is none. */
const apart = (given: Point[]): Point[][] => {
  const ring = given.flatMap((p, i) => { // a corner that touches the middle of an edge becomes a corner of that edge too
    const q = given[(i + 1) % given.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]), along = (r: Point) => ((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1])) / L;
    return [p, ...given.filter((r) => along(r) > 1e-5 && along(r) < L - 1e-5 && Math.abs((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / L < 1e-5).sort((r, s) => along(r) - along(s))];
  });
  for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) if (Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1]) < 1e-5) return [...apart(ring.slice(i, j)), ...apart([...ring.slice(j), ...ring.slice(0, i)])];
  return [ring];
};
const corners = ([x0, y0, x1, y1]: Box): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const steps = (v: number[]) => [...new Set(v.map((x) => +x.toFixed(6)))].sort((a, z) => a - z);

/** Whether every edge runs along x or y. */
export const square = (ring: Point[]) => ring.every((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.min(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) < 0.001; });

/** The largest rectangles that fit in a plan with square corners: each touches an edge on all four sides. */
function boxes(ring: Point[]): Box[] {
  const [xs, ys] = [0, 1].map((k) => steps(ring.map((p) => p[k])).filter((v, i, all) => !i || v - all[i - 1] > 0.001));
  const inside = (x: number, y: number) => ring.reduce((n, p, i) => { const q = ring[(i + 1) % ring.length]; return p[1] > y !== q[1] > y && x < p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]) ? !n : n; }, false);
  const cell = xs.slice(1).map((x, i) => ys.slice(1).map((y, j) => inside((x + xs[i]) / 2, (y + ys[j]) / 2)));
  const full = (i0: number, j0: number, i1: number, j1: number) => i0 >= 0 && j0 >= 0 && i1 < xs.length && j1 < ys.length && cell.slice(i0, i1).every((col) => col.slice(j0, j1).every(Boolean));
  const out: Box[] = [];
  for (let i0 = 0; i0 < xs.length; i0++) for (let i1 = i0 + 1; i1 < xs.length; i1++) for (let j0 = 0; j0 < ys.length; j0++) for (let j1 = j0 + 1; j1 < ys.length && full(i0, j0, i1, j1); j1++)
    if (!full(i0 - 1, j0, i1, j1) && !full(i0, j0 - 1, i1, j1) && !full(i0, j0, i1 + 1, j1) && !full(i0, j0, i1, j1 + 1)) out.push([xs[i0], ys[j0], xs[i1], ys[j1]]);
  return out;
}

/** The slopes of a hipped roof that goes `over` metres past the plan all round, and how far in from the plan's edge its highest ridge lies. */
export function hipped(plan: Point[], over: number): { faces: Face[]; half: number } {
  // A point's height is how far it lies in from the nearest edge, taken along x or y: in each rectangle that holds it the least of four
  // distances, and of all the rectangles the most. A slope is where one edge is the one that decides.
  const inner = boxes(plan), half = Math.max(...inner.map(([x0, y0, x1, y1]) => Math.min(x1 - x0, y1 - y0) / 2));
  const wide = shapes(inner.map(([x0, y0, x1, y1]) => corners([x0 - over, y0 - over, x1 + over, y1 + over])), [], FillRule.NonZero)[0][0], all = boxes(wide);
  return { faces: slopes(all.map((box) => ({ box, sides: edges(box) }))), half };
}

type Side = { k: 0 | 1; at: number; s: 1 | -1 }; // the edge line where p[k] = at; s: which way is in
type Part = { box: Box; sides: Side[] }; // what one rectangle carries, and the edges its slopes rise from
const edges = ([x0, y0, x1, y1]: Box): Side[] => [{ k: 0, at: x0, s: 1 }, { k: 1, at: y0, s: 1 }, { k: 0, at: x1, s: -1 }, { k: 1, at: y1, s: -1 }];

/** The slopes over some rectangles: over each, the roof is as high as the nearest of its edges allows, and where they lie over each other the highest counts. */
function slopes(parts: Part[]): Face[] {
  const same = (p: Side, q: Side) => p.k === q.k && p.s === q.s && Math.abs(p.at - q.at) < 1e-6, from = (d: Side) => (p: Point) => d.s * (p[d.k] - d.at);
  const lines = parts.flatMap((b) => b.sides).filter((d, i, list) => list.findIndex((q) => same(d, q)) === i);
  return lines.flatMap((d) => {
    const f = from(d), mine = parts.filter((b) => b.sides.some((q) => same(q, d))), rest = parts.filter((b) => !mine.includes(b));
    const keep = mine.map((b) => b.sides.reduce((ring, q) => (same(q, d) ? ring : trim(ring, (r) => from(q)(r) - f(r))), corners(b.box)));
    const higher = rest.map((b) => b.sides.reduce((ring, q) => trim(ring, (r) => from(q)(r) - f(r)), corners(b.box))).filter((r) => r.length > 2 && Math.abs(area(r)) > 1e-6);
    return shapes(keep, higher, FillRule.NonZero).flatMap(([outline]) => apart(outline)).map(tidy).filter((r) => r.length > 2 && area(r) > 1e-4).map((outline): Face => ({ outline, inward: f }));
  });
}

/** The slopes of a roof with a ridge along each wing and a gable at its end, as in `hipped`. The widest wing goes right through, and each narrower
 *  one runs into it as far as its ridge. `along`: which way the widest one's ridge runs, when it is not its longer side. Null: somewhere a gable
 *  would stand over the inside of the building, which takes a wall that is not there. */
export function winged(plan: Point[], over: number, along?: 'x' | 'y'): { faces: Face[]; half: number } | null {
  type Wing = { box: Box; k: 0 | 1; lo: number; hi: number; from: number; to: number }; // k: the way its ridge runs; lo to hi: across it; from, to: along it
  const inside = (p: Point) => plan.reduce((n, a, i) => { const q = plan[(i + 1) % plan.length]; return a[1] > p[1] !== q[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) / (q[1] - a[1])) * (q[0] - a[0]) ? !n : n; }, false);
  const wings = boxes(plan).sort((a, z) => Math.min(z[2] - z[0], z[3] - z[1]) - Math.min(a[2] - a[0], a[3] - a[1]) || area(corners(z)) - area(corners(a))).map((box, i): Wing => {
    const k = i === 0 && along ? (along === 'x' ? 0 : 1) : box[2] - box[0] >= box[3] - box[1] ? 0 : 1;
    return { box, k, lo: box[1 - k], hi: box[3 - k], from: box[k], to: box[k + 2] };
  });
  const half = Math.max(...wings.map((w) => (w.hi - w.lo) / 2)), parts: Part[] = [];
  for (const [i, w] of wings.entries()) {
    const ends = ([['from', 1], ['to', -1]] as const).map(([end, s]) => {
      const into = wings.slice(0, i).find((m) => m.k !== w.k && w.lo > m.from - 1e-6 && w.hi < m.to + 1e-6 && w[end] > m.lo - 1e-6 && w[end] < m.hi + 1e-6);
      if (into) return (into.lo + into.hi) / 2;
      for (let j = 0; j < 40; j++) { const across = w.lo + ((w.hi - w.lo) * (j + 0.5)) / 40, past = w[end] - s * 0.01; if (inside(w.k ? [across, past] : [past, across])) return null; }
      return w[end] - s * over;
    });
    if (ends[0] === null || ends[1] === null) return null;
    if (ends[1] - ends[0] < 1e-6) continue; // all of it lies under a wider one
    const [lo, hi] = [w.lo - over, w.hi + over];
    parts.push({ box: w.k ? [lo, ends[0], hi, ends[1]] : [ends[0], lo, ends[1], hi], sides: [{ k: (1 - w.k) as 0 | 1, at: lo, s: 1 }, { k: (1 - w.k) as 0 | 1, at: hi, s: -1 }] });
  }
  return { faces: slopes(parts), half };
}

/** What two shapes share. */
export const shared = (a: Point[], z: Point[]) => shapes([a], [z], FillRule.NonZero, ClipType.Intersection).flatMap(([r]) => apart(r)).map(tidy).filter((r) => r.length > 2 && area(r) > 1e-6);
