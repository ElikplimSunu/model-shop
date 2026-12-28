// pnpm exec vitest run lib/find.test.ts
// Asks the demo clinic for its rooms and doors, walks every way it gives, and looks at what stands there.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { wallsOf, pointOn, type Building, type Point } from './building';
import { called, goalFor, goalsOf, landing, longOf, restOf, seen, sightsOf, wayTo } from './find';
import { roomsOf } from './rooms';
import { free, placeOf, stands, walk, type Spot } from './walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
const place = placeOf(clinic), all = stands(clinic, place), rooms = clinic.levels.map((lv) => roomsOf(clinic, lv)), sights = sightsOf(clinic);
const from = all.find((s) => s.room.name === 'Waiting room')!;

/** Walks a way corner by corner, as a person would, and gives where they end. */
function follow(way: Spot[]) {
  let at = way[0];
  for (const to of way.slice(1)) for (let i = 0; i < 400 && Math.hypot(to.at[0] - at.at[0], to.at[1] - at.at[1]) > 0.02; i++) {
    const [dx, dy] = [to.at[0] - at.at[0], to.at[1] - at.at[1]], far = Math.hypot(dx, dy), k = Math.min(0.1, far) / far;
    at = walk(place, at, [dx * k, dy * k]);
    expect(free(place, at)).toBe(true);
  }
  return at;
}

test('the way from the waiting room to every room can be walked, up the stairs too', () => {
  for (const s of all) {
    const way = wayTo(place, from, [s]);
    expect(way, called(s.room)).not.toBeNull();
    const end = follow(way!);
    expect(Math.hypot(end.at[0] - s.at[0], end.at[1] - s.at[1]), called(s.room)).toBeLessThan(0.1);
    expect(end.feet).toBeCloseTo(s.feet, 3);
    expect(longOf(way!)).toBeLessThan(45);
  }
}, 60_000);

test('with the doors walled up there is no way', () => {
  const shut = { ...clinic, levels: clinic.levels.map((lv) => ({ ...lv, openings: lv.openings!.filter((o) => o.kind !== 'door') })) }, p = placeOf(shut), rs = stands(shut, p);
  expect(wayTo(p, rs.find((s) => s.room.name === 'Waiting room')!, [rs.find((s) => s.room.name === 'Corridor')!])).toBeNull();
});

test('a room is asked for by its number or its name, a door by its mark, and of five toilets the nearest will do', () => {
  const goals = goalsOf(clinic, place, all), wc = goalFor(goals, 'wc')!;
  expect(goalFor(goals, '201')!.name).toBe('201 Open office');
  expect(goalFor(goals, '  open   OFFICE ')!.name).toBe('201 Open office');
  expect(wc.at.length).toBeGreaterThan(1);
  const way = wayTo(place, from, wc.at)!, end = way.at(-1)!;
  for (const g of wc.at) expect(longOf(way)).toBeLessThanOrEqual(longOf(wayTo(place, from, [g])!) + 0.3);
  expect(wc.at.some((g) => g.at === end.at)).toBe(true);
  expect(goalFor(goals, 'swimming pool')).toBeNull();
  expect(goalFor(goals, '')).toBeNull();
  const doors = goals.filter((g) => g.name.startsWith('Door '));
  expect(doors.map((d) => d.name).sort()).toEqual([...new Set(clinic.levels.flatMap((lv) => lv.openings!).filter((o) => o.kind === 'door').map((o) => `Door ${o.tag}`))].sort());
  for (const d of doors) expect(wayTo(place, from, d.at), d.name).not.toBeNull();
});

test('what is left of a way gets shorter as one walks it, and one who leaves it is told', () => {
  const way = wayTo(place, from, [all.find((s) => s.room.number === '201')!])!, long = longOf(way), half = way[Math.floor(way.length / 2)];
  expect(longOf(restOf(way, way[0])!)).toBeCloseTo(long, 3);
  expect(longOf(restOf(way, half)!)).toBeLessThan(long - 1);
  expect(restOf(way, { at: [half.at[0] + 5, half.at[1] + 5], feet: half.feet })).toBeNull();
  expect(restOf(way.slice(0, 2), { at: way[0].at, feet: 3.2 })).toBeNull(); // right over it, a floor higher
});

