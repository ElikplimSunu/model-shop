// A made-up scan of one floor of a model, for the tests and for trying the comparison without a scanner: from the middle of each
// room (or of those named in `from`), rays go out in all directions and stop at the first wall, floor, ceiling or piece of furniture, as a laser scanner's do.
import { pieces, type Building } from './building.ts';
import { clear, roomsOf } from './rooms.ts';

export function pretendCloud(b: Building, level: number, { rays = 40_000, noise = 0.006, turn = 0, by = [0, 0] as [number, number], seed = 1, yUp = false, from = [] as string[] } = {}): Float64Array {
  const only = { ...b, base: 0, roof: undefined, parapet: undefined, levels: [b.levels[level]] } as Building, high = b.levels[level].height;
  let s = seed; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }, bell = () => rnd() + rnd() + rnd() + rnd() - 2;
  const boxes = pieces(only).flatMap((p) => (p.kind === 'slab' || p.kind === 'solid' || p.kind === 'glass' ? [] : [{ x: p.center[0], y: -p.center[2], z: p.center[1], h: p.size.map((v) => v / 2), c: Math.cos(p.rotY), s: Math.sin(p.rotY) }]));
  const out: number[] = [], [c, d] = [Math.cos(turn), Math.sin(turn)];
  for (const r of roomsOf(only, only.levels[0])) {
    if (from.length && !from.includes(r.name ?? '')) continue;
    const { at: [ox, oy], width } = clear([r.outline, r.holes]); if (width < 0.5) continue;
    for (let i = 0; i < rays; i++) {
      const up = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), flat = Math.sqrt(1 - up * up), [dx, dy] = [flat * Math.cos(a), flat * Math.sin(a)], oz = 1.5;
      let far = up > 0 ? (high - oz) / up : up < 0 ? -oz / up : 30;
      for (const q of boxes) {
        const [px, py, pz] = [ox - q.x, oy - q.y, oz - q.z], P = [px * q.c + py * q.s, pz, py * q.c - px * q.s], D = [dx * q.c + dy * q.s, up, dy * q.c - dx * q.s];
        let [near, end] = [0, far];
        for (let k = 0; k < 3 && near <= end; k++) { const [m, n] = [(-q.h[k] - P[k]) / D[k], (q.h[k] - P[k]) / D[k]]; near = Math.max(near, Math.min(m, n)); end = Math.min(end, Math.max(m, n)); }
        if (near > 0.01 && near <= end) far = near;
      }
      if (far > 30) continue;
      const t = far + bell() * noise, [x, y, z] = [ox + dx * t, oy + dy * t, oz + up * t], [X, Y] = [x * c - y * d + by[0], x * d + y * c + by[1]];
      if (yUp) out.push(X, z, -Y); else out.push(X, Y, z);
    }
  }
  return Float64Array.from(out);
}
