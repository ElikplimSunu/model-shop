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
 * One floor's rooms as a DXF drawing in metres, for CAD and space software. The version of AutoCAD 2000, the oldest one that can say its
 * unit: Revit takes a drawing that says none for inches. Layers: ROOM-OUTLINE (closed lines), ROOM-HOLE (what stands inside a room and is
 * not part of it), ROOM-NUMBER, ROOM-NAME, ROOM-AREA (text).
 */
export function toDxf(b: Building, lv: Level, rule: Rule) {
  type Codes = (number | string)[]; // code, value, code, value: a DXF is nothing else
  const LAYERS = ['0', 'ROOM-OUTLINE', 'ROOM-HOLE', 'ROOM-NUMBER', 'ROOM-NAME', 'ROOM-AREA'];
  // plain ASCII: other letters go in as \U+00E9; a line break inside a name would end the text and break the file
  const ascii = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
  let last = 0x40; // every part has a number of its own; those below stand for the parts that every drawing has
  const next = () => (last++).toString(16).toUpperCase();
  const MODEL = '17', PAPER = '1B', GROUPS = 'C', LAYOUTS = 'D', STYLES = '10';

  const table = (name: string, handle: string, rows: Codes[], more: Codes = []): Codes => [0, 'TABLE', 2, name, 5, handle, 330, 0, 100, 'AcDbSymbolTable', 70, rows.length, ...more, ...rows.flat(), 0, 'ENDTAB'];
  const row = (kind: string, of: string, sort: string, handle: string, name: string, ...more: Codes): Codes => [0, kind, kind === 'DIMSTYLE' ? 105 : 5, handle, 330, of, 100, 'AcDbSymbolTableRecord', 100, `AcDb${sort}TableRecord`, 2, name, ...more];
  const lineType = (handle: string, name: string) => row('LTYPE', '2', 'Linetype', handle, name, 70, 0, 3, '', 72, 65, 73, 0, 40, 0);
  const block = (of: string, name: string, open: string, close: string): Codes => [
    0, 'BLOCK', 5, open, 330, of, 100, 'AcDbEntity', 8, 0, 100, 'AcDbBlockBegin', 2, name, 70, 0, 10, 0, 20, 0, 30, 0, 3, name, 1, '',
    0, 'ENDBLK', 5, close, 330, of, 100, 'AcDbEntity', 8, 0, 100, 'AcDbBlockEnd'];
  const layout = (handle: string, name: string, space: string, order: number): Codes => [
    0, 'LAYOUT', 5, handle, 330, LAYOUTS, 100, 'AcDbPlotSettings', 1, '', 4, 'A3', 6, '', 40, 7.5, 41, 20, 42, 7.5, 43, 20, 44, 420, 45, 297, 46, 0, 47, 0, 48, 0, 49, 0, 140, 0, 141, 0, 142, 1, 143, 1,
    70, order ? 0 : 1024, 72, 1, 73, 0, 74, 5, 7, '', 75, 16, 147, 1, 148, 0, 149, 0,
    100, 'AcDbLayout', 1, name, 70, 1, 71, order, 10, 0, 20, 0, 11, 420, 21, 297, 12, 0, 22, 0, 32, 0, 14, 0, 24, 0, 34, 0, 15, 420, 25, 297, 35, 0, 146, 0, 13, 0, 23, 0, 33, 0, 16, 1, 26, 0, 36, 0, 17, 0, 27, 1, 37, 0, 76, 1, 330, space];
  const dictionary = (handle: string, of: string, held: [string, string][]): Codes => [0, 'DICTIONARY', 5, handle, 330, of, 100, 'AcDbDictionary', 281, 1, ...held.flatMap(([name, h]) => [3, name, 350, h])];

  const drawn = (kind: string, layer: string, sort: string, ...more: Codes): Codes => [0, kind, 5, next(), 330, MODEL, 100, 'AcDbEntity', 8, layer, 100, `AcDb${sort}`, ...more];
  const ring = (layer: string, pts: Point[]) => drawn('LWPOLYLINE', layer, 'Polyline', 90, pts.length, 70, 1, 43, 0, ...pts.flatMap(([x, y]) => [10, n(x), 20, n(y)]));
  const text = (layer: string, [x, y]: Point, up: number, s: string | null) => (s ? drawn('TEXT', layer, 'Text', 10, n(x), 20, n(y + up), 30, 0, 40, 0.2, 1, ascii(s), 72, 1, 11, n(x), 21, n(y + up), 31, 0, 100, 'AcDbText') : []); // 0.2 m high, centred
  const rooms = roomsOf(b, lv, rule);
  const entities = rooms.flatMap((r) => [...ring('ROOM-OUTLINE', r.outline), ...r.holes.flatMap((h) => ring('ROOM-HOLE', h)),
    ...text('ROOM-NAME', r.at, 0.3, r.name), ...text('ROOM-NUMBER', r.at, 0, r.number), ...text('ROOM-AREA', r.at, -0.3, `${r.area.toFixed(2)} m2`)]);
  const [xs, ys] = [0, 1].map((k) => lv.outline.map((p) => p[k]));
  const [x0, x1, y0, y1] = [Math.min(...xs) - 1, Math.max(...xs) + 1, Math.min(...ys) - 1, Math.max(...ys) + 1];
  const tables = [
    table('VPORT', '8', [row('VPORT', '8', 'Viewport', '23', '*Active', 70, 0, 10, 0, 20, 0, 11, 1, 21, 1, 12, n((x0 + x1) / 2), 22, n((y0 + y1) / 2), 13, 0, 23, 0, 14, 0.5, 24, 0.5, 15, 0.5, 25, 0.5, 16, 0, 26, 0, 36, 1, 17, 0, 27, 0, 37, 0,
      40, n(Math.max(y1 - y0, (x1 - x0) / 1.34)), 41, 1.34, 42, 50, 43, 0, 44, 0, 50, 0, 51, 0, 71, 0, 72, 1000, 73, 1, 74, 3, 75, 0, 76, 0, 77, 0, 78, 0)]), // opens with the whole floor in view
    table('LTYPE', '2', [lineType('24', 'ByBlock'), lineType('25', 'ByLayer'), lineType('26', 'Continuous')]),
    table('LAYER', '1', LAYERS.map((l, i) => row('LAYER', '1', 'Layer', (0x30 + i).toString(16).toUpperCase(), l, 70, 0, 62, i < 2 ? 7 : i, 6, 'Continuous'))),
    table('STYLE', '5', [row('STYLE', '5', 'TextStyle', '29', 'Standard', 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 0.2, 3, 'txt', 4, '')]),
    table('VIEW', '7', []), table('UCS', '6', []),
    table('APPID', '3', [row('APPID', '3', 'RegApp', '2A', 'ACAD', 70, 0)]),
    table('DIMSTYLE', '4', [row('DIMSTYLE', '4', 'DimStyle', '2B', 'Standard', 70, 0)], [100, 'AcDbDimStyleTable']),
    table('BLOCK_RECORD', '9', [row('BLOCK_RECORD', '9', 'Block', MODEL, '*Model_Space', 340, '1A'), row('BLOCK_RECORD', '9', 'Block', PAPER, '*Paper_Space', 340, '1E')]),
  ];
  const section = (name: string, what: Codes): Codes => [0, 'SECTION', 2, name, ...what, 0, 'ENDSEC'];
  const file = [
    999, ascii(`${b.name}, ${lv.name}. Units: metres. Rooms measured ${RULES[rule]}.`),
    ...section('HEADER', [9, '$ACADVER', 1, 'AC1015', 9, '$DWGCODEPAGE', 3, 'ANSI_1252', 9, '$INSUNITS', 70, 6, 9, '$MEASUREMENT', 70, 1, // metres, metric
      9, '$EXTMIN', 10, n(x0), 20, n(y0), 30, 0, 9, '$EXTMAX', 10, n(x1), 20, n(y1), 30, 0, 9, '$HANDSEED', 5, last.toString(16).toUpperCase()]),
    ...section('CLASSES', [0, 'CLASS', 1, 'LAYOUT', 2, 'AcDbLayout', 3, 'ObjectDBX Classes', 90, 0, 280, 0, 281, 0]),
    ...section('TABLES', tables.flat()),
    ...section('BLOCKS', [...block(MODEL, '*Model_Space', '18', '19'), ...block(PAPER, '*Paper_Space', '1C', '1D')]),
    ...section('ENTITIES', entities),
    ...section('OBJECTS', [
      ...dictionary('A', '0', [['ACAD_GROUP', GROUPS], ['ACAD_LAYOUT', LAYOUTS], ['ACAD_MLINESTYLE', STYLES]]), ...dictionary(GROUPS, 'A', []), ...dictionary(LAYOUTS, 'A', [['Model', '1A'], ['Layout1', '1E']]), ...dictionary(STYLES, 'A', [['Standard', '22']]),
      ...layout('1A', 'Model', MODEL, 0), ...layout('1E', 'Layout1', PAPER, 1),
      0, 'MLINESTYLE', 5, '22', 330, STYLES, 100, 'AcDbMlineStyle', 2, 'Standard', 70, 0, 3, '', 62, 256, 51, 90, 52, 90, 71, 2, 49, 0.5, 62, 256, 6, 'BYLAYER', 49, -0.5, 62, 256, 6, 'BYLAYER']),
    0, 'EOF', '',
  ];
  return file.join('\n');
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