test('a look at each door and window says which it is, its size, and where a door leads', () => {
  clinic.levels.forEach((lv, level) => {
    const floor = level * 3.2, walls = wallsOf(lv);
    lv.openings!.forEach((o, i) => {
      const w = walls[o.wall], mid = pointOn(w, o.at + o.width / 2), z = (o.kind === 'door' ? 0 : o.sill ?? 0) + o.height / 2;
      for (const k of [1, -1]) {
        const at = pointOn(w, o.at + o.width / 2 + 0.05, k * 0.4), got = seen(clinic, sights, { at, up: floor + z, look: Math.atan2(mid[1] - at[1], mid[0] - at[0]), tilt: 0 }, rooms)!;
        expect(got.part).toEqual({ level, kind: 'opening', i });
        expect(got.size).toContain(`${o.width.toFixed(2)} m wide`);
        const beyond = rooms[level].find((r) => { const q = pointOn(w, o.at + o.width / 2, -k * 0.4); return r === roomOf(level, q); });
        if (o.kind === 'door') expect(got.name).toBe(`Door ${o.tag} to ${beyond ? called(beyond) : 'the outside'}`);
      }
    });
  });
});
const roomOf = (level: number, p: Point) => rooms[level].find((r) => all.some((s) => s.level === level && s.room.at[0] === r.at[0] && s.room.at[1] === r.at[1] && near(r.outline, p)));
const near = (ring: Point[], [x, y]: Point) => { let odd = false; ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % ring.length]; if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd; }); return odd; };

test('the floor says the room and its area, the ceiling its height, and furniture its name', () => {
  const eye = { at: from.at, up: 1.6, look: 0, tilt: -1.4 }, floor = seen(clinic, sights, eye, rooms)!;
  expect(floor.name).toBe('Floor of G01 Waiting room'); expect(floor.size).toBe(`${from.room.area.toFixed(1)} m²`);
  expect(seen(clinic, sights, { ...eye, tilt: 1.4 }, rooms)).toMatchObject({ name: 'Ceiling', size: '3.00 m above the floor' });
  const chair = clinic.levels[0].fixtures!.find((f) => f.kind === 'chair')!;
  expect(seen(clinic, sights, { at: chair.at, up: 1.6, look: 0, tilt: -1.5 }, rooms)!.name).toBe('Chair');
});

test('a hall of 8,900 square metres is searched from end to end', () => {
  const side = 6, W = 19, D = 13, lv = clinic.levels[0], n = lv.outline.length, across = Array.from({ length: side * side }, (_, k) => [(k % side) * W, Math.floor(k / side) * D] as Point);
  const move = ([x, y]: Point, [a, b]: Point): Point => [x + a, y + b];
  // the clinic's ground floor six times each way, as blocks in one big hall
  const hall: Building = { ...clinic, levels: [{ name: 'Hall', height: 3, outline: [[-2, -2], [side * W, -2], [side * W, side * D], [-2, side * D]],
    walls: across.flatMap((o) => [...lv.outline.map((p, i): [Point, Point] => [move(p, o), move(lv.outline[(i + 1) % n], o)]), ...(lv.walls ?? []).map(([a, b, t]): [Point, Point, number?] => [move(a, o), move(b, o), t])]),
    openings: across.flatMap((_, k) => lv.openings!.map((q) => ({ ...q, wall: 4 + k * (n + (lv.walls?.length ?? 0)) + q.wall }))), rooms: [] }] };
  const p = placeOf(hall), start: Spot = { at: [3, 6], feet: 0 }, end: Spot = { at: [3 + (side - 1) * W, 6 + (side - 1) * D], feet: 0 }, way = wayTo(p, start, [end]);
  expect(way).not.toBeNull();
  expect(longOf(way!)).toBeLessThan(200);
}, 60_000);

