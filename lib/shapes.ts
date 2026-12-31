// How furniture and fittings look: cushions, legs, a chair on its foot, a bowl in a basin. Only for the eye. What they take up, where one can walk,
// what is counted and what goes into the .ifc file are the plain boxes of lib/building.ts, and nothing here but a tap is ever outside of those.
import type { Fixture, Mat } from './building.ts';

type P3 = [number, number, number];
type Tri = { p: [P3, P3, P3]; /** Of the inside of something hollow. */ inner?: boolean };
type Part = { mat: Mat; tris: Tri[]; /** A leg, a leaf: too small for paint of its own (lib/unfold.ts). */ small?: boolean };
/** A level outline of a body: how high it is, how wide and deep, how round its corners are, and where its middle is. */
type Ring = [z: number, w: number, d: number, r: number, x?: number, y?: number];

/** A body through its outlines, from the bottom up, or down again on the inside of a bowl. `open`: without its lid. */
function body(mat: Mat, rings: Ring[], { round = 3, open = false, small = false } = {}): Part {
  const at = rings.map(([z, w, d, r, x = 0, y = 0]) => {
    const c = Math.min(r, w / 2, d / 2);
    return ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).flatMap(([i, j], q) => Array.from({ length: round + 1 }, (_, k): P3 => { const a = (q + k / round) * (Math.PI / 2); return [x + i * (w / 2 - c) + c * Math.cos(a), y + j * (d / 2 - c) + c * Math.sin(a), z]; }));
  });
  const n = at[0].length, mid = (k: number): P3 => [rings[k][4] ?? 0, rings[k][5] ?? 0, rings[k][0]], tris: Tri[] = [], add = (a: P3, b: P3, c: P3, inner = false) => { if (area(a, b, c) > 1e-9) tris.push({ p: [a, b, c], inner }); };
  for (let k = 0; k + 1 < at.length; k++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, inner = rings[k + 1][0] < rings[k][0] - 1e-6; add(at[k][i], at[k][j], at[k + 1][j], inner); add(at[k][i], at[k + 1][j], at[k + 1][i], inner); }
  const last = at.length - 1;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; add(mid(0), at[0][j], at[0][i]); if (!open) add(mid(last), at[last][i], at[last][j], rings.length > 2 && rings[last][0] < rings[last - 1][0] - 1e-6); }
  return { mat, tris, small };
}
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], long = (a: P3) => Math.hypot(...a), area = (a: P3, b: P3, c: P3) => long(cross(sub(b, a), sub(c, a)));

