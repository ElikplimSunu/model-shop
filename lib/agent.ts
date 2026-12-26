import { area, extents, problems, SAMPLES, wallsOf, type Building } from './building';
import { roomDoubts, RULES } from './outlines';
import { roomsOf } from './rooms';

/** Read the Numbers box (or anything the assistant sends): the building, or everything wrong with it. */
export function read(text: string): { b?: Building; issues: string[] } {
  try {
    const b = JSON.parse(text) as Building;
    const issues = problems(b);
    return issues.length ? { issues } : { b, issues };
  } catch (e) {
    return { issues: [`These numbers could not be read: ${e instanceof Error ? e.message : 'unknown error'}`] };
  }
}

/** Per level, what the page's Measured list shows: area inside the wall centrelines, walls, doors and windows, and the rooms, measured inside the wall faces. */
export const levelFacts = (b: Building) => b.levels.map((lv) => {
  const doors = (lv.openings ?? []).filter((o) => o.kind === 'door' || o.sill === undefined).length;
  return { name: lv.name, height_m: lv.height, area_m2: +area(lv.outline).toFixed(1), walls: wallsOf(lv).length, doors, windows: (lv.openings?.length ?? 0) - doors,
    rooms: roomsOf(b, lv).map((r) => ({ name: r.name, number: r.number, area_m2: +r.area.toFixed(1) })) };
});

/** What the assistant reads about the Buildings page: the numbers it may change and the facts the page shows. */
export function describe(b: Building, view: { roof: boolean; floors: number }, page: { sample: string | null; fromDrawing: boolean; issues: string[] }) {
  const e = extents(b);
  const { accepted: _, ...building } = b; // eslint-disable-line @typescript-eslint/no-unused-vars -- a person's name is no business of the assistant's model
  return {
    building,
    levels: levelFacts(b),
    rooms_measured: RULES.faces, // the page can also show them to the middle of the walls
    rooms_to_check: b.levels.flatMap((lv) => roomDoubts(b, lv).map((d) => `${lv.name}: ${d}`)),
    outside_m: { width: +e.width.toFixed(2), depth: +e.depth.toFixed(2), height_ground_to_roof_top: +(e.height - e.ground).toFixed(2) },
    view: { roof_on: view.roof, floors_shown: view.floors, floors: b.levels.length },
    sample: page.sample,
    read_from_a_drawing: page.fromDrawing,
    numbers_box_problems: page.issues, // what is wrong with the visitor's own typing; the 3D view keeps the last version that worked
    samples: SAMPLES.map((s) => s.name),
  };
}
