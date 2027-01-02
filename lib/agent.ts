import { area, extents, outlineOf, problems, wallsOf, type Building } from './building';
import { called } from './find';
import { ends, linesOut, markOf, nameOf, ownWall, toCheck, why } from './edit';
import { inventory } from './furnish';
import { roomDoubts, RULES } from './outlines';
import { roomsOf } from './rooms';
import { chosen } from './surfaces';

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

/** The building with some of its numbers changed, each named by its place in the Numbers box ("levels.0.height"), or why not. So a small change needs no copy of all the rest. */
export function change(b: Building, changes: { at: string; to: number }[]): { b?: Building; issues: string[] } {
  const next = structuredClone(b), issues: string[] = [];
  for (const { at: place, to } of changes) {
    const steps = place.split(/[.[\]]+/).filter(Boolean), last = steps.pop() ?? '';
    const holder = steps.reduce<unknown>((o, k) => (o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined), next);
    if (holder !== null && typeof holder === 'object' && Object.hasOwn(holder, last) && typeof (holder as Record<string, unknown>)[last] === 'number') (holder as Record<string, unknown>)[last] = to;
    else issues.push(`There is no number at "${place.slice(0, 80)}". Levels, walls, openings and corners are counted from 0.`);
  }
  return issues.length ? { issues } : read(JSON.stringify(next));
}

/** Per level, what the page's Measured list shows: area inside the wall centrelines, walls, doors and windows, and the rooms, measured inside the wall faces. */
export const levelFacts = (b: Building) => b.levels.map((lv) => {
  const doors = (lv.openings ?? []).filter((o) => o.kind === 'door' || o.sill === undefined).length;
  return { name: lv.name, height_m: lv.height, area_m2: +area(outlineOf(lv)).toFixed(1), walls: wallsOf(lv).length, doors, windows: (lv.openings?.length ?? 0) - doors,
    rooms: roomsOf(b, lv).map((r) => ({ name: r.name, number: r.number, area_m2: +r.area.toFixed(1) })) };
});

/** What was drawn, in sentences to pass on. It stands last in the answer: a small model left to itself gives the sizes it asked for, not those the rooms got when they were fitted together, and speaks of a link without giving it. */
export const answer = (b: Building, link: string) => `Drawn: ${b.name}. ${levelFacts(b).map((f) => `${f.name}, ${f.area_m2} m² with its walls: ${f.rooms.map((r) => `${r.name} ${r.area_m2} m²`).join(', ')}.`).join(' ')} It opens at ${link}`;

/** How "building" is written, for whoever sends one back. It comes with the numbers and not with every question: it is long too. */
const FORMAT = 'Metres throughout. Each level has name, height (floor to ceiling), outline (exterior wall centrelines, corner by corner), optional walls ([[x, y], [x, y], thickness?] inside walls) and openings ({wall, at, width, height, sill?, kind}: wall counts the outline sides from 0, then the inside walls; at is the distance along that wall; windows have a sill; a door may say how it opens with door (single, double, sliding, folding), hinge (start or end: the jamb nearer that end of the wall) and opens (left or right of the wall, looking from its start), left out when not known; tag is its mark on the drawing), and optional rooms ({name, number?, at: [x, y]}: a label at a point inside each room; the walls make the rooms, so when walls move, keep each label inside its room), and optional curves ({wall, bow}: a wall that is part of a circle, bow metres to the left of the straight line from its start to its end at its middle, negative to the right). An optional roof makes it pitched: {eaves, ridge, overhang?} in metres, eaves and ridge above the ground floor\'s floor, with one of along ("x" or "y": one ridge that way, a gable at each end), hip true (a slope from every wall) or wings true (a ridge and a gable for each wing); without it the roof is flat. Levels stack from the ground up.';

const FIRST = 10; // how many parts to check are named; the rest are counted
const ROOMS = 40; // so many rooms are listed at once; a larger building's are asked for floor by floor

/** What the assistant reads about the Buildings page: the facts the page shows. The numbers it may change come only when asked for: those of a real building are longer
 *  than all the rest of a conversation, and a model that runs on the visitor's own computer has to read every word again. */
export function describe(b: Building, view: { roof: boolean; floors: number }, page: { sample: string | null; fromDrawing: boolean; issues: string[]; objects?: string[] }, ask: { numbers?: boolean; floor?: number } = {}) {
  const e = extents(b), floors = levelFacts(b), all = floors.reduce((n, f) => n + f.rooms.length, 0) <= ROOMS;
  const { accepted: _, ...building } = b; // eslint-disable-line @typescript-eslint/no-unused-vars -- a person's name is no business of the assistant's model
  const own = b.levels.flatMap((lv) => roomsOf(b, lv).map((r) => ({ room: called(r), ...chosen(b, lv, r) }))).filter((s) => Object.keys(s).length > 1), chose = own.length > ROOMS ? [...own.slice(0, ROOMS), `and ${own.length - ROOMS} more rooms`] : own;
  const held = new Map<string, Record<string, number>>(); // how many of what stand in each room
  for (const t of inventory(b)) { const room = t.room ? called(t.room) : 'in no room', has = held.get(room) ?? {}; has[t.name] = (has[t.name] ?? 0) + t.count; held.set(room, has); }
  const doubts = b.levels.flatMap((lv) => roomDoubts(b, lv).map((d) => `${lv.name}: ${d}`));
  return {
    name: b.name,
    outside_m: { width: +e.width.toFixed(2), depth: +e.depth.toFixed(2), height_ground_to_roof_top: +(e.height - e.ground).toFixed(2) },
    levels: floors.map((f, i) => (all || ask.floor === i + 1 ? f : { ...f, rooms: `${f.rooms.length}, not listed here: ask again with floor ${i + 1}` })),
    surfaces: chose.length ? chose : 'none chosen: every room shows what its kind usually has, which the drawing does not say',
    ...(held.size > 0 && { furniture: Object.fromEntries([...held].slice(0, ROOMS)) }),
    ...(page.objects?.length && { your_objects: page.objects.slice(0, ROOMS) }), // models of the visitor's own that can be put into a room; the newest first
    rooms_measured: RULES.faces, // the page can also show them to the middle of the walls
    rooms_to_check: doubts.length > FIRST ? [...doubts.slice(0, FIRST), `and ${doubts.length - FIRST} more`] : doubts,
    view: { roof_on: view.roof, floors_shown: view.floors, floors: b.levels.length },
    sample: page.sample,
    read_from_a_drawing: page.fromDrawing,
    numbers_box_problems: page.issues, // what is wrong with the visitor's own typing; the 3D view keeps the last version that worked
    ...(ask.numbers && { building_format: FORMAT, building }),
  };
}

