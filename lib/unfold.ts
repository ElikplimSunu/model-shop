// A room unfolded: every face of its walls, floor, ceiling and furniture laid out on one sheet, as a paper model is before it is cut out.
// The painted pictures are put together on that sheet (app/components/coat.ts), which is then folded back round the room.
type P3 = [number, number, number];
export type Tri = {
  p: [P3, P3, P3]; /** What it is made of: faces of one stuff that no picture shows take the colour of those that one does. */ stuff: string; /** How it gets its paint (app/components/coat.ts): `thing` for furniture, `board` for the leaf of a door. */ how?: string;
  /** The side of a rounded thing that it is a part of, and which way that side looks: a cushion is laid out as it is seen from its six sides, not facet by facet. */ side?: { key: string; n: P3 };
  /** Too small for a place of its own: a leaf, the foot of a chair. All of one stuff share one. */ small?: boolean;
};
export type Face = { x: number; y: number; w: number; h: number; stuff: string; how?: string; /** Metres across, where it is narrow: a whole row of chairs may lie in one plane, and each of their edges is still only 5 cm. */ thin: number; /** Which way it looks. */ way: 'up' | 'down' | 'side'; small?: boolean }; // where it lies on the sheet, in points
export type Unfolded = { position: Float32Array; normal: Float32Array; uv: Float32Array; faces: Face[]; faceOf: Uint32Array; size: number; /** Points for a metre. */ fine: number };

export const stands = (how?: string) => how === 'thing' || how === 'board'; // in the room, and is none of its walls
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** The part of a flat shape that lies on one side of a plane: from `at` on, the way `n` points. */
function slice(ring: P3[], n: P3, at: number): P3[] {
  const out: P3[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], [da, db] = [dot(a, n) - at, dot(b, n) - at];
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  });
  return out.length < 3 ? [] : out;
}
const back = (n: P3): P3 => [-n[0], -n[1], -n[2]];
/** The part of it that lies in a box. */
const cut = (ring: P3[], low: P3, high: P3) => ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as P3[]).reduce((r, n, k) => slice(slice(r, n, low[k]), back(n), -high[k]), ring);

/** Rectangles on a square sheet, each as low as it will go, lying or standing. Whole numbers. Null when they do not all fit. */
export function pack(all: [w: number, h: number][], across: number): { x: number; y: number; turned: boolean }[] | null {
  const out = all.map(() => ({ x: 0, y: 0, turned: false })), order = all.map((_, i) => i).sort((a, b) => Math.max(...all[b]) - Math.max(...all[a]) || all[b][0] * all[b][1] - all[a][0] * all[a][1]);
  let line: [x: number, y: number][] = [[0, 0]]; // how high it is filled, from each x on
  for (const i of order) {
    let best = Infinity, at = 0, turned = false, [wide, tall] = all[i];
    for (const flip of all[i][0] === all[i][1] ? [false] : [false, true]) {
      const [w, h] = flip ? [all[i][1], all[i][0]] : all[i];
      for (let k = 0; k < line.length && line[k][0] + w <= across; k++) {
        let y = 0;
        for (let j = k; j < line.length && line[j][0] < line[k][0] + w; j++) y = Math.max(y, line[j][1]);
        if (y + h < best) { best = y + h; at = line[k][0]; turned = flip; [wide, tall] = [w, h]; }
      }
    }
    if (best > across) return null;
    out[i] = { x: at, y: best - tall, turned };
    const end = at + wide, after = line.filter(([x]) => x <= end).at(-1)![1];
    line = [...line.filter(([x]) => x < at), [at, best], ...(end < across ? [[end, after] as [number, number]] : []), ...line.filter(([x]) => x > end)];
  }
  return out;
}

const SAME = 0.008; // metres: a surface and the wall it lies on are one face, things of two stuffs are not
const GAP = 3; // points left free between two faces on the sheet
const LOW = 1.2; // metres above the floor: what looks down from below that, nobody sees

/**
 * Unfold everything that lies in a box onto a sheet of `size` points. y is up. Every face starts at a whole number of `cell` points.
 * `inside`: whether a point is of the room: the far side of its walls is not laid out, nor what of them stands in the next room.
 */
