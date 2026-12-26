// A hipped roof: every outside wall has its own slope, all equally steep, over any plan whose corners are square. Where two wings
// meet, the slopes meet in a valley. Its own file, because it cuts shapes with the same library as lib/rooms.ts.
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
  type Side = { k: 0 | 1; at: number; s: 1 | -1 }; // the edge line where p[k] = at; s: which way is in
  const sides = ([x0, y0, x1, y1]: Box): Side[] => [{ k: 0, at: x0, s: 1 }, { k: 1, at: y0, s: 1 }, { k: 0, at: x1, s: -1 }, { k: 1, at: y1, s: -1 }];
  const same = (p: Side, q: Side) => p.k === q.k && p.s === q.s && Math.abs(p.at - q.at) < 1e-6, from = (d: Side) => (p: Point) => d.s * (p[d.k] - d.at);
  const lines = all.flatMap(sides).filter((d, i, list) => list.findIndex((q) => same(d, q)) === i);
  const faces = lines.flatMap((d) => {
    const f = from(d), mine = all.filter((b) => sides(b).some((q) => same(q, d))), rest = all.filter((b) => !mine.includes(b));
    const keep = mine.map((b) => sides(b).reduce((ring, q) => (same(q, d) ? ring : trim(ring, (r) => from(q)(r) - f(r))), corners(b)));
    const higher = rest.map((b) => sides(b).reduce((ring, q) => trim(ring, (r) => from(q)(r) - f(r)), corners(b))).filter((r) => r.length > 2 && Math.abs(area(r)) > 1e-6);
    return shapes(keep, higher, FillRule.NonZero).flatMap(([outline]) => apart(outline)).map(tidy).filter((r) => r.length > 2 && area(r) > 1e-4).map((outline): Face => ({ outline, inward: f }));
  });
  return { faces, half };
}

/** What two shapes share. */
export const shared = (a: Point[], z: Point[]) => shapes([a], [z], FillRule.NonZero, ClipType.Intersection).flatMap(([r]) => apart(r)).map(tidy).filter((r) => r.length > 2 && area(r) > 1e-6);