/** A box with its edges taken off by `r`, and its upright corners rounded by `corner`. Edges of 2 mm are left sharp: nobody sees those, and each would have to be drawn. */
function block(mat: Mat, [x0, x1, y0, y1, z0, z1]: number[], r = 0.004, corner = r, steps = r > 0.045 ? 3 : r > 0.012 ? 2 : 1): Part {
  if (Math.max(r, corner) <= 0.002) return body(mat, [z0, z1].map((z): Ring => [z, x1 - x0, y1 - y0, 0, (x0 + x1) / 2, (y0 + y1) / 2]), { round: 1 });
  const [w, d, x, y] = [x1 - x0, y1 - y0, (x0 + x1) / 2, (y0 + y1) / 2], c = Math.min(r, (z1 - z0) / 2, w / 2, d / 2), k = Array.from({ length: steps + 1 }, (_, i) => (i / steps) * (Math.PI / 2));
  const at = (z: number, a: number): Ring => { const e = c * (1 - Math.sin(a)); return [z, w - e * 2, d - e * 2, Math.max(0.001, corner - e), x, y]; };
  return body(mat, [...k.map((a) => at(z0 + c * (1 - Math.cos(a)), a)), ...k.toReversed().map((a) => at(z1 - c * (1 - Math.cos(a)), a))], { round: corner > 0.012 ? Math.max(3, steps + 1) : 1 });
}
/** A round rod through these points. */
function rod(mat: Mat, path: P3[], r: number | number[], sides = 6): Part {
  const wide = (i: number) => (typeof r === 'number' ? r : r[i]), tris: Tri[] = [], rings = path.map((p, i) => {
    const t = sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(0, i - 1)]), l = long(t), d = t.map((v) => v / l) as P3, u0 = cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]), ul = long(u0), u = u0.map((v) => v / ul) as P3, v = cross(d, u);
    return Array.from({ length: sides }, (_, k): P3 => { const a = (k / sides) * 2 * Math.PI, [c, s] = [Math.cos(a) * wide(i), Math.sin(a) * wide(i)]; return [p[0] + u[0] * c + v[0] * s, p[1] + u[1] * c + v[1] * s, p[2] + u[2] * c + v[2] * s]; });
  });
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; tris.push({ p: [rings[k][i], rings[k][j], rings[k + 1][j]] }, { p: [rings[k][i], rings[k + 1][j], rings[k + 1][i]] }); }
  for (let i = 0; i < sides; i++) { const j = (i + 1) % sides, z = rings.length - 1; tris.push({ p: [path[0], rings[0][j], rings[0][i]] }, { p: [path[z], rings[z][i], rings[z][j]] }); }
  return { mat, tris, small: true };
}
/** The same, turned by `a` about the line across at `y` and `z`: a back that leans. */
const lean = (p: Part, a: number, y: number, z: number): Part => ({ ...p, tris: p.tris.map((t) => ({ ...t, p: t.p.map(([X, Y, Z]): P3 => [X, y + (Y - y) * Math.cos(a) + (Z - z) * Math.sin(a), z - (Y - y) * Math.sin(a) + (Z - z) * Math.cos(a)]) as Tri['p'] })) });
const small = (p: Part): Part => ({ ...p, small: true });
/** A leaf from its stalk outwards: a blade that bends down, seen from both sides. */
function leaf(from: P3, way: number, up: number, size: number): Part {
  const n = 3, tris: Tri[] = [], [c, s] = [Math.cos(way), Math.sin(way)], mid = Array.from({ length: n + 1 }, (_, i): P3 => { const t = i / n, a = up - t * 1.1, on = size * t * (Math.cos(a) * 0.4 + Math.cos(up) * 0.6); return [from[0] + c * on, from[1] + s * on, from[2] + size * (Math.sin(up) * t - 0.5 * t * t)]; });
  const wide = (i: number) => size * 0.24 * Math.sin(Math.PI * Math.min(1, (i / n) ** 0.8 * 0.94 + 0.03)), edge = (i: number, k: 1 | -1): P3 => [mid[i][0] - s * wide(i) * k, mid[i][1] + c * wide(i) * k, mid[i][2] + wide(i) * 0.3];
  for (let i = 0; i < n; i++) for (const k of [1, -1] as const) { const [a, b, e, f] = [mid[i], mid[i + 1], edge(i, k), edge(i + 1, k)]; for (const [p, q, r] of [[a, b, f], [a, f, e]] as Tri['p'][]) tris.push({ p: [p, q, r] }, { p: [p, r, q] }); }
  return { mat: 'plant', tris, small: true };
}
/** Always the same numbers, from 0 to 1. */
const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** Doors in the front of a cupboard, with a gap between them and a bar to open each by. */
function doors(w: number, front: number, z0: number, z1: number, high: boolean): Part[] {
  const n = Math.max(1, Math.round(w / 0.5)), each = w / n;
  return Array.from({ length: n }, (_, i): Part[] => {
    const [a, b] = [-w / 2 + i * each + 0.002, -w / 2 + (i + 1) * each - 0.002], x = n === 1 || i % 2 ? a + 0.04 : b - 0.04, z = high ? [(z0 + z1) / 2 - 0.12, (z0 + z1) / 2 + 0.12] : [z1 - 0.22, z1 - 0.06];
    return [block('wood', [a, b, front + 0.022, front + 0.04, z0, z1], 0.002), rod('steel', [[x, front + 0.008, z[0]], [x, front + 0.008, z[1]]], 0.006), ...z.map((v, k) => rod('steel', [[x, front + 0.008, v + (k ? -0.02 : 0.02)], [x, front + 0.024, v + (k ? -0.02 : 0.02)]], 0.004, 6))];
  }).flat();
}
const tap = (y: number, z: number, reach: number): Part[] => [rod('steel', [[0, y, z], [0, y, z + 0.16], [0, y - reach * 0.25, z + 0.21], [0, y - reach * 0.75, z + 0.21], [0, y - reach, z + 0.16]], 0.011), rod('steel', [[0.012, y, z + 0.07], [0.07, y, z + 0.095]], [0.007, 0.005], 6)];