/** The line from a hand at `up` metres over the feet to a point of the building. */
const towards = (s: Spot, up: number, [x, y, z]: [number, number, number]) => { const d = [x - s.at[0], y - s.at[1], z - s.feet - up], L = Math.hypot(...d); return landing(place, s.at, s.feet + up, d.map((v) => v / L) as [number, number, number], s.feet); };

test('who points at the floor lands there, and at a wall, a window, a table or the ceiling nowhere', () => {
  let n = 0;
  for (const s of all) for (let a = 0; a < 6; a += Math.PI / 4) { // the floor round them
    const p: Point = [s.at[0] + Math.cos(a) * 0.8, s.at[1] + Math.sin(a) * 0.8];
    const on = walk(place, s, [p[0] - s.at[0], p[1] - s.at[1]]);
    if (Math.hypot(on.at[0] - p[0], on.at[1] - p[1]) > 1e-6 || on.feet !== s.feet) continue; // a desk is in the way, or the stairs start here
    n++;
    const { spot, far } = towards(s, 1.2, [...p, s.feet]);
    expect(spot, called(s.room)).toEqual({ at: [expect.closeTo(p[0], 6), expect.closeTo(p[1], 6)], feet: s.feet });
    expect(far).toBeCloseTo(Math.hypot(0.8, 1.2), 6);
    expect(towards(s, 1.2, [...p, s.feet + 5]).spot, `${called(s.room)}, up`).toBeNull();
  }
  expect(n).toBeGreaterThan(60);
  const walls = wallsOf(clinic.levels[0]), glass = clinic.levels[0].openings!.filter((o) => o.kind === 'window');
  expect(glass.length).toBeGreaterThan(3);
  for (const o of glass) { // out through a window, to the ground on the other side: the glass is in the way, from inside and from outside
    const [inside, outside] = [1, -1].map((k) => pointOn(walls[o.wall], o.at + o.width / 2, k * 0.8)), z = (o.sill ?? 0) + o.height / 2;
    for (const [p, q] of [[inside, outside], [outside, inside]]) expect(towards({ at: p, feet: 0 }, z + 0.3, [q[0], q[1], z - 0.3]).spot).toBeNull();
  }
  const table = clinic.levels.flatMap((lv, level) => (lv.fixtures ?? []).filter((f) => f.kind === 'table' || f.kind === 'desk').map((f) => ({ f, level })))[0], near = all.find((s) => s.level === table.level && Math.hypot(s.at[0] - table.f.at[0], s.at[1] - table.f.at[1]) < 4)!;
  expect(towards(near, 1.6, [...table.f.at, near.feet + 0.74]).spot).toBeNull();
});

test('one can point at a stair and stand on it, and beside a wall one is put next to it', () => {
  const stair = clinic.levels[0].fixtures!.find((f) => f.kind === 'stair')!, foot = all.filter((s) => s.level === 0).map((s) => ({ s, way: wayTo(place, s, [all.find((r) => r.level === 1)!]) })).find((x) => x.way)!.way!;
  const before = foot.findIndex((s, i) => i > 0 && s.feet > 0.05), at = { at: foot[before - 1].at, feet: 0 }, got = towards(at, 1.5, [foot[before].at[0], foot[before].at[1], foot[before].feet]);
  expect(stair).toBeDefined();
  expect(got.spot?.feet).toBeGreaterThan(0.1);
  const wall = wallsOf(clinic.levels[0])[0], p = pointOn(wall, wall.length / 2, 0.16), room = all.find((s) => s.level === 0 && Math.hypot(s.at[0] - p[0], s.at[1] - p[1]) < 6);
  if (room) { const { spot } = towards(room, 1.4, [...p, 0]); if (spot) expect(free(place, spot)).toBe(true); }
});
