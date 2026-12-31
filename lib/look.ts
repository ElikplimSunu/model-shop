// The imagined look: an image model paints over a picture of a room that this program took of its own model. It may paint; it may not build.
// Here is what holds it to that: where the lines of the building are in a picture, and whether they are still there in the painted one.
// Plain arithmetic on pixels, so lib/look.test.ts can try it without a browser or a model.

/** What a point of our own picture shows: which way the surface faces (x, y), how far off (metres, 0 for the sky), and whether it is of the building (1), of a window in it (2, or 2.5 for its glass) or stands in it (0). Four numbers for each point, row by row from the top. */
export type Shape = Float32Array;

export const OUT = 3, RIM = 4; // what a point is marked with when it lies past the room: another room behind a doorway, say, or the storey below in a stairwell; and on the rim of it, in the thickness of its walls
/** Marks what lies past the room. The painter may do there as it likes, since nothing of it is kept; where the room ends, as at the sides of a doorway, is still a line. `ray` says where a point of the picture lies at one metre along the look, from the eye: on the plan, and how far up. `down`: how far below the eye the floor is. */
export function past(shape: Shape, px: number, eye: [number, number], ray: (x: number, y: number) => [number, number, number], outline: [number, number][], round: number, down = Infinity): Shape {
  const n = outline.length;
  const mark = (x: number, y: number) => {
    let odd = false, off = Infinity;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ax, ay] = outline[i], [bx, by] = outline[j], [dx, dy] = [bx - ax, by - ay], t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      off = Math.min(off, Math.hypot(ax + dx * t - x, ay + dy * t - y));
      if (ay > y !== by > y && x < (dx * (y - ay)) / dy + ax) odd = !odd;
    }
    return odd || off < 0.06 ? 0 : off < round ? RIM : OUT;
  };
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const i = (y * px + x) * 4, far = shape[i + 2], [dx, dy, dz] = ray(x, y);
    if (-dz * far - down > 0.05) { shape[i + 3] = OUT; continue; } // in the stairwell, with the stairs in it: its edge at the floor is the line
    if (shape[i + 3] < 0.5) continue;
    const as = mark(eye[0] + dx * far, eye[1] + dy * far);
    if (as === OUT || (as && shape[i + 3] === 1)) shape[i + 3] = as;
  }
  return shape;
}

/** Whether two neighbours in a picture lie on different faces: turned another way, or one of them off the plane of the other. How far off they are alone says little, for along a wall that one stands close to, it leaps from point to point. */
export function apart(shape: Shape, i: number, j: number, px: number, half: number): boolean {
  const ax = shape[i * 4], ay = shape[i * 4 + 1], a = shape[i * 4 + 2], bx = shape[j * 4], by = shape[j * 4 + 1], b = shape[j * 4 + 2];
  if (!a || !b) return a !== b; // the sky
  if (Math.hypot(ax - bx, ay - by) > 0.35) return true;
  const az = Math.sqrt(Math.max(0, 1 - ax * ax - ay * ay)), off = (k: number, far: number) => far * (ax * (((k % px) + 0.5) / px * 2 - 1) * half + ay * (1 - (Math.floor(k / px) + 0.5) / px * 2) * half - az);
  return Math.abs(off(i, a) - off(j, b)) > 0.02 + 0.006 * Math.min(a, b);
}
/** The flat faces in a picture, as lists of their points: what looks the same way, lies in one plane (`fine` steps to a metre) and is of one kind. `kind` gives a number from 0 to 7, or -1 for what is left out. */
function facesOf(shape: Shape, px: number, half: number, fine: number, kind: (own: number, far: number) => number): Map<number, number[]> {
  const faces = new Map<number, number[]>();
  for (let y = 0, i = 0; y < px; y++) for (let x = 0; x < px; x++, i++) {
    const nx = shape[i * 4], ny = shape[i * 4 + 1], far = shape[i * 4 + 2], is = kind(shape[i * 4 + 3], far);
    if (is < 0) continue;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), off = far * (nx * ((x + 0.5) / px * 2 - 1) * half + ny * (1 - (y + 0.5) / px * 2) * half - nz);
    const k = (((Math.round(off * fine) + 1e6) * 25 + Math.round(nx * 12) + 12) * 25 + Math.round(ny * 12) + 12) * 8 + is, l = faces.get(k);
    if (l) l.push(i); else faces.set(k, [i]);
  }
  return faces;
}

/** A piece of a line of the building in a picture: where its middle is, which way one crosses it, and the points it runs through. `own`: how far from there our own picture has the line that is found, since a skirting or a door's frame close by may be plainer to see than the corner itself; null where white meets white and nothing is to be seen. */
export type Line = { at: [number, number]; across: [number, number]; points: [number, number][]; own?: number | null };

const CELL = 24; // points: lines are looked at in pieces of about this length, so that a wall that bends away half way is noticed

