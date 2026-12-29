// A room unfolded: every flat face of its walls, floor, ceiling and furniture laid out on one sheet, as a paper model is before it is cut out.
// The painted pictures are put together on that sheet (app/components/coat.ts), which is then folded back round the room.
type P3 = [number, number, number];
export type Tri = { p: [P3, P3, P3]; /** What it is made of: faces of one stuff that no picture shows take the colour of those that one does. */ stuff: string; /** How it gets its paint (app/components/coat.ts). */ how?: string };
export type Face = { x: number; y: number; w: number; h: number; stuff: string; how?: string; /** Metres across, where it is narrow: a whole row of chairs may lie in one plane, and each of their edges is still only 5 cm. */ thin: number; /** Whether it stands upright. */ upright: boolean }; // where it lies on the sheet, in points
export type Unfolded = { position: Float32Array; normal: Float32Array; uv: Float32Array; faces: Face[]; faceOf: Uint32Array; size: number; /** Points for a metre. */ fine: number };

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** The part of a flat shape that lies in a box. */
function cut(ring: P3[], low: P3, high: P3): P3[] {
  for (let k = 0; k < 3; k++) for (const [at, s] of [[low[k], 1], [high[k], -1]]) {
    const out: P3[] = [];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], [da, db] = [(a[k] - at) * s, (b[k] - at) * s];
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
    });
    ring = out;
    if (ring.length < 3) return [];
  }
  return ring;
}

const SAME = 0.008; // metres: a surface and the wall it lies on are one face, things of two stuffs are not
const GAP = 3; // points between two faces on the sheet

/** Unfold everything that lies in a box onto a sheet of `size` points. y is up. */
export function unfold(tris: Tri[], low: P3, high: P3, size: number, finest = 160): Unfolded {
  type Group = { n: P3; u: P3; v: P3; off: number; stuff: string; how?: string; rings: P3[][]; size: number; thin: number; box: [number, number, number, number] };
  const by = new Map<string, Group[]>();
  for (const { p, stuff, how } of tris) {
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0])), L = Math.hypot(...c);
    if (L < 1e-9) continue;
    const ring = cut(p, low, high);
    if (ring.length < 3) continue;
    const n = c.map((x) => x / L) as P3, off = dot(n, p[0]), key = n.map((x) => Math.round(x * 200)).join(), list = by.get(key) ?? [];
    if (!list.length) by.set(key, list);
    let g = list.find((q) => Math.abs(q.off - off) < SAME && q.how === how && (how !== 'thing' || q.stuff === stuff)); // the seat of a chair may be level with a shelf, and is still no shelf
    if (!g) {
      const u: P3 = Math.abs(n[1]) > 0.99 ? [1, 0, 0] : (() => { const d = Math.hypot(n[0], n[2]); return [n[2] / d, 0, -n[0] / d]; })();
      list.push(g = { n, u, v: cross(n, u), off, stuff, how, rings: [], size: 0, thin: 0, box: [Infinity, Infinity, -Infinity, -Infinity] });
    }
    g.rings.push(ring);
    const long = Math.max(...[0, 1, 2].map((i) => Math.hypot(...sub(p[i], p[(i + 1) % 3])))); // twice its size by its longest side: how narrow a triangle is
    g.size += L; g.thin += (L * L) / long;
    for (const q of ring) { const [a, b] = [dot(q, g.u), dot(q, g.v)]; g.box = [Math.min(g.box[0], a), Math.min(g.box[1], b), Math.max(g.box[2], a), Math.max(g.box[3], b)]; }
  }
  const all = [...by.values()].flat().sort((a, b) => (b.box[3] - b.box[1]) - (a.box[3] - a.box[1]));
  /** Row by row, the tallest first. */
  const lay = (fine: number) => {
    let [x, y, row] = [GAP, GAP, 0];
    const at: Face[] = [];
    for (const { box, stuff, how, n, thin, size: whole } of all) {
      const w = Math.max(1, Math.ceil((box[2] - box[0]) * fine)), h = Math.max(1, Math.ceil((box[3] - box[1]) * fine));
      if (x + w + GAP > size) { x = GAP; y += row + GAP * 2; row = 0; }
      if (x + w + GAP > size || y + h + GAP > size) return null;
      at.push({ x, y, w, h, stuff, how, thin: thin / whole, upright: Math.abs(n[1]) < 0.5 }); x += w + GAP * 2; row = Math.max(row, h);
    }
    return at;
  };
  let [lo, hi] = [0, finest], faces = lay(finest);
  if (faces) lo = finest; else for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2, got = lay(mid); if (got) { lo = mid; faces = got; } else hi = mid; }
  const position: number[] = [], normal: number[] = [], uv: number[] = [], faceOf: number[] = [];
  if (faces) all.forEach((g, i) => {
    const f = faces![i];
    for (const ring of g.rings) for (let k = 1; k < ring.length - 1; k++) {
      for (const q of [ring[0], ring[k], ring[k + 1]]) { position.push(...q); normal.push(...g.n); uv.push((f.x + (dot(q, g.u) - g.box[0]) * lo) / size, (f.y + (dot(q, g.v) - g.box[1]) * lo) / size); }
      faceOf.push(i);
    }
  });
  return { position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), faces: faces ?? [], faceOf: new Uint32Array(faceOf), size, fine: lo };
}
