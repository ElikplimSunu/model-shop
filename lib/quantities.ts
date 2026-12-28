// Everything that can be counted and measured in a building, as tables for a spreadsheet. Each table's rule stands in RULES_OF.
import { onPaper, area, outlineOf, pointOn, roofOf, wallsOf, type Building, type Level, type Mark, type Opening, type Point } from './building.ts';
import { doubtOf } from './outlines.ts';
import { roomsOf } from './rooms.ts';
import { called } from './find.ts';
import { inventory } from './furnish.ts';
import { coverings, FINISHES, SIDES } from './surfaces.ts';
import type { Cell, Table } from './xlsx.ts';

const len = (r: Point[]) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
const r3 = (v: number) => +v.toFixed(3);
const mm = (m: number) => Math.round(m * 1000);
const isDoor = (o: Opening) => o.kind === 'door' || (o.kind === undefined && o.sill === undefined);
const HOW = (m?: Partial<Mark>) => !m?.from ? 'Typed in' : m.from === 'you' ? 'Drawn by a person' : `${m.from === 'ai' ? 'Read by AI' : m.from === 'tag' ? 'Placed from its tag' : 'Read from the lines'}${m.checked ? ', checked by a person' : m.sure ? '' : ', to check'}`;
const UP = (o: Opening) => (o.assumed === 'height' ? ', height assumed' : o.assumed ? ', sill height assumed' : '');

/** Where on which sheet a point of a floor was drawn, in millimetres from the paper's left and top edge. */
const place = (lv: Level, p: Point): Cell[] => (lv.sheet ? [lv.sheet.page, lv.sheet.name ?? null, ...onPaper(lv.sheet, p)] : [null, null, null, null]);
const PLACE = ['PDF page', 'Sheet', 'From the left of the sheet, mm', 'From the top of the sheet, mm'], WIDE = [8, 10, 14, 14];

export const RULES_OF: [string, string][] = [
  ['Floors', 'Area to the middle of the outside walls. Room area is the sum of the rooms, inside their walls. Height is floor to ceiling.'],
  ['Roof', 'Each slope measured along the slope, out to the edge of its overhang. The gable walls between the ceiling and the roof are not in the Walls table.'],
  ['Rooms', 'Area and edge along the inside faces of the walls, doorways counted as closed. Volume is area times the height to the ceiling. Columns, ducts and fittings are not taken off.'],
  ['Wall types', 'Walls of one thickness, outside and inside apart, curved ones too. Sums of the Walls table.'],
  ['Walls', 'Length along the middle of the wall. Outside walls run from corner to corner; an inside wall runs as it was drawn, and a curved one is measured along its curve. Where two walls meet, the corner is in both. Full area is one side: length times the height to the ceiling. Net area is without doors and windows. Volume is net area times thickness.'],
  ['Surfaces', 'What each room has on its floor, walls and ceiling, as chosen on the page. Assumed means that nobody chose it: it is what rooms of that kind usually have, and the drawing does not say. Walls are measured to the ceiling, without doors and windows; skirtings and the sides of openings are not in it, and nothing is added for waste.'],
  ['Furniture', 'Furniture and fittings, counted by what they are, their size and the room their middle is in. Stairs are not in it.'],
  ['Doors, Windows', 'Width and height of the opening in the wall, not of the leaf or the glass.'],
  ['Where it was drawn', 'The middle of the wall, door or window, or a point inside the room, measured on the paper of the PDF page.'],
];

