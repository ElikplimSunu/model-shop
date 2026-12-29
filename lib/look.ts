// The imagined look: an image model paints over a picture of a room that this program took of its own model. It may paint; it may not build.
// Here is what holds it to that: where the lines of the building are in a picture, and whether they are still there in the painted one.
// Plain arithmetic on pixels, so lib/look.test.ts can try it without a browser or a model.

/** What a point of our own picture shows: which way the surface faces (x, y), how far off (metres, 0 for the sky), and whether it is of the building (1), of a window in it (2, or 2.5 for its glass) or stands in it (0). Four numbers for each point, row by row from the top. */
export type Shape = Float32Array;

export const OUT = 3, RIM = 4; // what a point is marked with when it lies past the room: another room behind a doorway, say; and on the rim of it, in the thickness of its walls
/** Marks what lies past the room. The painter may do there as it likes, since nothing of it is kept; where the room ends, as at the sides of a doorway, is still a line. `ray` says where a point of the picture lies on the plan at one metre along the look, from the eye. */
export function past(shape: Shape, px: number, eye: [number, number], ray: (x: number, y: number) => [number, number], outline: [number, number][], round: number): Shape {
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
    const i = (y * px + x) * 4, far = shape[i + 2];
    if (shape[i + 3] < 0.5) continue;
    const [dx, dy] = ray(x, y), as = mark(eye[0] + dx * far, eye[1] + dy * far);
    if (as === OUT || (as && shape[i + 3] === 1)) shape[i + 3] = as;
  }
  return shape;
}

/** Whether two neighbours in a picture lie on different faces: turned another way, or one of them off the plane of the other. How far off they are alone says little, for along a wall that one stands close to, it leaps from point to point. */
export function apart(shape: Shape, i: number, j: number, px: number, half: number): boolean {
  const [ax, ay, a] = [shape[i * 4], shape[i * 4 + 1], shape[i * 4 + 2]], [bx, by, b] = [shape[j * 4], shape[j * 4 + 1], shape[j * 4 + 2]];
  if (!a || !b) return a !== b; // the sky
  if (Math.hypot(ax - bx, ay - by) > 0.35) return true;
  const az = Math.sqrt(Math.max(0, 1 - ax * ax - ay * ay)), off = (k: number, far: number) => far * (ax * (((k % px) + 0.5) / px * 2 - 1) * half + ay * (1 - (Math.floor(k / px) + 0.5) / px * 2) * half - az);
  return Math.abs(off(i, a) - off(j, b)) > 0.02 + 0.006 * Math.min(a, b);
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
/** A picture (four numbers a point) pulled straight. */
export function pulled(rgba: Uint8ClampedArray | Uint8Array, px: number, pull: Pull): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const [a, b] = pull(x, y), X = Math.max(0, Math.min(px - 1.001, a)), Y = Math.max(0, Math.min(px - 1.001, b)), i = Math.floor(X), j = Math.floor(Y), [u, v] = [X - i, Y - j], k = (j * px + i) * 4, o = (y * px + x) * 4;
    for (let n = 0; n < 4; n++) out[o + n] = (rgba[k + n] * (1 - u) + rgba[k + 4 + n] * u) * (1 - v) + (rgba[k + px * 4 + n] * (1 - u) + rgba[k + px * 4 + 4 + n] * u) * v;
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
  return out;
}

/**
 * What was put before a wall, on a floor or on a ceiling where the drawing has nothing: points whose brightness is far from that of the rest of
 * the flat face they lie on. `mask` has them all, for the coat of paint to leave out (coat.ts), with THING where they are a thing with an outline, away from the furniture or before a window; `metres` is how large, in square metres, those
 * are that are not close to a piece of furniture, whose shape is the painter's to round off. `beside`: how much of that is before a wall and close to one
 * thing, as a share of its own size, for the thing where that is the most: a fifth when a chair got arms, more than half when four chairs were painted for a row of six. The shade
 * between the chairs of a row is not counted.
 */