/** What the page knows of the drawing in its upload panel, as the reader reports it (tools/read_drawing.py). */
export type Reading = {
  stage?: string; place?: number; lines?: boolean; log?: string[]; cost?: number; estimate?: number; done?: boolean; error?: string | null; warning?: string;
  floors?: { name: string; state: string; note: string; doubts?: string[] }[]; left_out?: { name: string; why: string }[]; issues?: string[];
};

export const PRIVATE = { private: true, note: 'This drawing is read on its owner\'s computer alone and is marked as not leaving it, so nothing about it can be read here. Say so.' };
const at = ([x, y]: [number, number]) => [+x.toFixed(2), +y.toFixed(2)];

/** How far the reading in the upload panel is, and what it warns of. Only the visitor can start, go on with or stop one: a cloud model's reading costs money. */
export function progress(r: Reading) {
  if (r.lines === undefined) return { state: 'opening', note: 'The drawing is still being opened, so nothing is known about it yet. Ask again in a moment.' }; // it may be a private one
  if (r.lines) return PRIVATE;
  const floors = r.floors ?? [], failed = floors.filter((f) => f.state === 'failed').length;
  const state = r.done ? (r.error ? 'stopped' : 'finished') : r.stage === 'queued' ? 'waiting in line' : r.stage === 'confirm' ? 'waiting for the visitor to choose floors' : 'reading';
  return {
    state,
    ...(state === 'waiting in line' && { place_in_line: r.place ?? 1 }),
    ...(state === 'reading' && { doing_now: r.log?.at(-1)?.replace(/^\d\d:\d\d:\d\d /, '') ?? 'starting' }),
    floors: floors.map((f) => ({ name: f.name, state: f.state === 'done' ? 'read' : f.state, ...(f.note && { note: f.note }), ...(f.doubts?.length && { not_sure_of: f.doubts }) })),
    spent_usd: r.cost ?? 0,
    ...(r.stage === 'confirm' && !r.done && { cost_to_read_all_usd: r.estimate ?? 0, next_step: 'Only the visitor can start the reading: tick the floors under Open a drawing, then press Read.' }),
    ...(r.done && (r.error || failed) && { next_step: 'Only the visitor can read the rest, with the button under the floors in Open a drawing. What was read is kept.' }),
    warnings: [...(r.warning ? [r.warning] : []), ...(r.error ? [r.error] : []), ...(r.issues ?? []), ...(r.left_out ?? []).map((p) => `${p.name} could not be measured: ${p.why}`)],
  };
}

/** Where a building on screen was read from, and what to look at first: the longest walls, then doors, then windows, floor by floor as the Check list has them. */
export function checks(b: Building, most = FIRST) {
  if (!b.levels.some((lv) => lv.sheet)) return { from_a_drawing: false, note: 'This building was not read from a drawing: its numbers were typed in, so there is no reading to check.' };
  const todo = b.levels.flatMap((lv, level) => toCheck(lv, level).map((p) => {
    const { from, to } = ends(lv, p), m = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return { rank: p.kind === 'wall' ? 0 : lv.openings![p.i].kind === 'window' ? 2 : 1, m, part: { floor: lv.name, what: nameOf(lv, p), length_m: +m.toFixed(2), from: at(from), to: at(to), why: why(lv, p) } };
  })).sort((a, z) => a.rank - z.rank || z.m - a.m);
  return {
    from_a_drawing: true,
    ...(b.source && { read_on: b.source.read, by_ai: b.source.ai }),
    floors: b.levels.map((lv, level) => ({
      name: lv.name, ...(lv.sheet && { page: lv.sheet.page, sheet: lv.sheet.name ?? null }),
      parts: [...Array(wallsOf(lv).length).keys()].filter((i) => markOf(lv, { level, kind: 'wall', i })?.from).length + (lv.openings ?? []).filter((o) => o.from).length,
      to_check: toCheck(lv, level).length, lines_left_out: linesOut(lv, level).length, doors_in_no_wall: (lv.maybe?.length ?? 0) - linesOut(lv, level).length + wallsOf(lv).filter((_, i) => ownWall(lv, i) !== null).length,
    })),
    to_check: todo.length,
    check_first: todo.slice(0, most).map((t) => t.part),
    how_to_check: 'Check, in the panel on the right, lists them all. Picking one shows it on the drawing, where it can be kept, moved or deleted.',
    nothing_to_check_means: 'each part has a second sign in the drawing that it is there, which is no proof',
  };
}
