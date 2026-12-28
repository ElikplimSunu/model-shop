// What the floors, walls and ceilings of a building look like. A plan seldom says so, and the app must not pretend to know: until somebody
// chooses, a room has what rooms of its kind usually have, and that is called assumed wherever it is shown. Only what was chosen is kept.
import { pointOn, wallsOf, type Building, type Level, type Point } from './building.ts';
import { holds, net, roomsOf, shapes, type Room, type Shape } from './rooms.ts';
import { called } from './find.ts';
import { wells } from './walk.ts';
import { FillRule } from 'clipper2-ts';

export type Side = 'floor' | 'wall' | 'ceiling';
export type Finish = { floor?: string; wall?: string; ceiling?: string };
export const SIDES: Side[] = ['floor', 'wall', 'ceiling'];

/** What there is to choose from. The names are what people read; app/components/Surfaces.tsx draws them. */
export const FINISHES: Record<Side, Record<string, string>> = {
  floor: { oak: 'Oak boards', walnut: 'Dark wood boards', carpet: 'Carpet, grey', carpetblue: 'Carpet, blue', vinyl: 'Vinyl, light grey', tiles: 'Tiles, light', slate: 'Stone tiles, dark', terrazzo: 'Terrazzo', concrete: 'Concrete' },
  wall: { white: 'Paint, white', cream: 'Paint, cream', grey: 'Paint, grey', green: 'Paint, green', blue: 'Paint, blue', clay: 'Paint, clay red', tiles: 'Tiles, white', brick: 'Brick', panel: 'Wood panels', concrete: 'Concrete' },
  ceiling: { plaster: 'Plaster, white', grid: 'Ceiling tiles', boards: 'Wood boards', concrete: 'Concrete' },
};

/** Kinds of room, by what they are called on the drawing. The first that fits counts: a bathroom is not a bedroom, and a store room in an office is a store. */
const KINDS: { kind: string; name: string; says: RegExp; usual: Required<Finish> }[] = [
  { kind: 'wet', name: 'toilets and bathrooms', says: /\b(wc|w\.c\.?|toilets?|lavator(y|ies)|bath(room)?s?|showers?|en-?suite|wash(room)?s?|powder|rest ?rooms?|changing|urinals?|cleaners?|janitor|laundry)\b/i, usual: { floor: 'tiles', wall: 'tiles', ceiling: 'plaster' } },
  { kind: 'back', name: 'stores and plant rooms', says: /\b(stores?|storage|plant|mech(anical)?|elec(trical)?|servers?|garage|boiler|risers?|ducts?|utility|archives?|comms|switch|meter|refuse|bins?|pump)\b/i, usual: { floor: 'concrete', wall: 'white', ceiling: 'concrete' } },
  { kind: 'stairs', name: 'stairs and lifts', says: /\b(stairs?|staircase|stairwell|lifts?|elevators?)\b/i, usual: { floor: 'concrete', wall: 'white', ceiling: 'plaster' } },
  { kind: 'kitchen', name: 'kitchens', says: /\b(kitchens?|kitchenette|pantry|tea ?(point|room)|scullery|canteen|servery)\b/i, usual: { floor: 'tiles', wall: 'white', ceiling: 'plaster' } },
  { kind: 'care', name: 'treatment rooms', says: /\b(consult(ing|ation)?|exam(ination)?|treatment|clinic|wards?|lab(oratory)?|nurses?|pharmacy|dental|surgery|x-?ray|theatre|recovery|therapy|sterile)\b/i, usual: { floor: 'vinyl', wall: 'white', ceiling: 'grid' } },
  { kind: 'home', name: 'living rooms and bedrooms', says: /\b((bed|living|sitting|dining|family|dressing|sun)[ -]?rooms?|master|lounge|parlou?r|study|nursery|den|closet|wardrobe)\b/i, usual: { floor: 'oak', wall: 'white', ceiling: 'plaster' } },
  { kind: 'work', name: 'offices and meeting rooms', says: /\b(offices?|meeting|conference|board ?room|open plan|work(room|space|shop)?|class ?rooms?|seminar|training|library|staff|interview|admin)\b/i, usual: { floor: 'carpet', wall: 'white', ceiling: 'grid' } },
  { kind: 'way', name: 'halls and corridors', says: /\b(corridors?|halls?|hallway|lobby|lobbies|entrance|entry|foyer|passage|circulation|vestibule|landing|waiting|reception|atrium|porch)\b/i, usual: { floor: 'tiles', wall: 'white', ceiling: 'plaster' } },
];
export type Sort = { kind: string; name: string; usual?: Required<Finish> };
const REST: Sort = { kind: 'rest', name: 'other rooms' }; // nothing is assumed about them: they stay as plain as the drawing

