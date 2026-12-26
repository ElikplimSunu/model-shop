// The rooms of a level, worked out from its walls: what is left of the floor once every wall is cut away.
// Its own file, so lib/building.ts keeps no dependency. The .ts ending lets tools/check_ifc.py run this with plain node.
import { booleanOpDWithPolyTree, ClipType, FillRule, pointInPolygonD, PointInPolygonResult, PolyTreeD, type PolyPathD } from 'clipper2-ts';
import { area, wallsOf, type Building, type Level, type Point } from './building.ts';

/** Measured to the inside faces of the walls, doorways closed. No label inside: name and number are null. */
export type Room = { name: string | null; number: string | null; area: number; outline: Point[]; holes: Point[][] };

const MIN = 0.5; // m2: smaller gaps are ducts and leftovers between walls, not rooms
const path = (pts: Point[]) => pts.map(([x, y]) => ({ x, y }));

export function roomsOf(b: Building, lv: Level): Room[] {
  const walls = wallsOf(lv).filter((w) => w.length > 0).map((w) => { // each wall's body, run on by half its thickness at both ends like the 3D view's
    const h = (w.thickness ?? b.wallThickness) / 2, u = [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length];
    const at = (s: number, d: number): Point => [w.from[0] + u[0] * s - u[1] * d, w.from[1] + u[1] * s + u[0] * d];
    return path([at(-h, -h), at(w.length + h, -h), at(w.length + h, h), at(-h, h)]);
  });
  const left = new PolyTreeD(), found: Room[] = [];
  try {
    booleanOpDWithPolyTree(ClipType.Difference, [path(lv.outline)], walls, left, FillRule.NonZero, 6); // 6 decimals: a thousandth of a millimetre
  } catch { return []; } // corners millions of kilometres out overflow its whole numbers: no rooms, and the page carries on
  const ring = (p: PolyPathD) => (p.poly ?? []).map(({ x, y }): Point => [x, y]);
  const walk = (node: PolyPathD) => {
    for (let i = 0; i < node.count; i++) {
      const p = node.child(i);
      if (!p.isHole) {
        const outline = ring(p), holes = Array.from({ length: p.count }, (_, k) => ring(p.child(k)));
        const m2 = area(outline) - holes.reduce((s, h) => s + area(h), 0);
        const inside = (lv.rooms ?? []).filter(({ at: [x, y] }) => pointInPolygonD({ x, y }, path(outline), 6) !== PointInPolygonResult.IsOutside
          && !holes.some((h) => pointInPolygonD({ x, y }, path(h), 6) === PointInPolygonResult.IsInside));
        const join = (all: (string | undefined)[]) => all.filter(Boolean).join(' + ') || null; // two labels in one space: open plan, or a wall is missing
        if (m2 >= MIN) found.push({ name: join(inside.map((r) => r.name)), number: join(inside.map((r) => r.number)), area: m2, outline, holes });
      }
      walk(p);
    }
  };
  walk(left);
  const order = (r: Room) => r.number ?? r.name ?? '\uffff'; // by number, then name, those without a label last, biggest first
  return found.sort((a, z) => order(a).localeCompare(order(z), 'en', { numeric: true }) || z.area - a.area);
}

/** The building with each level's rooms worked out, for tools/to_ifc.py: the rule for a room lives only here. */
export const withRooms = (b: Building) => ({ ...b, levels: b.levels.map((lv) => ({ ...lv, spaces: roomsOf(b, lv) })) });
