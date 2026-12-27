// A floor's rooms as files for other programs, and the list of rooms to look at before using them.
import { type Building, type Level, type Point } from './building.ts';
import { roomsOf, type Room, type Rule } from './rooms.ts';

export const RULES: Record<Rule, string> = { faces: 'to the inside faces of the walls', centres: 'to the middle of the walls' };

/** Where a point is: between which grid lines, or how far from the corner the numbers start at. */
function place(b: Building, [x, y]: Point) {
  const between = (axis: 'x' | 'y', v: number) => {
    const g = (b.grids ?? []).filter((l) => Number.isFinite(l[axis])).sort((p, q) => p[axis]! - q[axis]!);
    const i = g.findIndex((l) => l[axis]! > v);
    return i > 0 ? `${g[i - 1].name} and ${g[i].name}` : null;
  };
  const [ax, ay] = [between('x', x), between('y', y)];
  return ax && ay ? `between ${ax}, ${ay}` : `${x.toFixed(1)} m across, ${y.toFixed(1)} m up`;
}

/** Why one room needs a look, in plain words with its place, or null. On a floor with no labels at all, that is said once for the floor. */
export function doubtOf(b: Building, lv: Level, r: Room): string | null {
  if (!lv.rooms?.length) return null;
  const where = place(b, r.at);
  if (r.labels > 1) return `${r.name ?? r.number}: ${r.labels} labels in one space, ${where}. An open plan, or a wall is missing.`;
  if (!r.labels) return `A space of ${r.area.toFixed(1)} m² has no name, ${where}.`;
  // a building without room numbers is not told so room by room
  return !r.number && b.levels.some((l) => l.rooms?.some((x) => x.number)) ? `${r.name} has no number, ${where}.` : null;
}

/** What to check before the rooms are used. Empty: every space has one name, and a number if the building uses numbers. */
export function roomDoubts(b: Building, lv: Level): string[] {
  const rooms = roomsOf(b, lv), labels = lv.rooms ?? [];
  if (!labels.length) return rooms.length ? ['No room has a name here.'] : [];
  const out = rooms.flatMap((r) => doubtOf(b, lv, r) ?? []);
  const lost = labels.length - rooms.reduce((s, r) => s + r.labels, 0);
  if (lost > 0) out.push(`${lost === 1 ? '1 label is' : `${lost} labels are`} not inside any room: on a wall, or in a gap under half a square metre.`);
  return out;
}

const n = (v: number) => String(+v.toFixed(6)); // a thousandth of a millimetre

/**
 * One floor's rooms as a DXF drawing in metres, for CAD and space software. The oldest common version (R12): every program reads it.
 * Layers: ROOM-OUTLINE (closed lines), ROOM-HOLE (what stands inside a room and is not part of it), ROOM-NUMBER, ROOM-NAME, ROOM-AREA (text).
 */
export function toDxf(b: Building, lv: Level, rule: Rule) {
  const LAYERS = { 'ROOM-OUTLINE': 7, 'ROOM-HOLE': 30, 'ROOM-NUMBER': 92, 'ROOM-NAME': 7, 'ROOM-AREA': 150 }; // each with a colour of AutoCAD's list that can be read on black and on white
  // R12 text is plain ASCII: other letters go in as \U+00E9; a line break inside a name would end the text and break the file
  const ascii = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
  const ring = (layer: string, pts: Point[]) => [0, 'POLYLINE', 8, layer, 66, 1, 70, 1, 10, 0, 20, 0, 30, 0, ...pts.flatMap(([x, y]) => [0, 'VERTEX', 8, layer, 10, n(x), 20, n(y), 30, 0]), 0, 'SEQEND', 8, layer];
  const text = (layer: string, [x, y]: Point, up: number, s: string | null) => (s ? [0, 'TEXT', 8, layer, 10, n(x), 20, n(y + up), 30, 0, 40, 0.2, 1, ascii(s), 72, 1, 11, n(x), 21, n(y + up), 31, 0] : []); // 0.2 m high, centred
  const rooms = roomsOf(b, lv, rule);
  return [
    999, ascii(`${b.name}, ${lv.name}. Units: metres. Rooms measured ${RULES[rule]}.`),
    0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 6, 0, 'ENDSEC', // 6: metres. The variable is younger than R12, but without it Revit takes the numbers for inches
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, Object.keys(LAYERS).length, ...Object.entries(LAYERS).flatMap(([l, colour]) => [0, 'LAYER', 2, l, 70, 0, 62, colour, 6, 'CONTINUOUS']), 0, 'ENDTAB', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES',
    ...rooms.flatMap((r) => [...ring('ROOM-OUTLINE', r.outline), ...r.holes.flatMap((h) => ring('ROOM-HOLE', h)),
      ...text('ROOM-NAME', r.at, 0.3, r.name), ...text('ROOM-NUMBER', r.at, 0, r.number), ...text('ROOM-AREA', r.at, -0.3, `${r.area.toFixed(2)} m2`)]),
    0, 'ENDSEC', 0, 'EOF', '',
  ].join('\n');
}

/** One floor's rooms as GeoJSON. The coordinates are metres from the building's own corner, not longitude and latitude, and the file says so. */
export function toGeoJson(b: Building, lv: Level, rule: Rule) {
  const ring = (pts: Point[]) => [...pts, pts[0]].map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)]);
  return JSON.stringify({
    type: 'FeatureCollection', name: `${b.name}, ${lv.name}`, units: 'metres', origin: 'the building\'s own corner, so positions are metres and not longitude and latitude', rooms_measured: RULES[rule],
    features: roomsOf(b, lv, rule).map((r) => ({
      type: 'Feature', properties: { number: r.number, name: r.name, area_m2: +r.area.toFixed(3), level: lv.name },
      geometry: { type: 'Polygon', coordinates: [ring(r.outline), ...r.holes.map(ring)] },
    })),
  }, null, 1);
}