export function unfold(tris: Tri[], low: P3, high: P3, size: number, { finest = 100, cell = 1, inside }: { finest?: number; cell?: number; inside?: (x: number, z: number) => boolean } = {}): Unfolded {
  type Group = { n: P3; u: P3; v: P3; off: number; stuff: string; how?: string; small?: boolean; rings: { ring: P3[]; n: P3 }[]; size: number; thin: number; box: [number, number, number, number] };
  const by = new Map<string, Group[]>();
  for (const { p, stuff, how, side, small } of tris) {
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0])), L = Math.hypot(...c);
    if (L < 1e-9) continue;
    const ring = cut(p, low, high);
    if (!ring.length) continue;
    const own = c.map((x) => x / L) as P3, n = side?.n ?? own, off = dot(own, p[0]);
    if (n[1] < -0.7 && Math.max(...ring.map((q) => q[1])) < low[1] + LOW) continue;
    if (n[1] > 0.7 && Math.min(...ring.map((q) => q[1])) > high[1] - 0.02) continue; // the top of a wall, under the ceiling
    const key = small ? `small ${stuff}` : side ? side.key : own.map((x) => Math.round(x * 200)).join(), list = by.get(key) ?? [];
    if (!list.length) by.set(key, list);
    let g = small || side ? list[0] : list.find((q) => Math.abs(q.off - off) < SAME && q.how === how && (!stands(how) || q.stuff === stuff)); // the seat of a chair may be level with a shelf, and is still no shelf
    if (!g) {
      const u: P3 = Math.abs(n[1]) > 0.99 ? [1, 0, 0] : (() => { const d = Math.hypot(n[0], n[2]); return [n[2] / d, 0, -n[0] / d]; })();
      list.push(g = { n, u, v: cross(n, u), off, stuff, how, small, rings: [], size: 0, thin: 0, box: [Infinity, Infinity, -Infinity, -Infinity] });
    }
    g.rings.push({ ring, n: own });
    const long = Math.max(...[0, 1, 2].map((i) => Math.hypot(...sub(p[i], p[(i + 1) % 3])))); // twice its size by its longest side: how narrow a triangle is
    g.size += L; g.thin += (L * L) / long;
    for (const q of ring) { const [a, b] = [dot(q, g.u), dot(q, g.v)]; g.box = [Math.min(g.box[0], a), Math.min(g.box[1], b), Math.max(g.box[2], a), Math.max(g.box[3], b)]; }
  }
  // what of each face is of the room: a wall goes on past it, and the box round a room with a corner holds a piece of the next one
  const all = [...by.values()].flat().filter((g) => {
    if (!inside || g.small || stands(g.how)) return true;
    const [a0, b0, a1, b1] = g.box, step = 0.08, o = g.n.map((v) => v * (g.off + 0.04)) as P3, flat = Math.abs(g.n[1]) > 0.7, box: Group['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    const na = Math.ceil((a1 - a0) / step), nb = flat ? Math.ceil((b1 - b0) / step) : 1;
    for (let i = 0; i <= na; i++) for (let j = 0; j <= nb; j++) {
      const a = a0 + ((a1 - a0) * i) / na, b = b0 + ((b1 - b0) * j) / nb;
      if (inside(o[0] + g.u[0] * a + g.v[0] * b, o[2] + g.u[2] * a + g.v[2] * b)) box.splice(0, 4, Math.min(box[0], a), Math.min(box[1], b), Math.max(box[2], a), Math.max(box[3], b));
    }
    if (box[0] > box[2]) return false;
    g.box = [Math.max(a0, box[0] - step), flat ? Math.max(b0, box[1] - step) : b0, Math.min(a1, box[2] + step), flat ? Math.min(b1, box[3] + step) : b1];
    const [u, v] = [g.u, g.v];
    g.rings = g.rings.flatMap(({ ring, n }) => { const r = slice(slice(slice(slice(ring, u, g.box[0]), back(u), -g.box[2]), v, g.box[1]), back(v), -g.box[3]); return r.length ? [{ ring: r, n }] : []; });
    return g.rings.length > 0;
  });
  /** All of them, `fine` points to a metre. */
  const lay = (fine: number) => {
    const wide = all.map((g): [number, number] => (g.small ? [cell, cell] : [Math.max(1, Math.ceil((g.box[2] - g.box[0]) * fine)), Math.max(1, Math.ceil((g.box[3] - g.box[1]) * fine))])), at = pack(wide.map(([w, h]) => [Math.ceil((w + GAP) / cell), Math.ceil((h + GAP) / cell)]), Math.floor(size / cell));
    return at?.map(({ x, y, turned }, i) => { const { stuff, how, small, n, thin, size: whole } = all[i], [w, h] = turned ? [wide[i][1], wide[i][0]] : wide[i]; return { turned, face: { x: x * cell, y: y * cell, w, h, stuff, how, ...(small && { small }), thin: thin / whole, way: n[1] > 0.5 ? 'up' : n[1] < -0.5 ? 'down' : 'side' } as Face }; });
  };
  let [lo, hi] = [0, finest], got = lay(finest);
  if (got) lo = finest; else for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2, next = lay(mid); if (next) { lo = mid; got = next; } else hi = mid; }
  const position: number[] = [], normal: number[] = [], uv: number[] = [], faceOf: number[] = [];
  got?.forEach(({ turned, face: f }, i) => {
    const g = all[i];
    for (const { ring, n } of g.rings) for (let k = 1; k < ring.length - 1; k++) {
      for (const q of [ring[0], ring[k], ring[k + 1]]) {
        const [a, b] = g.small ? [f.w / 2, f.h / 2] : [(dot(q, g.u) - g.box[0]) * lo, (dot(q, g.v) - g.box[1]) * lo];
        position.push(...q); normal.push(...n); uv.push((f.x + (turned ? b : a)) / size, (f.y + (turned ? a : b)) / size);
      }
      faceOf.push(i);
    }
  });
  return { position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), faces: got?.map((x) => x.face) ?? [], faceOf: new Uint32Array(faceOf), size, fine: lo };
}