/** The lines where one surface of the building ends and another begins: corners, edges of openings, where walls meet floor and ceiling. Edges of furniture are left out: a painter may round off a chair. `ours`: how bright our own picture is. */
export function linesOf(shape: Shape, px: number, half: number, ours?: Float32Array): Line[] {
  const own = (i: number) => shape[i * 4 + 3] > 0.5, of = (i: number) => (shape[i * 4 + 3] === RIM ? 1 : Math.floor(shape[i * 4 + 3]));
  /** Whether a line of the building goes between two neighbours. */
  const between = (i: number, j: number) => {
    if (!own(i) || !own(j) || (shape[i * 4 + 3] >= OUT && shape[j * 4 + 3] >= OUT)) return false; // the sky, something that stands before the wall, or what is past the opening in it: a painter may draw its frame a little thinner
    if (of(i) !== of(j)) return true; // where a window begins
    return apart(shape, i, j, px, half);
  };
  const cells = new Map<string, [number, number][]>();
  const put = (x: number, y: number, way: 'v' | 'h') => { const k = `${way}${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, l = cells.get(k); if (l) l.push([x, y]); else cells.set(k, [[x, y]]); };
  for (let y = 1; y < px - 1; y++) for (let x = 1; x < px - 1; x++) {
    const i = y * px + x;
    if (between(i, i + 1)) put(x + 0.5, y, 'v');
    if (between(i, i + px)) put(x, y + 0.5, 'h');
  }
  const out: Line[] = [];
  for (const points of cells.values()) {
    if (points.length < CELL * 0.6) continue;
    // the straight line through them: its direction is the one in which they are spread the most
    const n = points.length, mx = points.reduce((s, p) => s + p[0], 0) / n, my = points.reduce((s, p) => s + p[1], 0) / n;
    let [xx, xy, yy] = [0, 0, 0];
    for (const [x, y] of points) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; }
    const turn = Math.atan2(2 * xy, xx - yy) / 2, across: [number, number] = [-Math.sin(turn), Math.cos(turn)];
    const near = points.filter(([x, y]) => Math.abs((x - mx) * across[0] + (y - my) * across[1]) < 1.6);
    if (near.length < n * 0.8) continue; // two lines in one square, or a corner
    out.push({ at: [mx, my], across, points: near });
  }
  if (ours) for (const l of out) l.own = shiftOf(l, ours, px);
  return out;
}

/** How bright each point of a picture is, 0 to 255, from its red, green, blue and alpha. */
export function lightOf(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = 0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2];
  return out;
}
/** How much redder than blue each point is: wood on a grey wall is no darker than the wall, and still plain to see. */
export const tintOf = (rgba: Uint8ClampedArray | Uint8Array): Float32Array => Float32Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4] - rgba[i * 4 + 2]);

export const REACH = 0.035, NEAR = 0.012; // of the picture's width: how far off a line is looked for, and how far it may be without having moved
const LEAN = 0.016; // of the width: at this distance a line has to be twice as strong to be taken for the one that is looked for
const FAINT = 1.6; // levels of brightness from one point to the next: less than this is no line at all

/** How far a line is from where it belongs in a painted picture, in points across it, or null where the painter left nothing to see. */
export function shiftOf(line: Line, light: Float32Array, px: number): number | null {
  const R = Math.round(REACH * px), sum = new Float32Array(2 * R + 1), [cx, cy] = line.across;
  const at = (x: number, y: number) => { // between the points of the picture
    const X = Math.max(0, Math.min(px - 1.001, x)), Y = Math.max(0, Math.min(px - 1.001, y)), i = Math.floor(X), j = Math.floor(Y), [u, v] = [X - i, Y - j], k = j * px + i;
    return (light[k] * (1 - u) + light[k + 1] * u) * (1 - v) + (light[k + px] * (1 - u) + light[k + px + 1] * u) * v;
  };
  for (const [x, y] of line.points) for (let d = -R; d <= R; d++) sum[d + R] += at(x + cx * (d + 1), y + cy * (d + 1)) - at(x + cx * (d - 1), y + cy * (d - 1)); // with its sign: a pattern that runs any which way cancels out, a line does not
  let best = 0, off: number | null = null;
  for (let d = -R; d <= R; d++) {
    const v = (Math.abs(sum[d + R]) / line.points.length / 2) / (1 + (d / (LEAN * px)) ** 2); // a faint line in its place counts for more than a strong one beside it: the ceiling may well have a grid of its own
    if (v > best) { best = v; off = d; }
  }
  if (best < FAINT || off === null) return null;
  const own = line.own ?? 0;
  return Math.abs(off - own) < Math.abs(off) ? off - own : off; // the line itself is in its place, or the one beside it is where we have it too
}

/** How to pull a painted picture straight: for each point of the true picture, where to look in the painted one. A gentle bend of the whole, so that it can put right a painter who drew a little too large, and cannot hide a wall that was moved. */
export type Pull = (x: number, y: number) => [number, number];
/** The gentle bend that brings the most lines back to where they belong, or null when there are too few to tell. */
export function pullOf(lines: Line[], light: Float32Array, px: number): Pull | null {
  const all = lines.flatMap((l) => { const by = shiftOf(l, light, px); return by === null ? [] : [{ l, by }]; });
  if (all.length < 12) return null;
  const terms = (x: number, y: number) => { const [u, v] = [(x / px) * 2 - 1, (y / px) * 2 - 1]; return [1, u, v, u * v, u * u, v * v]; }, N = 12;
  let c = new Array<number>(N).fill(0);
  const off = ({ l, by }: (typeof all)[number]) => { const t = terms(...l.at); return by - t.reduce((s, v, i) => s + v * (c[i] * l.across[0] + c[i + 6] * l.across[1]), 0); };
  for (let round = 0; round < 12; round++) { // each round trusts the lines that agree with the rest more, and those that do not less
    const A = Array.from({ length: N }, (_, i) => Array.from({ length: N + 1 }, (_, j) => (i === j ? 0.002 * all.length * CELL * (i % 6 > 2 ? 4 : 1) : 0))), wide = Math.max(0.004, 0.02 * 0.75 ** round) * px;
    for (const one of all) {
      const t = terms(...one.l.at), row = [...t.map((v) => v * one.l.across[0]), ...t.map((v) => v * one.l.across[1])], w = (one.l.points.length / (1 + (off(one) / wide) ** 2) ** 2);
      for (let i = 0; i < N; i++) { for (let j = 0; j < N; j++) A[i][j] += w * row[i] * row[j]; A[i][N] += w * row[i] * one.by; }
    }
    for (let i = 0; i < N; i++) { // Gauss, with the largest pivot
      let k = i; for (let r = i + 1; r < N; r++) if (Math.abs(A[r][i]) > Math.abs(A[k][i])) k = r;
      [A[i], A[k]] = [A[k], A[i]];
      for (let r = 0; r < N; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let j = i; j <= N; j++) A[r][j] -= f * A[i][j]; }
    }
    c = A.map((r, i) => r[N] / r[i]);
  }
  return (x, y) => { const t = terms(x, y); return [x + t.reduce((s, v, i) => s + v * c[i], 0), y + t.reduce((s, v, i) => s + v * c[i + 6], 0)]; };
}
/** The last few points: brings each line that is nearly where it belongs right onto its place, and what is round it along with it. */
export function settle(lines: Line[], light: Float32Array, px: number): Pull {
  const G = Math.round(px / 32), n = Math.ceil(px / G) + 1, grid = new Float32Array(n * n * 2), wide = 0.07 * px;
  const all = lines.flatMap((l) => { const by = shiftOf(l, light, px); return by === null || Math.abs(by) > 0.02 * px ? [] : [{ l, by }]; });
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let [a, b, d, u, v] = [1.5, 0, 1.5, 0, 0]; // where no line is near, nothing moves
    for (const { l, by } of all) {
      const r = ((l.at[0] - i * G) ** 2 + (l.at[1] - j * G) ** 2) / wide ** 2;
      if (r > 6) continue;
      const w = l.points.length * Math.exp(-r * 2), [cx, cy] = l.across;
      a += w * cx * cx; b += w * cx * cy; d += w * cy * cy; u += w * cx * by; v += w * cy * by;
    }
    const det = a * d - b * b;
    grid[(j * n + i) * 2] = (d * u - b * v) / det; grid[(j * n + i) * 2 + 1] = (a * v - b * u) / det;
  }
  return (x, y) => {
    const X = Math.min(n - 1.001, x / G), Y = Math.min(n - 1.001, y / G), i = Math.floor(X), j = Math.floor(Y), [p, q] = [X - i, Y - j], k = (j * n + i) * 2, of = (o: number) => (grid[k + o] * (1 - p) + grid[k + 2 + o] * p) * (1 - q) + (grid[k + n * 2 + o] * (1 - p) + grid[k + n * 2 + 2 + o] * p) * q;
    return [x + of(0), y + of(1)];
  };
}
/** A picture (four numbers a point) pulled straight. Where that would need more than was painted, it is transparent. */
export function pulled(rgba: Uint8ClampedArray | Uint8Array, px: number, pull: Pull): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const [a, b] = pull(x, y), X = Math.max(0, Math.min(px - 1.001, a)), Y = Math.max(0, Math.min(px - 1.001, b)), i = Math.floor(X), j = Math.floor(Y), [u, v] = [X - i, Y - j], k = (j * px + i) * 4, o = (y * px + x) * 4;
    for (let n = 0; n < 4; n++) out[o + n] = (rgba[k + n] * (1 - u) + rgba[k + 4 + n] * u) * (1 - v) + (rgba[k + px * 4 + n] * (1 - u) + rgba[k + px * 4 + 4 + n] * u) * v;
    if (a < -1 || b < -1 || a > px || b > px) out[o + 3] = 0;
  }
  return out;
}

/** An upright line that the building does not have: its column, from where to where, and how long it would be in the room. */
export type Extra = { x: number; from: number; to: number; metres: number };
/**
 * Doors, windows and corners that the painter made up. In a picture taken level, whatever is upright in a room is upright, so they show as
 * long upright edges on what is a bare wall in the drawing. `ours` is our own picture: a line that is there too, as between two wood panels, is no invention.
 */
export function madeUp(shape: Shape, light: Float32Array, ours: Float32Array, px: number, half: number): Extra[] {
  const R = Math.round(REACH * px), ok = new Uint8Array(px * px), step = (i: number) => (i + 1) * 4 < shape.length && (shape[i * 4 + 3] !== shape[i * 4 + 7] || apart(shape, i, i + 1, px, half));
  for (let y = 0; y < px; y++) { // a bare wall, with no true upright near; close to the edge of the picture there may be one just outside
    let last = -Infinity; const row = y * px;
    for (let x = 0; x < px; x++) { if (x < px - 1 && step(row + x)) last = x; ok[row + x] = x > R / 2 && x < px - R / 2 && shape[(row + x) * 4 + 3] === 1 && Math.abs(shape[(row + x) * 4 + 1]) < 0.3 && x - last > R ? 1 : 0; }
    last = Infinity;
    for (let x = px - 1; x >= 0; x--) { if (x < px - 1 && step(row + x)) last = x; if (last - x <= R) ok[row + x] = 0; }
  }
  const out: Extra[] = [], edge = (l: Float32Array, i: number) => l[i + 1] - l[i - 1], own = (i: number, sign: number) => { let most = 0; for (let k = -4; k <= 4; k++) most = Math.max(most, edge(ours, i + k) * sign); return most; }; // a joint between tiles may have been pulled a few points along with the rest
  for (const sign of [1, -1]) for (let x = 3; x < px - 3; x++) {
    let from = -1, gap = 0, far = 0, n = 0;
    const end = (y: number) => {
      const metres = n ? ((y - gap - from) / px) * 2 * half * (far / n) : 0;
      if (metres > 0.9) { const same = out.find((e) => Math.abs(e.x - x) < 6 && e.from < y && e.to > from); if (!same) out.push({ x, from, to: y - gap, metres }); else if (metres > same.metres) Object.assign(same, { x, from, to: y - gap, metres }); }
      from = -1; gap = far = n = 0;
    };
    for (let y = 1; y < px; y++) {
      const i = y * px + x, g = ok[i] ? Math.max(edge(light, i - 1) * sign, edge(light, i) * sign, edge(light, i + 1) * sign) - 1.5 * own(i, sign) : 0;
      if (g > 7) { if (from < 0) from = y; gap = 0; far += shape[i * 4 + 2]; n++; } else if (from >= 0 && ++gap > 4) end(y);
    }
    if (from >= 0) end(px - 1);
  }
  // A faint one, such as a step in a white wall that is painted white: at no single height is it plain, but over more than a metre it is. What a point
  // is brighter than its neighbour, less the slope of the shade around it, is added up along the column; where there is no line it comes to nothing.
  const W = Math.round(0.02 * px), bare = (x: number, i: number) => x > 2 * W && x < px - 2 * W && ok[i] && ok[i - (W - R)] && ok[i + (W - R)], rise = (l: Float32Array, i: number) => (l[i + 3] + l[i + 2] - l[i - 2] - l[i - 3]) / 2 - (l[i + 10] + l[i + 9] - l[i - 9] - l[i - 10]) * (5 / 38);
  for (const sign of [1, -1]) for (let x = 2 * W; x < px - 2 * W; x++) {
    let sum = 0, from = 0, far = 0, most = CREASE * px, found: Extra | null = null;
    for (let y = 0; y < px; y++) {
      const i = y * px + x;
      if (sum <= 0) { sum = 0; from = y; far = 0; }
      sum += bare(x, i) ? Math.max(-6, Math.min(6, rise(light, i) * sign)) - 1.2 * (1 + Math.max(0, rise(ours, i) * sign)) : -6; far += shape[i * 4 + 2];
      const metres = (far / px) * 2 * half; // so many points, each as far away as it is
      if (sum > most && metres > 1.2) { most = sum; found = { x, from, to: y, metres }; }
    }
    if (found && !out.some((e) => Math.abs(e.x - x) < W && e.from < found!.to && e.to > found!.from)) out.push(found);
  }
  return out;
}

/**
 * What was put before a piece of furniture that has nothing before it in the drawing: a dark patch with a hard edge on one flat side of it, of another colour than
 * the rest of that side, as when a desk gets a chair on its far side too. Laid on the desk, the chair would be a picture of a chair. A shadow keeps the colour of what it
 * falls on. A chair at the corner of a desk stands before its end, the floor and the wall at once, so what goes on past one side is looked at as a whole too: it is
 * a thing if it is thick somewhere, as a seat is, and a good part of it is before the furniture. `mask` has 1 for all of them, `metres` is how large they are, in square metres.
 */
export function before(shape: Shape, painted: Uint8ClampedArray, own: Uint8ClampedArray, px: number, half: number): { mask: Uint8Array; metres: number } {
  const mask = new Uint8Array(px * px), faces = facesOf(shape, px, half, 12, (own, far) => (own > 1 || !far ? -1 : own < 0.5 ? 0 : 1)), light = lightOf(painted), ours = lightOf(own), warm = (of: Uint8ClampedArray, i: number) => Math.log((of[i * 4] + 12) / (of[i * 4 + 2] + 12)), mid = (l: number[], v: (i: number) => number) => { const some = l.filter((_, k) => k % Math.ceil(l.length / 9999) === 0).map(v).sort((x, y) => x - y); return some[some.length >> 1]; };
  const face = new Int32Array(px * px).fill(-1), seen = new Uint8Array(px * px), odd = new Uint8Array(px * px), size = (i: number) => (shape[i * 4 + 2] * 2 * half) / px; let metres = 0, n = 0;
  for (const l of faces.values()) {
    if (l.length < 0.001 * px * px) continue;
    const a = mid(l, (i) => light[i]), b = mid(l, (i) => ours[i]);
    if (a < 80 || b < 80) continue; // on a black chair nobody sees another
    const hue = mid(l, (i) => warm(painted, i)), dark = (i: number) => light[i] < a / 2 && ours[i] > b * 0.7 && (light[i] < a / 5 || Math.abs(warm(painted, i) - hue) > 0.15);
    for (const i of l) if (dark(i)) odd[i] = 1;
    if (l.length < 0.003 * px * px || shape[l[0] * 4 + 3] >= 0.5) continue; // on walls and floors `strange` finds them
    for (const i of l) face[i] = n;
    n++;
    for (const first of l) {
      if (seen[first] || !dark(first)) continue;
      const patch = [first]; let [edge, hard, all, m] = [0, 0, 0, 0]; seen[first] = 1;
      for (let at = 0; at < patch.length; at++) {
        const i = patch[at], x = i % px, y = (i - x) / px;
        m += size(i) ** 2 / Math.max(0.2, Math.sqrt(Math.max(0, 1 - shape[i * 4] ** 2 - shape[i * 4 + 1] ** 2)));
        if (x < 4 || y < 4 || x > px - 5 || y > px - 5) continue;
        for (const j of [1, -1, px, -px]) { if (face[i + j] !== face[i]) { all++; continue; } if (dark(i + j)) { if (!seen[i + j]) { seen[i + j] = 1; patch.push(i + j); } continue; } all++; edge++; if (light[i + j * 3] - light[i - j * 3] > a * 0.3) hard++; }
      }
      if (m > BEFORE && patch.length > 3 * all && edge > 0.3 * all && hard > 0.5 * edge) { metres += m; for (const i of patch) mask[i] = 1; }
    }
  }
  const thick = (i: number) => { const r = Math.max(1, Math.round(THICK / size(i))), x = i % px, y = (i - x) / px; if (x < r || y < r || x >= px - r || y >= px - r) return false; for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) if (u * u + v * v <= r * r && !odd[i + v * px + u]) return false; return true; };
  for (let first = 0; first < px * px; first++) {
    if (!odd[first]) continue;
    const patch = [first]; let [all, core, on] = [0, 0, 0]; odd[first] = 2;
    for (let at = 0; at < patch.length; at++) { const i = patch[at], x = i % px; for (const j of [x > 0 ? i - 1 : -1, x < px - 1 ? i + 1 : -1, i - px, i + px]) if (j >= 0 && j < px * px && odd[j] === 1) { odd[j] = 2; patch.push(j); } }
    for (const i of patch) { all += size(i) ** 2; if (shape[i * 4 + 3] < 0.5) on++; if (thick(i)) core += size(i) ** 2; }
    if (core > 2 * BEFORE && on > 0.4 * patch.length) { if (!patch.some((i) => mask[i])) metres += all; for (const i of patch) mask[i] = 1; }
    for (const i of patch) odd[i] = 0;
  }
  return { mask, metres };
}
const THICK = 0.055; // metres: half of what a seat or a back is thick at least as one sees it; a leg, and the gap under a desk or a counter, are thinner than twice that
const BEFORE = 0.015; // square metres: a handle or a shadow under the edge of a table top is less

/**
 * The handles, locks and plates that were painted on the leaves of open doors, as a mask. A door has its own handle, with a shape, and the painted one is seldom just
 * behind it: it would be a dark smudge beside the real one, or a second one at the hinges. They are small, and much darker or less red than the wood round them: a shadow or the grain keeps the colour of the wood. A little
 * more than that is taken, for the shadow under them.
 */
export function handles(shape: Shape, painted: Uint8ClampedArray, px: number, half: number): Uint8Array {
  const mask = new Uint8Array(px * px), id = new Int32Array(px * px).fill(-1), light = lightOf(painted), leaf = (i: number) => shape[i * 4 + 3] === LEAF, warm = (i: number) => Math.log((painted[i * 4] + 12) / (painted[i * 4 + 2] + 12)), next = (i: number) => [i % px > 0 ? i - 1 : -1, i % px < px - 1 ? i + 1 : -1, i - px, i + px].filter((j) => j >= 0 && j < px * px);
  let n = 0;
  for (let first = 0; first < px * px; first++) {
    if (id[first] >= 0 || !leaf(first)) continue;
    const door = [first], k = n++; id[first] = k;
    for (let at = 0; at < door.length; at++) for (const j of next(door[at])) if (id[j] < 0 && leaf(j) && !apart(shape, door[at], j, px, half)) { id[j] = k; door.push(j); }
    const mid = (v: (i: number) => number) => door.map(v).sort((x, y) => x - y)[door.length >> 1], tone = mid((i) => light[i]), hue = mid(warm), odd = (i: number) => light[i] < tone / 2 || hue - warm(i) > 0.2, seen = new Set<number>();
    for (const from of door) {
      if (seen.has(from) || !odd(from)) continue;
      const patch = [from]; let metres = 0; seen.add(from);
      for (let at = 0; at < patch.length; at++) { const i = patch[at]; metres += ((shape[i * 4 + 2] * 2 * half) / px) ** 2 / Math.max(0.2, Math.sqrt(Math.max(0, 1 - shape[i * 4] ** 2 - shape[i * 4 + 1] ** 2))); for (const j of next(i)) if (id[j] === k && !seen.has(j) && odd(j)) { seen.add(j); patch.push(j); } }
      if (metres < HANDLE[0] || metres > HANDLE[1]) continue;
      for (const i of patch) { const r = Math.round((SHADE * px) / (shape[i * 4 + 2] * 2 * half)), x = i % px, y = (i - x) / px; for (let v = Math.max(0, y - r); v <= Math.min(px - 1, y + r); v++) for (let u = Math.max(0, x - r); u <= Math.min(px - 1, x + r); u++) if (id[v * px + u] === k) mask[v * px + u] = 1; }
    }
  }
  return mask;
}
const HANDLE = [0.0002, 0.06]; // square metres: a screw is less than the first, and a long bar with its plate no more than the second
const SHADE = 0.025; // metres

/**
 * What was put before a wall, on a floor or on a ceiling where the drawing has nothing: points whose brightness is far from that of the rest of
 * the flat face they lie on. `mask` has them all, for the coat of paint to leave out (coat.ts), with THING where they are a thing with an outline, away from the furniture or before a window; `metres` is how large, in square metres, those
 * are that are not close to a piece of furniture, whose shape is the painter's to round off. `beside`: how much of that is before a wall and close to one
 * thing, as a share of its own size, for the thing where that is the most: a fifth when a chair got arms, more than half when four chairs were painted for a row of six. The shade
 * between the chairs of a row is not counted.
 */
export function strange(shape: Shape, light: Float32Array, ours: Float32Array | null, px: number, half: number, colours?: { painted: Uint8ClampedArray; ours: Uint8ClampedArray }, bad?: Uint8Array): { mask: Uint8Array; metres: number; beside: number } {
  const tint = colours && { theirs: tintOf(colours.painted), ours: tintOf(colours.ours) }, green = (i: number, of = colours?.painted) => !!of && leafy(of, i);
  const mask = new Uint8Array(px * px), plainly = new Uint8Array(px * px), faces = facesOf(shape, px, half, 8, (own) => (own === 1 ? 0 : own === GLASS ? 1 : -1)), thing = (i: number) => shape[i * 4 + 3] < 0.5 && shape[i * 4 + 2] > 0;
  // close to furniture: on the floor a chair may put its feet out; before a wall no further than its outline may be rounded, 12 cm, or a chair too many at the far end of a table would pass for a part of the table
  const feet = nearTo(px, Math.round(0.05 * px), thing), leaves = nearTo(px, Math.round(HANG * px), (i) => thing(i) && green(i, colours?.ours)), sides = [[0, 1.5, 0.05], [1.5, 3, 0.033], [3, Infinity, 0.017]].map(([from, to, r]) => nearTo(px, Math.round(r * px), (i) => thing(i) && shape[i * 4 + 2] > from && shape[i * 4 + 2] <= to)), close = feet.map((v, i) => ((v && (shape[i * 4 + 1] > 0.7 || sides.some((s) => s[i]))) || (leaves[i] && green(i)) ? 1 : 0)); // and the leaves of a plant that was drawn hang where they like
  const face = new Int32Array(px * px).fill(-1);
  [...faces.values()].forEach((l, k) => { for (const i of l) face[i] = k; });
  let metres = 0;
  const middle = (n: Uint32Array, all: number) => { let k = 0; for (let v = 0, s = 0; v < n.length; v++) { s += n[v]; if (s * 2 >= all) { k = v; break; } } return k; };
  const about = (l: number[], of: Float32Array, odd = ODD, low = 0) => { const n = new Uint32Array(512), m = new Uint32Array(512); for (const i of l) n[Math.round(of[i]) - low]++; const mid = middle(n, l.length) + low; for (const i of l) m[Math.round(Math.abs(of[i] - mid))]++; return { mid, wide: Math.max(odd, 5 * middle(m, l.length)) }; };
  for (const l of faces.values()) {
    if (l.length < 0.002 * px * px) continue;
    const a = about(l, light), b = ours && about(l, ours), wall = tint && Math.abs(shape[l[0] * 4 + 1]) < 0.7, c = wall && about(l, tint.theirs, TINT, -255), own = wall && about(l, tint.ours, TINT, -255); // stone and wood on a floor are of many colours, a wall is of one
    for (const i of l) {
      const d = light[i] - a.mid, was = ours && b ? ours[i] - b.mid : 0; // beside a chair, a little more than half of that is enough: it may be one of its feet
      const odd = Math.abs(d) >= (close[i] && d < 0 ? a.wide * 0.6 : a.wide) && !(Math.abs(was) > ODD / 2 && was * d > 0); // no patch of sun that is in our own picture too
      const hue = c && own && Math.abs(tint.theirs[i] - c.mid) >= c.wide && Math.abs(tint.ours[i] - own.mid) < TINT / 2;
      if (!odd && !hue) continue;
      mask[i] = 1; plainly[i] = Math.abs(d) > 1.5 * a.wide ? 1 : 0;
    }
  }
  // each patch of them: how large it is, and whether it has a hard edge all round, as far as that lies on the same face: a dark chair before a white wall may go on before a dark floor, where it is not seen. The sheen of a floor fades away, and a dark line where wall and floor meet is thin
  const seen = new Uint8Array(px * px);
  for (let first = 0; first < px * px; first++) {
    if (!mask[first] || seen[first]) continue;
    const patch = [first]; let [edge, hard, all, m] = [0, 0, 0, 0];
    seen[first] = 1;
    for (let at = 0; at < patch.length; at++) {
      const i = patch[at], x = i % px, y = (i - x) / px;
      if (!close[i] && shape[i * 4 + 3] === 1) m += (shape[i * 4 + 2] * 2 * half / px) ** 2 / Math.max(0.2, Math.sqrt(Math.max(0, 1 - shape[i * 4] ** 2 - shape[i * 4 + 1] ** 2)));
      if (x < 4 || y < 4 || x > px - 5 || y > px - 5) continue;
      for (const j of [1, -1, px, -px]) { if (!mask[i + j]) { all++; if (face[i + j] !== face[i]) continue; if (Math.abs(light[i + j * 3] - light[i - j * 3]) > ODD / 2 || (tint && Math.abs(tint.theirs[i + j * 3] - tint.theirs[i - j * 3]) > TINT / 2)) hard++; edge++; } else if (!seen[i + j]) { seen[i + j] = 1; patch.push(i + j); } }
    }
    if (patch.length > 3 * all && edge > 0.4 * all && hard > 0.5 * edge) { metres += m; if (m > 0.01 || shape[first * 4 + 3] === GLASS) for (const i of patch) { mask[i] = THING; if (bad) bad[i] = 1; } }
  }
  // leaves away from any plant that was drawn, also before a sofa or on the floor beside it, where a foot of the sofa would be let through: a plant that nobody drew
  let loose = 0;
  if (colours) for (let i = 0; i < px * px; i++) if (!leaves[i] && shape[i * 4 + 3] < 1.5 && shape[i * 4 + 2] > 0 && green(i)) loose++;
  if (loose > LOOSE * px * px) { metres = Math.max(metres, THINGS); if (bad) for (let i = 0; i < px * px; i++) if (!leaves[i] && green(i)) bad[i] = 1; }
  // whose neighbour each of those close to a thing is: the things grow, all at once, as far as is close
  const whose = new Int32Array(px * px).fill(-1), ring: number[] = [], own: number[] = [], more: number[] = [], next = (i: number) => [i % px ? i - 1 : -1, i % px < px - 1 ? i + 1 : -1, i - px, i + px < px * px ? i + px : -1];
  for (let first = 0; first < px * px; first++) {
    if (whose[first] >= 0 || !thing(first)) continue;
    const at = ring.length;
    whose[first] = own.length; ring.push(first);
    for (let k = at; k < ring.length; k++) for (const j of next(ring[k])) if (j >= 0 && whose[j] < 0 && thing(j)) { whose[j] = own.length; ring.push(j); }
    own.push(ring.length - at); more.push(0);
  }
  for (let k = 0; k < ring.length; k++) for (const j of next(ring[k])) if (j >= 0 && whose[j] < 0 && feet[j]) { whose[j] = whose[ring[k]]; ring.push(j); if (plainly[j] && !(leaves[j] && green(j)) && shape[j * 4 + 3] === 1 && Math.abs(shape[j * 4 + 1]) < 0.7) more[whose[j]]++; }
  const grew = more.map((n, k) => (own[k] > 0.0005 * px * px ? n / own[k] : 0)); // of something smaller nobody can tell
  if (bad) whose.forEach((k, i) => { if (k >= 0 && grew[k] >= BESIDE) bad[i] = 1; });
  return { mask, metres, beside: Math.max(0, ...grew) };
}
export const THING = 2;
export const HANG = 0.08; // of the picture: how far past a plant that was drawn its leaves may hang
/** Whether a point is as green as a leaf. */
export const leafy = (rgba: Uint8ClampedArray, i: number) => rgba[i * 4 + 1] > 1.08 * Math.max(rgba[i * 4], rgba[i * 4 + 2]);
export const LEAF = 0.25; // the leaf of an open door: it stands in the building as furniture does, but it is one plain board
const GLASS = 2.5; // a window's glass: a chair painted before it is left out too, but a tree behind it is nothing that was built
const ODD = 60, TINT = 40; // levels of brightness from the middle of a face, and of colour
/** The points that are within so many points of one of those, sideways and upwards. */
export function nearTo(px: number, reach: number, is: (i: number) => boolean): Uint8Array {
  const row = new Uint8Array(px * px), out = new Uint8Array(px * px);
  const run = (to: Uint8Array, from: (i: number) => boolean, one: number, next: number) => {
    for (let a = 0; a < px; a++) {
      let last = -Infinity;
      for (let b = 0; b < px; b++) { const i = a * next + b * one; if (from(i)) last = b; if (b - last <= reach) to[i] = 1; }
      last = Infinity;
      for (let b = px - 1; b >= 0; b--) { const i = a * next + b * one; if (from(i)) last = b; if (last - b <= reach) to[i] = 1; }
    }
  };
  run(row, is, 1, px); run(out, (i) => row[i] === 1, px, 1);
  return out;
}

export type Held = { /** Of the lines that can be seen in it, how many are where they belong, 0 to 1. */ kept: number; /** Of all lines, how many can be seen. */ seen: number; /** The pieces that are not where they belong. */ moved: { at: [number, number]; by: number }[] };
/** Whether the building is still the same in a painted picture. */
export function heldBy(lines: Line[], light: Float32Array, px: number): Held {
  let [all, seen, kept] = [0, 0, 0];
  const moved: Held['moved'] = [];
  for (const l of lines) {
    const n = l.points.length, by = shiftOf(l, light, px);
    if (by === null && l.own === null) continue; // a line that our own picture does not show either
    all += n;
    if (by === null) continue;
    seen += n;
    if (Math.abs(by) <= NEAR * px) kept += n; else moved.push({ at: l.at, by });
  }
  return { kept: seen ? kept / seen : all ? 0 : 1, seen: all ? seen / all : 1, moved };
}

/**
 * How many windows, doorways and doors are gone: painted over or somewhere else, so that most of their outline is not where it belongs. Counted one by one, since a window has only a
 * tenth of all the lines in a picture, and a room without it is another room. `bad`, here and below: where to mark the points of what is wrong.
 */
export function gone(shape: Shape, lines: Line[], light: Float32Array, px: number, half: number, bad?: Uint8Array): number {
  const id = new Int32Array(px * px).fill(-1), all: { hole: boolean; metres: number; up: number; points: number; of: number; seen: number }[] = [], own = (i: number) => shape[i * 4 + 3], hole = (i: number) => own(i) > 1.5;
  for (let first = 0; first < px * px; first++) { // the picture in patches: each window or doorway one, and each flat piece of wall, floor or door
    if (id[first] >= 0 || own(first) < 0.5) continue;
    const patch = [first], one = { hole: hole(first), metres: 0, up: 0, points: 0, of: 0, seen: 0 };
    id[first] = all.length;
    for (let at = 0; at < patch.length; at++) {
      const i = patch[at], x = i % px, [nx, ny, far] = shape.subarray(i * 4, i * 4 + 3);
      one.metres += ((far * 2 * half) / px) ** 2 / Math.max(0.2, Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))); one.up += Math.abs(ny);
      for (const j of [x > 0 ? i - 1 : -1, x < px - 1 ? i + 1 : -1, i - px, i + px]) if (j >= 0 && j < px * px && id[j] < 0 && own(j) > 0.5 && hole(j) === one.hole && (one.hole || !apart(shape, i, j, px, half))) { id[j] = all.length; patch.push(j); }
    }
    one.points = patch.length; one.up /= patch.length;
    all.push(one);
  }
  for (const l of lines) {
    if (l.own === null) continue;
    const sides = [-4, 4].map((d) => { const x = Math.round(l.at[0] + l.across[0] * d), y = Math.round(l.at[1] + l.across[1] * d); return x < 0 || y < 0 || x >= px || y >= px ? -1 : id[y * px + x]; }), by = shiftOf(l, light, px), seen = by !== null && Math.abs(by) <= 2 * NEAR * px;
    if (sides.some((k) => k < 0) || all[sides[0]].hole === all[sides[1]].hole && all[sides[0]].hole) continue;
    for (const k of new Set(sides)) { all[k].of += l.points.length; if (seen) all[k].seen += l.points.length; }
  }
  const lost = all.map((a) => a.of > CELL && a.seen < 0.5 * a.of && (a.hole || (a.up < 0.3 && a.metres > 0.8 && a.metres < 4 && a.points > 0.002 * px * px))); // a door is a flat upright piece of a few square metres
  if (bad) id.forEach((k, i) => { if (k >= 0 && lost[k]) bad[i] = 1; });
  return lost.filter(Boolean).length;
}

const SEAM = 0.65, BOTH = 12; // how much of a door's height one straight upright line across it runs: in a right picture the grain and the shade of a handle come to 0.5, a narrower door that was painted with the rest of the doorway beside it to 0.74 at least; and how much brighter one side of the line is
/** Whether a door has a line from top to bottom that our own picture does not have: it was painted narrower than it is, or as two. Close to its side such a line is its own edge, with the hinges. */
function seam(inside: number[], light: Float32Array, ours: Float32Array | undefined, px: number): boolean {
  const on = new Uint8Array(px * px), of = new Int32Array(px), at = new Int32Array(px), IN = Math.round(0.01 * px), across = (l: Float32Array, i: number) => Math.abs(l[i + 2] - l[i - 2]);
  const step = (l: Float32Array, i: number) => Math.max(...[-1, 0, 1].map((s) => across(l, i + s) - (across(l, i + s - 5) + across(l, i + s + 5)) / 2)); // a line, and not light that falls off along it
  for (const i of inside) on[i] = 1;
  for (const i of inside) if (on[i - IN] && on[i + IN]) { of[i % px]++; if (step(light, i) > BOTH && !(ours && step(ours, i) > BOTH)) at[i % px]++; }
  const tall = Math.max(...of);
  return at.some((n, x) => of[x] > 0.6 * tall && n > SEAM * of[x]);
}

/**
 * How many open doors were painted as something else. The leaf of a door is one board, and nearly all of it has about one brightness, whatever its
 * colour; where a painter took it for an opening, or for half of one with a narrower door in it, a good part of it is much brighter or darker. One that
 * stands open behind a doorway is lost in another way: the doorway is painted with a plain wall behind it. `wood`: how much more red than blue there is in both pictures, and where doors of wood were asked for.
 */
export function turned(shape: Shape, light: Float32Array, px: number, half: number, ours?: Float32Array, wood?: { theirs: Float32Array; ours: Float32Array; at: [number, number][] }, bad?: Uint8Array): number {
  const id = new Int32Array(px * px).fill(-1), leaf = (i: number) => shape[i * 4 + 3] === LEAF, IN = Math.round(0.01 * px);
  let n = 0, wrong = 0;
  for (let first = 0; first < px * px; first++) {
    if (id[first] >= 0 || !leaf(first)) continue;
    const patch = [first], k = n++, tones = new Uint32Array(256);
    id[first] = k;
    for (let at = 0; at < patch.length; at++) { const i = patch[at], x = i % px; for (const j of [x > 0 ? i - 1 : -1, x < px - 1 ? i + 1 : -1, i - px, i + px]) if (j >= 0 && j < px * px && id[j] < 0 && leaf(j) && !apart(shape, i, j, px, half)) { id[j] = k; patch.push(j); } }
    let all = 0, metres = 0;
    const inside = patch.filter((i) => { const x = i % px; return x >= IN && x < px - IN && [IN, -IN, IN * px, -IN * px].every((d) => id[i + d] === k); }); // its rim may be a little off, or have a frame
    for (const i of inside) { tones[Math.round(light[i])]++; all++; metres += ((shape[i * 4 + 2] * 2 * half) / px) ** 2 / Math.max(0.2, Math.sqrt(Math.max(0, 1 - shape[i * 4] ** 2 - shape[i * 4 + 1] ** 2))); }
    if (metres < 0.25 || all < 0.0005 * px * px) continue;
    let mid = 0, odd = 0;
    for (let v = 0, s = 0; v < 256; v++) { s += tones[v]; if (s * 2 >= all) { mid = v; break; } }
    tones.forEach((m, v) => { if (Math.abs(v - mid) > 30) odd += m; });
    if (wood?.at.some(([x, y]) => id[Math.floor(y * px) * px + Math.floor(x * px)] === k)) { // of wood all over, or it is a wall, an opening, or a narrower door with one of them beside it; light may fall across it as it likes
      const middle = (of: Float32Array) => inside.map((i) => of[i]).sort((a, z) => a - z)[all >> 1], is = middle(wood.theirs);
      if (middle(wood.ours) > TINT) odd = is < TINT / 2 ? all : inside.filter((i) => wood.theirs[i] < WALL * is).length;
    }
    if (odd > BOARD * all || seam(inside, light, ours, px)) { wrong++; if (bad) for (const i of patch) bad[i] = 1; }
  }
  return wrong;
}

/** How many pieces of furniture are gone: of their outline before the walls and the floor, where our own picture shows it plainly, next to nothing is left (of one piece alone, little, plainly or faintly); or where it is mostly faint, as of a white basin before white tiles, not even half of all of it is there faintly. By brightness or by colour (`tint`): a door of light oak can be just as bright as the wall. What only just looks in at the side of the picture is not counted, since the picture is not used there. */
export function missing(shape: Shape, ours: Float32Array, light: Float32Array, px: number, half: number, tint?: Float32Array, bad?: Uint8Array): number {
  const thing = (i: number) => shape[i * 4 + 3] < 0.5 && shape[i * 4 + 2] > 0, rim = 0.08 * px, near = Math.round(px / 154);
  const edge = (l: Float32Array, i: number, d: number, least: number) => { for (let k = -near; k <= near; k++) { const a = i + (k - 1) * d, b = i + (k + 1) * d; if (a >= 0 && b >= 0 && a < px * px && b < px * px && Math.abs(l[a] - l[b]) > least) return true; } return false; };
  const lost = [0, 0];
  for (const each of [0, 1]) for (let first = 0, done = new Uint8Array(px * px); first < px * px; first++) { // all that stands together, then each piece of it: a cabinet before a counter
    if (done[first] || !thing(first)) continue;
    const patch = [first]; let [of, seen, all, own, faint, plain, inside] = [0, 0, 0, 0, 0, 0, false];
    done[first] = 1;
    for (let at = 0; at < patch.length; at++) {
      const i = patch[at], x = i % px, y = (i - x) / px;
      if (x > rim && x < px - rim && y > rim && y < px - rim) inside = true;
      for (const [ok, d] of [[x > 0, -1], [x < px - 1, 1], [y > 0, -px], [y < px - 1, px]] as [boolean, number][]) {
        const j = i + d;
        if (!ok) continue;
        if (thing(j)) { if (!done[j] && !(each && Math.abs(shape[i * 4 + 2] - shape[j * 4 + 2]) > STEP && apart(shape, i, j, px, half))) { done[j] = 1; patch.push(j); } } else if (shape[j * 4 + 3] === 1) { const hue = tint && edge(tint, i, d, 16); const hint = hue || edge(light, i, d, 6); all++; if (hint) faint++; if (edge(ours, i, d, 6)) { own++; if (hint) plain++; } if (edge(ours, i, d, 36)) { of++; if (hue || edge(light, i, d, 10)) seen++; } }
      }
    }
    const little = faint < HINT * all && plain < HINT * own;
    if (inside && patch.length > 0.0002 * px * px && ((of > 20 && (each ? seen < 0.36 * of && little : seen < 0.3 * of)) || (own > 20 && of < 0.3 * all && little))) { lost[each]++; if (bad) for (const i of patch) bad[i] = 1; }
  }
  return Math.max(...lost);
}

export const GOOD = 0.9; // of the building's lines that can be seen in a painted picture, how many must be where they belong
const CREASE = 0.65; // how plain a faint upright must be over its whole length, as a share of the height of the picture: on a right picture the plainest came to 0.2, a step painted into a white wall to 1. The sharp edge of a shadow on a bare wall can come to 0.9 and is refused too: nobody could tell it from a corner
const HINT = 0.5; // of the outline of a thing, where our own picture shows any of it: on right pictures 0.6 at least, of a basin that was left out 0.4, by the joints of the tiles
const STEP = 0.05; // metres between two things of which one stands before the other: the sides of one thing meet at its corners
const WALL = 0.25; // a point of a wooden door with less than this share of its colour is none of it: a pale sheen on one keeps 0.3
const BOARD = 0.12; // how much of a door may be far from its own brightness: a handle and its shade come to 0.03, and one that was painted as an opening to 0.15 at least
export const LOOSE = 0.0015; // of the picture: green specks came to 0.0004 at most, half a plant at the edge to 0.006
export const THINGS = 0.06; // square metres of made-up things: less is a socket or a shadow
export const BESIDE = 0.45; // how much a thing may outgrow itself: a plant with its leaves comes to 0.26
const SEEN = 0.8, FIRST = 0.5; // how many must be seen at all, and how many be right before the picture is pulled straight: a picture of another room can be pulled a long way
export type Verdict = Held & { good: boolean; /** Where a picture that is not good is not to be believed, 1 for each such point, and what share of the room that leaves, 0 to 1. */ bad: Uint8Array | null; right: number; /** Uprights that the drawing does not have: a door, a window or a corner that was made up. */ made: Extra[]; /** Square metres of what stands or hangs where the drawing has nothing. */ things: number; /** How far a thing outgrew itself, as a share of its size. */ beside: number; /** Windows, doors and pieces of furniture that were painted over, or as something else. */ gone: number; /** The picture, pulled straight, with its lines on their places. */ rgba: Uint8ClampedArray<ArrayBuffer> };
/** Whether a painted picture may be shown: the building's lines are where they belong, no window, door or chair is missing, and nothing was added. `half`: the tangent of half the angle that the picture takes in. `own`: our own picture, in colour. `boards`: where in it doors of wood were asked for, from the left and the top, 0 to 1. */
export function judge(shape: Shape, lines: Line[], ours: Float32Array, painted: Uint8ClampedArray<ArrayBuffer>, px: number, half: number, own?: Uint8ClampedArray, boards: [number, number][] = []): Verdict {
  let rgba = painted, light = lightOf(rgba), held = heldBy(lines, light, px);
  const first = held.kept, pull = held.kept < 0.995 ? pullOf(lines, light, px) : null, bad = new Uint8Array(px * px);
  if (pull) {
    const straight = pulled(rgba, px, pull), l = lightOf(straight), h = heldBy(lines, l, px);
    if (h.kept > held.kept) [rgba, light, held] = [straight, l, h];
  }
  const made = madeUp(shape, light, ours, px, half), odd = strange(shape, light, ours, px, half, own && { painted: rgba, ours: own }, bad), front = own && before(shape, rgba, own, px, half), things = odd.metres + (front?.metres ?? 0), lost = gone(shape, lines, light, px, half, bad) + missing(shape, ours, light, px, half, own && tintOf(rgba), bad) + turned(shape, light, px, half, ours, own && boards.length ? { theirs: tintOf(rgba), ours: tintOf(own), at: boards } : undefined, bad);
  front?.mask.forEach((v, i) => { if (v) bad[i] = 1; });
  const good = !lost && things < THINGS && odd.beside < BESIDE && (!lines.length || (first >= FIRST && held.kept >= GOOD && held.seen >= SEEN)) && !made.length;
  const wrong = good || first < FIRST ? null : unsure(shape, lines, light, made, bad, px, half);
  if (lines.length) { const last = settle(lines, light, px); rgba = pulled(painted, px, pull && rgba !== painted ? (x, y) => pull(...last(x, y)) : last); }
  return { ...held, made, things, beside: odd.beside, gone: lost, rgba, good, bad: wrong?.bad ?? null, right: good ? 1 : wrong?.right ?? 0 };
}

const ROUNDABOUT = 0.045, WIDE = 1.3, MOST = 0.3; // of the width: how far round something wrong nothing is believed; metres to both sides of a made-up upright, for the door that it is the edge of; and how much of a flat face may be wrong before all of it is
/** A picture in which something is wrong is right elsewhere: when a window at the far end was painted as a door, the floor in front of one's feet is still this floor. All that is not to be believed, with some room round it: what `bad` has already, the lines that moved or are lost, and the wall round an upright that was made up. */
function unsure(shape: Shape, lines: Line[], light: Float32Array, made: Extra[], bad: Uint8Array, px: number, half: number): { bad: Uint8Array; right: number } {
  for (const l of lines) { const by = l.own === null ? 0 : shiftOf(l, light, px); if (by === null || Math.abs(by) > NEAR * px) for (const [x, y] of l.points) bad[Math.min(px - 1, Math.floor(y)) * px + Math.min(px - 1, Math.floor(x))] = 1; }
  for (const { x, from, to, metres } of made) { const w = Math.round((WIDE * (to - from)) / metres); for (let y = Math.max(0, from); y <= Math.min(px - 1, to); y++) bad.fill(1, y * px + Math.max(0, x - w), y * px + Math.min(px, x + w)); }
  const out = nearTo(px, Math.round(ROUNDABOUT * px), (i) => bad[i] === 1), done = new Uint8Array(px * px), room = (i: number) => shape[i * 4 + 3] < OUT && shape[i * 4 + 2] > 0;
  let [all, right] = [0, 0];
  for (let first = 0; first < px * px; first++) {
    if (done[first] || !room(first)) continue;
    const patch = [first]; let n = out[first];
    done[first] = 1;
    for (let at = 0; at < patch.length; at++) { const i = patch[at], x = i % px; for (const j of [x > 0 ? i - 1 : -1, x < px - 1 ? i + 1 : -1, i - px, i + px]) if (j >= 0 && j < px * px && !done[j] && room(j) && shape[j * 4 + 3] === shape[i * 4 + 3] && !apart(shape, i, j, px, half)) { done[j] = 1; n += out[j]; patch.push(j); } }
    if (n > MOST * patch.length) for (const i of patch) out[i] = 1; else right += patch.length - n;
    all += patch.length;
  }
  return { bad: out, right: all ? right / all : 0 };
}