export function tablesOf(b: Building): Table[] {
  type Row = Cell[];
  const floors: Row[] = [], rooms: Row[] = [], walls: Row[] = [], doors: Row[] = [], windows: Row[] = [];
  const types = new Map<string, { side: string; t: number; n: number; length: number; full: number; net: number; volume: number }>();
  for (const lv of b.levels) {
    const list = roomsOf(b, lv), all = wallsOf(lv), openings = lv.openings ?? [];
    floors.push([lv.name, r3(area(outlineOf(lv))), r3(list.reduce((s, r) => s + r.area, 0)), list.length, lv.height, lv.assumed ? 'yes' : null, lv.sheet?.page ?? null, lv.sheet?.name ?? null]);
    for (const r of list) rooms.push([lv.name, r.number, r.name, r3(r.area), r3([r.outline, ...r.holes].reduce((s, h) => s + len(h), 0)), lv.height, r3(r.area * lv.height), doubtOf(b, lv, r), ...place(lv, r.at)]);
    all.forEach((w, i) => {
      const t = w.thickness ?? b.wallThickness, side = w.exterior ? 'Outside' : 'Inside', full = w.length * lv.height, holes = openings.filter((o) => o.wall === i).reduce((s, o) => s + o.width * o.height, 0), net = full - holes;
      walls.push([lv.name, i + 1, side, mm(t), r3(w.length), r3(full), r3(holes), r3(net), r3(net * t), HOW(w.mark), ...place(lv, pointOn(w, w.length / 2))]);
      const kind = w.bow ? `${side}, curved` : side, k = `${kind} ${mm(t)}`, sum = types.get(k) ?? { side: kind, t: mm(t), n: 0, length: 0, full: 0, net: 0, volume: 0 };
      types.set(k, { ...sum, n: sum.n + 1, length: sum.length + w.length, full: sum.full + full, net: sum.net + net, volume: sum.volume + net * t });
    });
    for (const o of openings) {
      const w = all[o.wall], at = pointOn(w, o.at + o.width / 2), side = w.exterior ? 'Outside' : 'Inside';
      if (isDoor(o)) doors.push([lv.name, o.tag ?? null, side, mm(o.width), mm(o.height), r3(o.width * o.height), o.door ?? null, o.wall + 1, HOW(o) + UP(o), ...place(lv, at)]);
      else windows.push([lv.name, o.tag ?? null, side, mm(o.width), mm(o.height), mm(o.sill ?? 0), r3(o.width * o.height), o.wall + 1, HOW(o) + UP(o), ...place(lv, at)]);
    }
  }
  const things = inventory(b).map((t): Row => [b.levels[t.level].name, t.room ? called(t.room) : null, t.name, ...t.size.map(mm), t.count]);
  const SIDE = { floor: 'Floor', wall: 'Walls', ceiling: 'Ceiling' }, laid = coverings(b), sorts = new Map<string, { area: number; assumed: number; rooms: number }>();
  const surfaces = laid.map(({ level, room, side, look, area: a }): Row => [b.levels[level].name, called(room), SIDE[side], look.is ? FINISHES[side][look.is] : 'Not known', look.is && look.by === 'assumed' ? 'yes' : null, r3(a)]);
  for (const side of SIDES) for (const { look, area: a } of laid.filter((c) => c.side === side)) {
    const k = `${SIDE[side]}|${look.is ? FINISHES[side][look.is] : 'Not known'}`, s = sorts.get(k) ?? { area: 0, assumed: 0, rooms: 0 };
    sorts.set(k, { area: s.area + a, assumed: s.assumed + (look.is && look.by === 'assumed' ? a : 0), rooms: s.rooms + 1 });
  }
  const covers = [...sorts].map(([k, s]): Row => [...k.split('|'), s.rooms, r3(s.area), r3(s.assumed)]);
  const sum = (rows: Row[], i: number) => ({ sum: r3(rows.reduce((s, r) => s + (r[i] as number), 0)) });
  const kinds = [...types.values()].sort((a, z) => z.side.localeCompare(a.side) || z.t - a.t).map((k): Row => [k.side, k.t, k.n, r3(k.length), r3(k.full), r3(k.net), r3(k.volume)]);
  const total = (rows: Row[], width: number, ...cols: number[]): Cell[] => Array.from({ length: width }, (_, i) => (i === 0 ? 'Total' : cols.includes(i) ? sum(rows, i) : null));
  const roof = roofOf(b)?.slopes.map((s, i): Row => [`Slope ${i + 1}`, +((Math.acos(area(s.outline) / s.area) * 180) / Math.PI).toFixed(1), r3(area(s.outline)), r3(s.area)]);
  const from = b.source ? `Read on ${b.source.read} by Model Shop ${b.source.app}, ${b.source.ai ? 'with an AI model' : 'with no AI'}, from the ${b.source.type ?? 'PDF'} with SHA-256 ${b.source.file}.` : 'Built from typed measurements, not read from a drawing.';
  return [
    { name: 'About', widths: [24, 100], rows: [['Building', b.name], ['Where it comes from', from], ['Units', 'Metres, square metres and cubic metres. Thicknesses, widths, heights and sills are in millimetres.'], [null, null], ...RULES_OF.filter(([k]) => (roof || k !== 'Roof') && (things.length || k !== 'Furniture')).map(([k, v]): Row => [k, v])] },
    ...(roof ? [{ name: 'Roof', widths: [28, 12, 14, 12], head: ['Part', 'Pitch, degrees', 'Area on plan, m²', 'Area, m²'], rows: roof, total: total(roof, 4, 2, 3) }] : []),
    { name: 'Floors', widths: [28, 12, 12, 10, 10, 15, 8, 10], head: ['Floor', 'Area, m²', 'Room area, m²', 'Rooms', 'Height, m', 'Height assumed', 'PDF page', 'Sheet'], rows: floors, total: total(floors, 8, 1, 2, 3) },
    { name: 'Rooms', widths: [28, 10, 24, 10, 10, 10, 11, 30, ...WIDE], head: ['Floor', 'Number', 'Name', 'Area, m²', 'Edge, m', 'Height, m', 'Volume, m³', 'To check', ...PLACE], rows: rooms, total: total(rooms, 12, 3, 6) },
    { name: 'Surfaces', widths: [12, 24, 10, 12, 18], head: ['Side', 'Surface', 'Rooms', 'Area, m²', 'Of it assumed, m²'], rows: covers, total: total(covers, 5, 3, 4) },
    { name: 'Surfaces by room', widths: [28, 30, 10, 24, 10, 12], head: ['Floor', 'Room', 'Side', 'Surface', 'Assumed', 'Area, m²'], rows: surfaces, total: total(surfaces, 6, 5) },
    { name: 'Wall types', widths: [12, 14, 10, 12, 14, 14, 12], head: ['Side', 'Thickness, mm', 'Walls', 'Length, m', 'Full area, m²', 'Net area, m²', 'Volume, m³'], rows: kinds, total: total(kinds, 7, 2, 3, 4, 5, 6) },
    { name: 'Walls', widths: [28, 8, 10, 12, 10, 12, 14, 12, 12, 34, ...WIDE], head: ['Floor', 'Wall', 'Side', 'Thickness, mm', 'Length, m', 'Full area, m²', 'Doors and windows, m²', 'Net area, m²', 'Volume, m³', 'How it was found', ...PLACE], rows: walls, total: total(walls, 14, 4, 5, 6, 7, 8) },
    { name: 'Doors', widths: [28, 8, 10, 10, 10, 10, 10, 8, 34, ...WIDE], head: ['Floor', 'Tag', 'Wall side', 'Width, mm', 'Height, mm', 'Area, m²', 'Opens', 'In wall', 'How it was found', ...PLACE], rows: doors, total: total(doors, 13, 5) },
    { name: 'Windows', widths: [28, 8, 10, 10, 10, 10, 10, 8, 34, ...WIDE], head: ['Floor', 'Tag', 'Wall side', 'Width, mm', 'Height, mm', 'Sill, mm', 'Area, m²', 'In wall', 'How it was found', ...PLACE], rows: windows, total: total(windows, 13, 6) },
    ...(things.length ? [{ name: 'Furniture', widths: [28, 30, 24, 12, 12, 12, 10], head: ['Floor', 'Room', 'Thing', 'Width, mm', 'Depth, mm', 'Height, mm', 'Count'], rows: things, total: total(things, 7, 6) }] : []),
  ];
}