/** What sort of room this is. */
export const sortOf = (r: Pick<Room, 'name'>): Sort => (r.name && KINDS.find((k) => k.says.test(r.name!))) || REST;

export type Look = { is: string | null; by: 'room' | 'kind' | 'assumed' }; // null: nothing is known or assumed
const real = (side: Side, v: string | undefined) => (v !== undefined && Object.hasOwn(FINISHES[side], v) ? v : undefined); // one that this version does not know is left as it is, and not shown
/** What a room has on its floor, its walls and its ceiling, and who says so. */
export function finishOf(b: Building, lv: Level, room: Room): Record<Side, Look> {
  const own = lv.finishes?.find((f) => holds(room, f.at)), sort = sortOf(room), all = b.finishes?.[sort.kind];
  const one = (side: Side): Look => {
    const a = real(side, own?.[side]), z = real(side, all?.[side]);
    return a ? { is: a, by: 'room' } : z ? { is: z, by: 'kind' } : { is: side === 'wall' && b.colors?.inside ? null : sort.usual?.[side] ?? null, by: 'assumed' }; // where the drawings name the colour of the walls, nothing is assumed over it
  };
  return { floor: one('floor'), wall: one('wall'), ceiling: one('ceiling') };
}
export const nameFor = (side: Side, { is, by }: Look) => (is ? `${FINISHES[side][is]}${by === 'assumed' ? ' (assumed)' : ''}` : 'Not known');

const bare = <T extends Finish>(f: T, side: Side): T => { const rest = { ...f }; delete rest[side]; return rest; };
const put = (lv: Level, list: NonNullable<Level['finishes']>): Level => { const next = { ...lv, finishes: list }; if (!list.length) delete (next as Level).finishes; return next; };
const some = (f?: Finish) => !!f && SIDES.some((s) => f[s]);
/** The building with another surface: in this room, or in all rooms of its kind (`all`), those that had one of their own too. No value: back to what is assumed. */
export function setFinish(b: Building, level: number, room: Room, side: Side, value: string | null, all = false): Building {
  const { kind } = sortOf(room), next = { ...b };
  if (!all) next.levels = b.levels.map((lv, l) => {
    if (l !== level) return lv;
    const own = lv.finishes?.find((f) => holds(room, f.at)), rest = (lv.finishes ?? []).filter((f) => f !== own), now = { ...bare(own ?? { at: room.at }, side), ...(value && { [side]: value }) };
    return put(lv, some(now) ? [...rest, now] : rest);
  });
  else {
    const kinds = { ...b.finishes, [kind]: { ...bare(b.finishes?.[kind] ?? {}, side), ...(value && { [side]: value }) } };
    if (!some(kinds[kind])) delete kinds[kind];
    next.levels = b.levels.map((lv) => {
      if (!lv.finishes) return lv;
      const alike = roomsOf(b, lv).filter((r) => sortOf(r).kind === kind);
      return put(lv, lv.finishes.map((f) => (alike.some((r) => holds(r, f.at)) ? bare(f, side) : f)).filter(some));
    });
    delete next.finishes;
    if (Object.keys(kinds).length) next.finishes = kinds;
  }
  return next;
}