const MADE: Record<string, (w: number, d: number) => Part[]> = {
  desk: (w, d) => [block('wood', [-w / 2, w / 2, -d / 2, d / 2, 0.722, 0.75], 0.003), ...[-1, 1].map((i) => block('wood', [i * (w / 2 - 0.03) - 0.014, i * (w / 2 - 0.03) + 0.014, -d / 2 + 0.02, d / 2 - 0.02, 0.008, 0.722], 0.002)),
    block('wood', [-w / 2 + 0.044, w / 2 - 0.044, d / 2 - 0.12, d / 2 - 0.102, 0.3, 0.722], 0.002), ...[-1, 1].flatMap((i) => [-1, 1].map((j) => rod('steel', [[i * (w / 2 - 0.03), j * (d / 2 - 0.08), 0], [i * (w / 2 - 0.03), j * (d / 2 - 0.08), 0.01]], 0.014)))],
  table: (w, d) => [block('wood', [-w / 2, w / 2, -d / 2, d / 2, 0.72, 0.75], 0.004, 0.03), ...[-1, 1].flatMap((i) => [-1, 1].map((j) => small(body('steel', [[0, 0.03, 0.03, 0.004, i * (w / 2 - 0.08), j * (d / 2 - 0.08)], [0.72, 0.05, 0.05, 0.004, i * (w / 2 - 0.1), j * (d / 2 - 0.1)]], { round: 1 })))),
    ...[-1, 1].map((j) => small(block('steel', [-w / 2 + 0.12, w / 2 - 0.12, j * (d / 2 - 0.1) - 0.012, j * (d / 2 - 0.1) + 0.012, 0.67, 0.72], 0.002))), ...[-1, 1].map((i) => small(block('steel', [i * (w / 2 - 0.1) - 0.012, i * (w / 2 - 0.1) + 0.012, -d / 2 + 0.12, d / 2 - 0.12, 0.67, 0.72], 0.002)))],
  chair: (w, d) => [block('fabric', [-w / 2 + 0.01, w / 2 - 0.01, -d / 2, d / 2 - 0.06, 0.42, 0.48], 0.026, 0.07), lean(block('fabric', [-w / 2 + 0.03, w / 2 - 0.03, d / 2 - 0.1, d / 2 - 0.06, 0.56, 0.895], 0.018, 0.018), -0.1, d / 2 - 0.08, 0.56),
    ...[-1, 1].flatMap((i) => [rod('steel', [[i * (w / 2 - 0.03), -d / 2 + 0.03, 0.004], [i * (w / 2 - 0.05), -d / 2 + 0.06, 0.43]], 0.011), rod('steel', [[i * (w / 2 - 0.03), d / 2 - 0.014, 0.004], [i * (w / 2 - 0.05), d / 2 - 0.09, 0.4], [i * (w / 2 - 0.05), d / 2 - 0.085, 0.5], [i * (w / 2 - 0.05), d / 2 - 0.05, 0.8]], 0.011), rod('steel', [[i * (w / 2 - 0.05), -d / 2 + 0.06, 0.412], [i * (w / 2 - 0.05), d / 2 - 0.09, 0.412]], 0.011)])],
  sofa: (w, d) => {
    const arm = Math.min(0.17, w * 0.18), back = 0.2, n = Math.max(1, Math.round((w - arm * 2) / 0.75)), each = (w - arm * 2) / n, at = (i: number) => [-w / 2 + arm + i * each + 0.003, -w / 2 + arm + (i + 1) * each - 0.003];
    return [block('fabric', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.03, d / 2 - 0.02, 0.09, 0.27], 0.01, 0.02), ...[-1, 1].map((i) => block('fabric', i < 0 ? [-w / 2, -w / 2 + arm, -d / 2 + 0.01, d / 2, 0.08, 0.6] : [w / 2 - arm, w / 2, -d / 2 + 0.01, d / 2, 0.08, 0.6], 0.035, 0.035)),
      block('fabric', [-w / 2 + arm * 0.7, w / 2 - arm * 0.7, d / 2 - 0.12, d / 2, 0.08, 0.76], 0.035, 0.035),
      ...Array.from({ length: n }, (_, i) => [block('fabric', [...at(i), -d / 2, d / 2 - back - 0.02, 0.27, 0.43], 0.04, 0.045), lean(block('fabric', [...at(i), d / 2 - back - 0.08, d / 2 - back + 0.08, 0.4, 0.785], 0.055, 0.055), -0.12, d / 2 - back, 0.4)]).flat(),
      ...[-1, 1].flatMap((i) => [-1, 1].map((j) => rod('steel', [[i * (w / 2 - 0.07), j * (d / 2 - 0.08), 0], [i * (w / 2 - 0.07), j * (d / 2 - 0.08), 0.1]], [0.012, 0.016])))];
  },
  cabinet: (w, d) => [small(block('steel', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.07, d / 2, 0, 0.06], 0.002)), block('wood', [-w / 2, w / 2, -d / 2 + 0.042, d / 2, 0.06, 0.975], 0.002), block('wood', [-w / 2, w / 2, -d / 2 + 0.018, d / 2, 0.975, 1], 0.003), ...doors(w, -d / 2, 0.064, 0.971, true)],
  counter: (w, d) => [small(block('steel', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.08, d / 2, 0, 0.08], 0.002)), block('wood', [-w / 2, w / 2, -d / 2 + 0.052, d / 2, 0.08, 0.862], 0.002), block('stone', [-w / 2, w / 2, -d / 2, d / 2, 0.862, 0.9], 0.003), ...doors(w, -d / 2 + 0.01, 0.084, 0.852, false)],
  sink: (w, d) => {
    const [W, D, y] = [Math.min(w - 0.16, 0.5), d - 0.2, -0.02], rim = (z: number, by: number, r: number): Ring => [z, W - by * 2, D - by * 2, r, 0, y];
    return [small(block('steel', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.08, d / 2, 0, 0.08], 0.002)), body('wood', [[0.08, w, d - 0.052, 0.001, 0, 0.026], [0.862, w, d - 0.052, 0.001, 0, 0.026]], { round: 1, open: true }), ...doors(w, -d / 2 + 0.01, 0.084, 0.852, false),
      body('steel', [[0.862, w, d, 0.004], [0.897, w, d, 0.004], [0.9, w - 0.006, d - 0.006, 0.004]], { round: 4, open: true }), ...top('steel', w - 0.006, d - 0.006, rim(0.9, 0, 0.05)),
      body('steel', [rim(0.9, 0, 0.05), rim(0.896, 0.006, 0.046), rim(0.75, 0.012, 0.04), rim(0.735, 0.04, 0.03)], { round: 4 }), ...tap(d / 2 - 0.05, 0.9, Math.min(0.2, d * 0.35))];
  },
  shelves: (w, d) => [...[-1, 1].map((i) => block('wood', i < 0 ? [-w / 2, -w / 2 + 0.02, -d / 2, d / 2, 0, 1.8] : [w / 2 - 0.02, w / 2, -d / 2, d / 2, 0, 1.8], 0.002)), block('wood', [-w / 2 + 0.02, w / 2 - 0.02, d / 2 - 0.01, d / 2, 0, 1.8], 0.001), ...[0.06, 0.4, 0.75, 1.1, 1.45, 1.78].map((z) => block('wood', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.003, d / 2 - 0.01, z, z + 0.02], 0.002))],
  wardrobe: (w, d) => [small(block('steel', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.07, d / 2, 0, 0.06], 0.002)), block('wood', [-w / 2, w / 2, -d / 2 + 0.042, d / 2, 0.06, 2], 0.003), ...doors(w, -d / 2, 0.064, 1.996, true)],
  bed: (w, d) => {
    const n = w > 1.2 ? 2 : 1, each = (w - 0.1) / n;
    return [block('wood', [-w / 2, w / 2, d / 2 - 0.05, d / 2, 0.02, 0.95], 0.012, 0.012), block('wood', [-w / 2, w / 2, -d / 2, d / 2 - 0.05, 0.14, 0.3], 0.01, 0.02), ...[-1, 1].flatMap((i) => [-1, 1].map((j) => rod('wood', [[i * (w / 2 - 0.08), j * (d / 2 - 0.12), 0], [i * (w / 2 - 0.08), j * (d / 2 - 0.12), 0.15]], [0.018, 0.024]))),
      block('porcelain', [-w / 2 + 0.03, w / 2 - 0.03, -d / 2 + 0.03, d / 2 - 0.06, 0.3, 0.49], 0.05, 0.07), block('fabric', [-w / 2 + 0.005, w / 2 - 0.005, -d / 2 + 0.01, d / 2 - 0.62, 0.33, 0.55], 0.05, 0.08),
      ...Array.from({ length: n }, (_, i) => lean(block('porcelain', [-w / 2 + 0.05 + i * each + 0.03, -w / 2 + 0.05 + (i + 1) * each - 0.03, d / 2 - 0.5, d / 2 - 0.1, 0.48, 0.6], 0.055, 0.08), -0.14, d / 2 - 0.5, 0.48))];
  },
  fridge: (w, d) => [small(block('steel', [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.1, d / 2, 0, 0.04], 0.002)), block('steel', [-w / 2, w / 2, -d / 2 + 0.07, d / 2, 0.04, 1.6], 0.006, 0.01), ...[[0.045, 0.56], [0.566, 1.596]].map(([a, b]) => block('steel', [-w / 2, w / 2, -d / 2 + 0.02, -d / 2 + 0.066, a, b], 0.008, 0.012)),
    ...[[0.36, 0.52], [0.61, 1.0]].flatMap(([a, b]) => [rod('steel', [[-w / 2 + 0.05, -d / 2 + 0.006, a], [-w / 2 + 0.05, -d / 2 + 0.006, b]], 0.006), ...[a + 0.02, b - 0.02].map((z) => rod('steel', [[-w / 2 + 0.05, -d / 2 + 0.006, z], [-w / 2 + 0.05, -d / 2 + 0.024, z]], 0.004, 6))])],
  wc: (w, d) => {
    const pan = d * 0.68, y = -d / 2 + pan / 2, W = w * 0.8;
    return [body('porcelain', [[0, W * 0.6, pan * 0.72, W * 0.28, 0, y + pan * 0.13], [0.05, W * 0.55, pan * 0.68, W * 0.26, 0, y + pan * 0.14], [0.2, W * 0.66, pan * 0.78, W * 0.32, 0, y + pan * 0.1], [0.31, W * 0.94, pan * 0.96, W * 0.46, 0, y + pan * 0.02], [0.375, W, pan, W * 0.5, 0, y], [0.385, W - 0.01, pan - 0.01, W * 0.49, 0, y]], { round: 6 }),
      body('porcelain', [[0.388, W - 0.006, pan - 0.006, W * 0.49, 0, y], [0.41, W, pan, W * 0.5, 0, y], [0.425, W - 0.012, pan - 0.012, W * 0.49, 0, y]], { round: 6 }),
      block('porcelain', [-w / 2 + 0.01, w / 2 - 0.01, d / 2 - 0.19, d / 2, 0.38, 0.765], 0.012, 0.035), block('porcelain', [-w / 2, w / 2, d / 2 - 0.2, d / 2, 0.768, 0.795], 0.01, 0.04), rod('steel', [[0, d / 2 - 0.1, 0.79], [0, d / 2 - 0.1, 0.8]], 0.022, 12)];
  },
  basin: (w, d) => {
    const ring = (z: number, by: number): Ring => [z, w - by * 2, d - by * 2, Math.max(0.03, 0.09 - by * 0.4)], hole = (z: number, by: number): Ring => [z, w - 0.07 - by * 2, d - 0.14 - by * 2, Math.max(0.03, 0.08 - by * 0.5), 0, -0.035];
    return [body('porcelain', [[0, 0.17, d / 2 - 0.02, 0.06, 0, d / 4], [0.03, 0.15, d / 2 - 0.04, 0.06, 0, d / 4], [0.6, 0.13, d / 2 - 0.06, 0.06, 0, d / 4], [0.71, 0.18, d / 2 - 0.02, 0.06, 0, d / 4]], { round: 4 }),
      body('porcelain', [ring(0.7, 0.1), ring(0.74, 0.03), ring(0.79, 0.004), ring(0.84, 0), ring(0.85, 0.006)], { round: 5, open: true }), ...top('porcelain', w - 0.012, d - 0.012, hole(0.85, 0), 0.088), body('porcelain', [hole(0.85, 0), hole(0.842, 0.008), hole(0.78, 0.03), hole(0.745, 0.09)], { round: 5 }), rod('steel', [[0, -0.035, 0.744], [0, -0.035, 0.748]], 0.02, 12), ...tap(d / 2 - 0.05, 0.85, d * 0.3)];
  },
  planter: (w, d) => {
    const at = dice(11), R = Math.min(w, d) / 2, out: Part[] = [body('stone', [[0, R * 1.3, R * 1.3, R], [0.02, R * 1.36, R * 1.36, R], [0.43, R * 1.9, R * 1.9, R], [0.45, R * 1.88, R * 1.88, R], [0.448, R * 1.7, R * 1.7, R], [0.4, R * 1.66, R * 1.66, R]], { round: 6 })];
    out.push(body('wood', [[0.4, R * 1.62, R * 1.62, R], [0.415, R * 1.5, R * 1.5, R]], { round: 6 })); // earth
    for (let k = 0; k < 7; k++) { // stems from the pot up, each with its leaves
      const way = (k / 7) * 2 * Math.PI + at() * 0.8, tall = 1.16 - (k % 4) * 0.13, [c, s] = [Math.cos(way), Math.sin(way)], wide = 0.42 + 0.2 * at(), stem = Array.from({ length: 6 }, (_, i): P3 => { const t = i / 5, on = R * (0.14 + wide * t ** 1.6); return [c * on, s * on, 0.4 + (tall - 0.4) * t]; });
      out.push(rod('wood', stem, stem.map((_, i) => 0.008 - i * 0.001), 5));
      for (let i = 0; i < 10; i++) {
        const t = 0.22 + 0.78 * (i / 9), j = Math.min(4, Math.floor(t * 5)), q = t * 5 - j, from = stem[j].map((v, m) => v + (stem[j + 1][m] - v) * q) as P3, turn = way + i * 2.4 + at() * 0.6;
        const [x, y] = [from[0] * Math.cos(turn) + from[1] * Math.sin(turn), from[1] * Math.cos(turn) - from[0] * Math.sin(turn)], left = Math.sqrt(Math.max(0, R * R - y * y)) - x; // how far it is to the edge of what the plant takes up, that way
        out.push(leaf(from, turn, 0.15 + 0.8 * t + at() * 0.3, Math.min(0.17 + 0.09 * at(), Math.max(0.1, left))));
      }
    }
    return out;
  },
};
MADE.armchair = MADE.sofa;
/** A flat top with a hole in it, for a bowl. `corner`: how round the top itself is. */
function top(mat: Mat, w: number, d: number, [z, W, D, r, x = 0, y = 0]: Ring, corner = 0.004): Part[] {
  const ring = (w: number, d: number, r: number, x: number, y: number) => ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).flatMap(([i, j], q) => Array.from({ length: 6 }, (_, k): P3 => { const a = (q + k / 5) * (Math.PI / 2); return [x + i * (w / 2 - r) + r * Math.cos(a), y + j * (d / 2 - r) + r * Math.sin(a), z]; }));
  const [out, hole] = [ring(w, d, corner, 0, 0), ring(W, D, r, x, y)], tris: Tri[] = [];
  out.forEach((_, i) => { const j = (i + 1) % out.length; for (const p of [[out[i], out[j], hole[j]], [out[i], hole[j], hole[i]]] as Tri['p'][]) if (area(...p) > 1e-9) tris.push({ p }); });
  return [{ mat, tris }];
}
/** The leaf of a door with a handle on both sides, `r` wide, `h` high and `d` thick, round its middle, hung at its left. */
export const doorOf = (r: number, h: number, d: number): Shape[] => {
  const z = Math.min(1.05, h * 0.6) - h / 2, x = r / 2 - 0.07, on = (s: number): Part[] => [rod('steel', [[x, (s * d) / 2, z], [x, s * (d / 2 + 0.008), z]], 0.025, 10), rod('steel', [[x, (s * d) / 2, z], [x, s * (d / 2 + 0.045), z], [x - 0.012, s * (d / 2 + 0.05), z], [x - 0.13, s * (d / 2 + 0.05), z]], 0.009)];
  return kept.get(`door ${r} ${h} ${d}`) ?? keep(`door ${r} ${h} ${d}`, finish([block('wood', [-r / 2, r / 2, -d / 2, d / 2, -h / 2, h / 2], 0.002), ...(r > 0.4 ? [...on(1), ...on(-1)] : [])]));
};