export function strange(shape: Shape, light: Float32Array, ours: Float32Array | null, px: number, half: number): { mask: Uint8Array; metres: number; beside: number } {
  const mask = new Uint8Array(px * px), plainly = new Uint8Array(px * px), faces = new Map<string, number[]>(), thing = (i: number) => shape[i * 4 + 3] < 0.5 && shape[i * 4 + 2] > 0;
  // close to furniture: on the floor a chair may put its feet out; before a wall no further than its outline may be rounded, 12 cm, or a chair too many at the far end of a table would pass for a part of the table
  const feet = nearTo(px, Math.round(0.05 * px), thing), sides = [[0, 1.5, 0.05], [1.5, 3, 0.033], [3, Infinity, 0.017]].map(([from, to, r]) => nearTo(px, Math.round(r * px), (i) => thing(i) && shape[i * 4 + 2] > from && shape[i * 4 + 2] <= to)), close = feet.map((v, i) => (v && (shape[i * 4 + 1] > 0.7 || sides.some((s) => s[i])) ? 1 : 0));
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const i = y * px + x, [nx, ny, far, own] = shape.subarray(i * 4, i * 4 + 4);
    if (own !== 1 && own !== GLASS) continue;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), off = far * (nx * ((x + 0.5) / px * 2 - 1) * half + ny * (1 - (y + 0.5) / px * 2) * half - nz), k = `${Math.round(nx * 12)},${Math.round(ny * 12)},${Math.round(off * 8)},${own}`, l = faces.get(k);
    if (l) l.push(i); else faces.set(k, [i]);
  }
  const face = new Int32Array(px * px).fill(-1);
  [...faces.values()].forEach((l, k) => { for (const i of l) face[i] = k; });
  let metres = 0;
  const middle = (n: Uint32Array, all: number) => { let k = 0; for (let v = 0, s = 0; v < 256; v++) { s += n[v]; if (s * 2 >= all) { k = v; break; } } return k; };
  const about = (l: number[], of: Float32Array) => { const n = new Uint32Array(256), m = new Uint32Array(256); for (const i of l) n[Math.round(of[i])]++; const mid = middle(n, l.length); for (const i of l) m[Math.round(Math.abs(of[i] - mid))]++; return { mid, wide: Math.max(ODD, 5 * middle(m, l.length)) }; };
  for (const l of faces.values()) {
    if (l.length < 0.002 * px * px) continue;
    const a = about(l, light), b = ours && about(l, ours);
    for (const i of l) {
      const d = light[i] - a.mid, was = ours && b ? ours[i] - b.mid : 0; // beside a chair, a little more than half of that is enough: it may be one of its feet
      if (Math.abs(d) < (close[i] && d < 0 ? a.wide * 0.6 : a.wide) || (Math.abs(was) > ODD / 2 && was * d > 0)) continue; // a patch of sun that is in our own picture too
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
      for (const j of [1, -1, px, -px]) { if (!mask[i + j]) { all++; if (face[i + j] !== face[i]) continue; if (Math.abs(light[i + j * 3] - light[i - j * 3]) > ODD / 2) hard++; edge++; } else if (!seen[i + j]) { seen[i + j] = 1; patch.push(i + j); } }
    }
    if (patch.length > 3 * all && edge > 0.4 * all && hard > 0.5 * edge) { metres += m; if (m > 0.01 || shape[first * 4 + 3] === GLASS) for (const i of patch) mask[i] = THING; }
  }
  // whose neighbour each of those close to a thing is: the things grow, all at once, as far as is close
  const whose = new Int32Array(px * px).fill(-1), ring: number[] = [], own: number[] = [], more: number[] = [], next = (i: number) => [i % px ? i - 1 : -1, i % px < px - 1 ? i + 1 : -1, i - px, i + px < px * px ? i + px : -1];
  for (let first = 0; first < px * px; first++) {
    if (whose[first] >= 0 || !thing(first)) continue;
    const at = ring.length;
    whose[first] = own.length; ring.push(first);
    for (let k = at; k < ring.length; k++) for (const j of next(ring[k])) if (j >= 0 && whose[j] < 0 && thing(j)) { whose[j] = own.length; ring.push(j); }
    own.push(ring.length - at); more.push(0);
  }
  for (let k = 0; k < ring.length; k++) for (const j of next(ring[k])) if (j >= 0 && whose[j] < 0 && feet[j]) { whose[j] = whose[ring[k]]; ring.push(j); if (plainly[j] && shape[j * 4 + 3] === 1 && Math.abs(shape[j * 4 + 1]) < 0.7) more[whose[j]]++; }
  return { mask, metres, beside: Math.max(0, ...more.map((n, k) => (own[k] > 0.0005 * px * px ? n / own[k] : 0))) }; // of something smaller nobody can tell
}
export const THING = 2;
const GLASS = 2.5; // a window's glass: a chair painted before it is left out too, but a tree behind it is nothing that was built
const ODD = 60; // levels of brightness from the middle of a face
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
 * How many windows, doorways and doors are gone: painted over, so that nothing is left of most of their outline. Counted one by one, since a window has only a
 * tenth of all the lines in a picture, and a room without it is another room.
 */
