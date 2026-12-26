// A floor seen from above, as flat shapes in plan metres: what app/components/FloorPlan.tsx draws.
import { leavesOf, wallsOf, type Building, type Level, type Point } from './building.ts';

export type Strip = { corners: Point[]; wall: number; hung?: true }; // hung: a door known to swing
export type Plan = { solid: Strip[]; doors: Strip[]; windows: Strip[]; leaves: ReturnType<typeof leavesOf> }; // leaves: only of doors known to swing

/** Every wall cut at its openings, at its own thickness. Ends run on by half a thickness, so corners close as they do in 3D. */
export function planOf(b: Building, lv: Level): Plan {
  const out: Plan = { solid: [], doors: [], windows: [], leaves: [] };
  wallsOf(lv).forEach((w, wall) => {
    if (!w.length) return;
    const h = (w.thickness ?? b.wallThickness) / 2, u = [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length];
    const at = (s: number, d: number): Point => [w.from[0] + u[0] * s - u[1] * d, w.from[1] + u[1] * s + u[0] * d];
    const strip = (s0: number, s1: number): Strip => ({ corners: [at(s0, -h), at(s1, -h), at(s1, h), at(s0, h)], wall });
    const [r0, r1] = w.run ?? [h, h];
    let from = -r0;
    for (const o of (lv.openings ?? []).filter((p) => p.wall === wall).sort((a, z) => a.at - z.at)) {
      if (o.at > from + 1e-6) out.solid.push(strip(from, o.at));
      const door = o.kind === 'door' || o.sill === undefined, leaves = door ? leavesOf(w, o, b.wallThickness) : [];
      (door ? out.doors : out.windows).push({ ...strip(o.at, o.at + o.width), ...(leaves.length && { hung: true }) });
      out.leaves.push(...leaves);
      from = Math.max(from, o.at + o.width);
    }
    if (w.length + r1 > from + 1e-6) out.solid.push(strip(from, w.length + r1));
  });
  return out;
}

/** A fitting's four corners, turned the way it stands. */
export const footprint = ({ at: [x, y], size: [w, d], rot = 0 }: { at: Point; size: [number, number]; rot?: number }): Point[] => {
  const r = (rot * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as Point[]).map(([a, c]) => [x + a * cos - c * sin, y + a * sin + c * cos]);
};