/** Everything of one material: its triangles by their corners (`index`), so that a corner that several share is worked out once; and of each corner where it is, which way the surface looks there, and of which side of which part it is: that side's own direction and a number, 0 for none, or -1 for what is too small to matter. Three.js space: up is y, the front is +z. */
export type Shape = { mat: Mat; index: number[]; position: number[]; normal: number[]; side: number[] };
const kept = new Map<string, Shape[]>(), SHARP = Math.cos((38 * Math.PI) / 180);

/** The shape of a thing in its own frame, standing where it stands: on the floor, or as high up as it was put. Null for what is only a box. */
export function shapeOf(f: Fixture): Shape[] | null {
  const make = Object.hasOwn(MADE, f.kind) && MADE[f.kind];
  if (!make) return null;
  const key = JSON.stringify([f.kind, f.size, f.up ?? 0]), had = kept.get(key);
  if (had) return had;
  return keep(key, finish(make(f.size[0], f.size[1]), f.up));
}
const keep = (key: string, all: Shape[]) => { if (kept.size > 200) kept.clear(); kept.set(key, all); return all; };
/** The parts as the graphics card takes them, `up` metres up: smooth where a part is round, sharp where it has an edge. */
function finish(parts: Part[], up = 0): Shape[] {
  const by = new Map<Mat, Shape>(), had = new Map<string, number>();
  let id = 0;
  for (const { mat, tris, small } of parts) {
    const to = by.get(mat) ?? { mat, index: [], position: [], normal: [], side: [] }, flat = tris.map(({ p: [a, b, c] }) => cross(sub(b, a), sub(c, a))), corners = new Map<string, number[]>(), name = (p: P3) => p.map((v) => Math.round(v * 20000)).join();
    by.set(mat, to);
    tris.forEach(({ p }, i) => p.forEach((q) => { const k = name(q), l = corners.get(k); if (l) l.push(i); else corners.set(k, [i]); }));
    tris.forEach(({ p, inner }, i) => {
      const n = flat[i], l = long(n), k = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs))), way: P3 = [0, 0, 0]; way[k] = Math.sign(n[k]);
      for (const q of p) {
        const s: P3 = [0, 0, 0];
        for (const j of corners.get(name(q))!) { const m = flat[j]; if ((m[0] * n[0] + m[1] * n[1] + m[2] * n[2]) / (long(m) * l) > SHARP) for (let c = 0; c < 3; c++) s[c] += m[c]; }
        const L = long(s) || 1;
        const at = [q[0], q[2] + up, -q[1]], looks = [s[0] / L, s[2] / L, -s[1] / L], of = small ? -1 : id + 1 + (inner ? 6 : 0) + k * 2 + (way[k] > 0 ? 1 : 0), key = [mat, of, ...way, ...at.map((v) => Math.round(v * 20000)), ...looks.map((v) => Math.round(v * 500))].join();
        const one = had.get(key); if (one !== undefined) { to.index.push(one); continue; }
        had.set(key, to.position.length / 3); to.index.push(to.position.length / 3);
        to.position.push(...at); to.normal.push(...looks); to.side.push(way[0], way[2], -way[1], of);
      }
    });
    id += 12;
  }
  return [...by.values()];
}