export function gone(shape: Shape, lines: Line[], light: Float32Array, px: number, half: number): number {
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
    const sides = [-4, 4].map((d) => { const x = Math.round(l.at[0] + l.across[0] * d), y = Math.round(l.at[1] + l.across[1] * d); return x < 0 || y < 0 || x >= px || y >= px ? -1 : id[y * px + x]; }), seen = shiftOf(l, light, px) !== null;
    if (sides.some((k) => k < 0) || all[sides[0]].hole === all[sides[1]].hole && all[sides[0]].hole) continue;
    for (const k of new Set(sides)) { all[k].of += l.points.length; if (seen) all[k].seen += l.points.length; }
  }
  return all.filter((a) => a.of > CELL && a.seen < 0.5 * a.of && (a.hole || (a.up < 0.3 && a.metres > 0.8 && a.metres < 4 && a.points > 0.002 * px * px))).length; // a door is a flat upright piece of a few square metres
}

/** How many pieces of furniture are gone: of their outline before the walls and the floor, where our own picture shows it, next to nothing is left. What only just looks in at the side of the picture is not counted, since the picture is not used there. */
export function missing(shape: Shape, ours: Float32Array, light: Float32Array, px: number): number {
  const thing = (i: number) => shape[i * 4 + 3] < 0.5 && shape[i * 4 + 2] > 0, done = new Uint8Array(px * px), rim = 0.08 * px, near = Math.round(px / 154);
  const edge = (l: Float32Array, i: number, d: number, least: number) => { for (let k = -near; k <= near; k++) { const a = i + (k - 1) * d, b = i + (k + 1) * d; if (a >= 0 && b >= 0 && a < px * px && b < px * px && Math.abs(l[a] - l[b]) > least) return true; } return false; };
  let lost = 0;
  for (let first = 0; first < px * px; first++) {
    if (done[first] || !thing(first)) continue;
    const patch = [first]; let [of, seen, inside] = [0, 0, false];
    done[first] = 1;
    for (let at = 0; at < patch.length; at++) {
      const i = patch[at], x = i % px, y = (i - x) / px;
      if (x > rim && x < px - rim && y > rim && y < px - rim) inside = true;
      for (const [ok, d] of [[x > 0, -1], [x < px - 1, 1], [y > 0, -px], [y < px - 1, px]] as [boolean, number][]) {
        const j = i + d;
        if (!ok) continue;
        if (thing(j)) { if (!done[j]) { done[j] = 1; patch.push(j); } } else if (shape[j * 4 + 3] === 1 && edge(ours, i, d, 36)) { of++; if (edge(light, i, d, 10)) seen++; }
      }
    }
    if (inside && patch.length > 0.0002 * px * px && of > 20 && seen < 0.3 * of) lost++;
  }
  return lost;
}

export const GOOD = 0.9; // of the building's lines that can be seen in a painted picture, how many must be where they belong
export const THINGS = 0.06; // square metres of made-up things: less is a socket or a shadow
export const BESIDE = 0.45; // how much a thing may outgrow itself: a plant with its leaves comes to 0.26
const SEEN = 0.8, FIRST = 0.5; // how many must be seen at all, and how many be right before the picture is pulled straight: a picture of another room can be pulled a long way
export type Verdict = Held & { good: boolean; /** Uprights that the drawing does not have: a door, a window or a corner that was made up. */ made: Extra[]; /** Square metres of what stands or hangs where the drawing has nothing. */ things: number; /** How far a thing outgrew itself, as a share of its size. */ beside: number; /** Windows, doors and pieces of furniture that were painted over. */ gone: number; /** The picture, pulled straight, with its lines on their places. */ rgba: Uint8ClampedArray<ArrayBuffer> };
/** Whether a painted picture may be shown: the building's lines are where they belong, no window, door or chair is missing, and nothing was added. `half`: the tangent of half the angle that the picture takes in. */
export function judge(shape: Shape, lines: Line[], ours: Float32Array, painted: Uint8ClampedArray<ArrayBuffer>, px: number, half: number): Verdict {
  let rgba = painted, light = lightOf(rgba), held = heldBy(lines, light, px);
  const first = held.kept, pull = held.kept < 0.995 ? pullOf(lines, light, px) : null;
  if (pull) {
    const straight = pulled(rgba, px, pull), l = lightOf(straight), h = heldBy(lines, l, px);
    if (h.kept > held.kept) [rgba, light, held] = [straight, l, h];
  }
  const made = madeUp(shape, light, ours, px, half), odd = strange(shape, light, ours, px, half), things = odd.metres, lost = gone(shape, lines, light, px, half) + missing(shape, ours, light, px);
  if (lines.length) { const last = settle(lines, light, px); rgba = pulled(painted, px, pull && rgba !== painted ? (x, y) => pull(...last(x, y)) : last); }
  return { ...held, made, things, beside: odd.beside, gone: lost, rgba, good: !lost && things < THINGS && odd.beside < BESIDE && (!lines.length || (first >= FIRST && held.kept >= GOOD && held.seen >= SEEN)) && !made.length };
}
