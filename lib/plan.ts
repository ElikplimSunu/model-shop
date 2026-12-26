// A floor seen from above, as flat shapes in plan metres: what app/components/FloorPlan.tsx draws.
import { circleOf, leavesOf, pointOn, runOf, straights, wallsOf, type Building, type Level, type Point } from './building.ts';

export type Strip = { corners: Point[]; wall: number; hung?: true }; // hung: a door known to swing
export type Plan = { solid: Strip[]; doors: Strip[]; windows: Strip[]; leaves: ReturnType<typeof leavesOf> }; // leaves: only of doors known to swing

/** Every wall cut at its openings, at its own thickness. Ends run on by half a thickness, so corners close as they do in 3D. */
export function planOf(b: Building, lv: Level): Plan {
  const out: Plan = { solid: [], doors: [], windows: [], leaves: [] };
  wallsOf(lv).forEach((w, wall) => {
    if (!w.length) return;
    const h = (w.thickness ?? b.wallThickness) / 2, r = circleOf(w)?.r;
    const strip = (s0: number, s1: number): Strip => {
      const n = r ? straights(w, b.wallThickness, [s0, s1]).length : 1, side = (d: number) => Array.from({ length: n + 1 }, (_, i) => pointOn(w, s0 + ((s1 - s0) * i) / n, d));
      return { corners: [...side(-h), ...side(h).reverse()], wall };
    };
    const [r0, r1] = runOf(w, b.wallThickness);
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