/** An upright piece of a room's wall: from one point of the plan to another, seen from the room with its start on the right; heights are over the floor, `along` is how far round the room it starts, and `turns` how far the wall turns into the room (or, below 0, away from it) at each end, in radians: 0 beside a door or a window. */
export type Strip = { from: Point; to: Point; low: number; top: number; along: number; turns: [number, number] };
/** The walls of a room as one sees them from inside: everything but the doors and windows in them. */
export function stripsOf(b: Building, lv: Level, room: Room): Strip[] {
  const walls = wallsOf(lv), out: Strip[] = [];
  const gaps = (lv.openings ?? []).map((o) => {
    const w = walls[o.wall], [a, z] = [pointOn(w, o.at), pointOn(w, o.at + o.width)], mid = pointOn(w, o.at + o.width / 2), L = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1, u: Point = [(z[0] - a[0]) / L, (z[1] - a[1]) / L];
    const off = Math.abs((mid[1] - a[1]) * u[0] - (mid[0] - a[0]) * u[1]), low = o.kind === 'door' ? 0 : o.sill ?? 0; // off: how far a curved wall stands from the straight line between the two sides of its opening
    return { a, u, L, deep: (w.thickness ?? b.wallThickness) / 2 + off + 0.01, low, top: Math.min(lv.height, low + o.height) };
  });
  for (const ring of [room.outline, ...room.holes]) {
    let along = 0;
    const way = ring.map((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.atan2(q[1] - p[1], q[0] - p[0]); }), turn = (i: number) => { const n = ring.length, d = way[(i + n) % n] - way[(i - 1 + n) % n]; return Math.atan2(Math.sin(d), Math.cos(d)); }; // at corner i
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-6) return;
      const cuts = gaps.flatMap((g) => { // from where to where this edge lies in the opening: its box, laid over the edge
        let [t0, t1] = [0, 1];
        const at = (v: Point) => [(v[0] - g.a[0]) * g.u[0] + (v[1] - g.a[1]) * g.u[1], (v[1] - g.a[1]) * g.u[0] - (v[0] - g.a[0]) * g.u[1]], [s, e] = [at(p), at(q)];
        for (const [x, y, lo, hi] of [[s[0], e[0], 0, g.L], [s[1], e[1], -g.deep, g.deep]]) {
          if (Math.abs(y - x) < 1e-9) { if (x < lo - 1e-9 || x > hi + 1e-9) return []; continue; }
          const [k0, k1] = [(lo - x) / (y - x), (hi - x) / (y - x)]; t0 = Math.max(t0, Math.min(k0, k1)); t1 = Math.min(t1, Math.max(k0, k1));
        }
        return (t1 - t0) * len > 1e-4 && Math.abs(e[0] - s[0]) > Math.abs(e[1] - s[1]) ? [{ t0, t1, low: g.low, top: g.top }] : []; // an edge across the opening's wall is not in it
      });
      const marks = [...new Set([0, 1, ...cuts.flatMap((c) => [c.t0, c.t1])])].sort((x, y) => x - y), on = (t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (let k = 1; k < marks.length; k++) {
        const [s, e] = [marks[k - 1], marks[k]], open = cuts.filter((c) => c.t0 < (s + e) / 2 && c.t1 > (s + e) / 2).sort((x, y) => x.low - y.low);
        if ((e - s) * len < 1e-5) continue;
        let low = 0;
        for (const o of [...open, { low: lv.height, top: lv.height }]) { if (o.low > low + 1e-4) out.push({ from: on(s), to: on(e), low, top: o.low, along: along + s * len, turns: [s ? 0 : turn(i), e < 1 ? 0 : turn(i + 1)] }); low = Math.max(low, o.top); }
      }
      along += len;
    });
  }
  return out;
}

/** The floor or the ceiling of a room, open where a stair comes through. */
export function flatOf(b: Building, level: number, room: Room, side: 'floor' | 'ceiling'): Shape[] {
  const at = side === 'floor' ? level : level + 1, cut = at < b.levels.length ? wells(b, at) : [];
  return cut.length ? shapes([room.outline, ...room.holes], cut, FillRule.NonZero) : [[room.outline, room.holes]];
}

/** What was chosen for a room, by its name, and nothing that is only assumed: this is what the files for other programs say. */
export function chosen(b: Building, lv: Level, room: Room): Finish {
  const looks = finishOf(b, lv, room);
  return Object.fromEntries(SIDES.flatMap((side) => (looks[side].by === 'assumed' ? [] : [[side, FINISHES[side][looks[side].is!]]])));
}

/** A surface chosen in words, as the assistant does it: the room by its number or name as the page shows it. What is unclear changes nothing. */
export function choose(b: Building, ask: { room: string; side: Side; surface: string; all?: boolean }): { b?: Building; rooms: string[]; now?: string; reason?: string } {
  const no = (reason: string) => ({ rooms: [], reason }), low = (s: string) => s.trim().toLowerCase(), want = low(ask.room);
  if (!SIDES.includes(ask.side)) return no(`side must be one of ${SIDES.join(', ')}.`);
  const usual = ask.surface === 'usual', to = usual ? null : real(ask.side, ask.surface);
  if (to === undefined) return no(`There is no ${ask.side} called "${ask.surface}". It can be ${Object.keys(FINISHES[ask.side]).join(', ')}, or usual.`);
  const every = b.levels.flatMap((lv, level) => roomsOf(b, lv).map((room) => ({ level, room, name: called(room) })));
  const fits = [(r: Room) => low(r.number ?? '') === want || low(called(r)) === want, (r: Room) => low(r.name ?? '') === want, (r: Room) => !!want && low(called(r)).includes(want)].map((f) => every.filter((x) => f(x.room))).find((l) => l.length) ?? [];
  if (!fits.length) return no(`There is no room called "${ask.room}".`);
  const kinds = new Set(fits.map((x) => sortOf(x.room).kind));
  if (ask.all ? kinds.size > 1 : fits.length > 1) return no(`${fits.length} rooms fit "${ask.room}": ${fits.slice(0, 8).map((x) => x.name).join('; ')}${fits.length > 8 ? '; and more' : ''}. Name one by its number${ask.all ? '' : ', or ask for all rooms of its kind'}.`);
  const { level, room } = fits[0], next = setFinish(b, level, room, ask.side, to, ask.all), kind = sortOf(room).kind;
  return { b: next, rooms: ask.all ? every.filter((x) => sortOf(x.room).kind === kind).map((x) => x.name) : [fits[0].name], now: nameFor(ask.side, finishOf(next, next.levels[level], room)[ask.side]) };
}

export type Covering = { level: number; room: Room; side: Side; look: Look; area: number };
/** Every surface of the building with its area in square metres: what a schedule of finishes counts. Doorways and windows are not wall. */
export const coverings = (b: Building): Covering[] => b.levels.flatMap((lv, level) => roomsOf(b, lv).flatMap((room) => {
  const look = finishOf(b, lv, room), wall = stripsOf(b, lv, room).reduce((s, x) => s + Math.hypot(x.to[0] - x.from[0], x.to[1] - x.from[1]) * (x.top - x.low), 0);
  return SIDES.map((side) => ({ level, room, side, look: look[side], area: side === 'wall' ? wall : flatOf(b, level, room, side).reduce((s, f) => s + net(f), 0) }));
}));

/** What is wrong with the surfaces written in a building's numbers, in plain words. */
export function wrongFinishes(b: Building): string[] {
  const bad = (f: unknown): string | null => {
    if (!f || typeof f !== 'object') return 'is not a surface';
    for (const side of SIDES) { const v = (f as Finish)[side]; if (v !== undefined && !real(side, v)) return `knows no ${side} called ${JSON.stringify(v)}; it can be ${Object.keys(FINISHES[side]).join(', ')}`; }
    return null;
  };
  if (b.finishes !== undefined && (!b.finishes || typeof b.finishes !== 'object' || Array.isArray(b.finishes))) return ['finishes must name kinds of room, each with a floor, wall or ceiling.'];
  return [
    ...Object.entries(b.finishes ?? {}).flatMap(([kind, f]) => (![...KINDS, REST].some((k) => k.kind === kind) ? [`finishes: there is no kind of room called ${kind}. It can be ${[...KINDS, REST].map((k) => k.kind).join(', ')}.`] : bad(f) ? [`finishes, ${kind}: ${bad(f)}.`] : [])),
    ...b.levels.flatMap((lv, l) => (lv.finishes === undefined ? [] : !Array.isArray(lv.finishes) ? [`Level ${l + 1} (${lv.name}): finishes must be a list.`] : lv.finishes.flatMap((f, i) => (!Array.isArray(f?.at) || f.at.length !== 2 || !f.at.every(Number.isFinite) ? [`Level ${l + 1} (${lv.name}), finish ${i + 1}: at must be a point [x, y] in the room.`] : bad(f) ? [`Level ${l + 1} (${lv.name}), finish ${i + 1}: ${bad(f)}.`] : [])))),
  ];
}
