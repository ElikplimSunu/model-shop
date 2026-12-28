import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { problems, wallsOf, type Building, type Point } from './building.ts';
import { accept, addOpening, assumedOn, heightOf, setStorey, addWall, along, ends, exists, linesOut, nameOf, markOf, moveWall, ownWall, partAt, remove, setOpening, snap, toCheck, why, floorsOf, type Part } from './edit.ts';
import { roomsOf } from './rooms.ts';

const read = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8')) as Building;
const mid = ({ from, to }: { from: Point; to: Point }): Point => [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
const lv = (b: Building) => b.levels[0];
const places = (b: Building, level = 0) => (b.levels[level].openings ?? []).map((_, i) => mid(ends(b.levels[level], { level, kind: 'opening', i })).map((v) => v.toFixed(2)).join()).sort();

test('a wall and a door taken out of the demo reading and put back are where the exact numbers say', () => {
  const n = lv(read).outline.length, doors = lv(read).openings!, i = doors.findIndex((o) => o.kind === 'door' && o.wall >= n && doors.filter((p) => p.wall === o.wall).length === 1);
  const wall = { level: 0, kind: 'wall' as const, i: doors[i].wall }, was = ends(lv(read), wall), door = mid(ends(lv(read), { level: 0, kind: 'opening', i }));
  const rooms = roomsOf(read, lv(read)).map((r) => r.area.toFixed(1)).sort();
  const cut = remove(read, wall);
  expect(lv(cut).walls).toHaveLength(lv(read).walls!.length - 1);
  expect(places(cut)).toEqual(places(read).filter((p) => p !== door.map((v) => v.toFixed(2)).join())); // every other door and window stays where it was
  expect(problems(cut)).toEqual([]);
  // drawn back by hand, a few centimetres off at both ends
  const from = snap(lv(cut), [was.from[0] + 0.04, was.from[1] - 0.05]), to = snap(lv(cut), [was.to[0] - 0.03, was.to[1] + 0.06], from);
  const back = addOpening(addWall(cut, 0, from, to, wallsOf(lv(read))[wall.i].thickness), 0, 'door', [door[0] + 0.03, door[1] + 0.02]);
  const [now, put] = [lv(back).walls!.at(-1)!, lv(back).openings!.at(-1)!];
  for (const [a, z] of [[now[0], was.from], [now[1], was.to], [mid(ends(lv(back), { level: 0, kind: 'opening', i: lv(back).openings!.length - 1 })), door]]) expect(Math.hypot(a[0] - z[0], a[1] - z[1])).toBeLessThan(0.14); // a drawn wall ends on the middle line of the wall it meets, a read one on its face, 0.125 m apart
  const w = wallsOf(lv(read))[wall.i];
  for (const p of now.slice(0, 2) as Point[]) expect(along(w, p).off).toBeLessThan(0.05); // and it lies on the same line
  expect(put.wall).toBe(wallsOf(lv(back)).length - 1);
  expect(problems(back)).toEqual([]);
  const again = roomsOf(back, lv(back)).map((r) => r.area).sort((a, z) => a - z);
  expect(again).toHaveLength(rooms.length);
  rooms.map(Number).sort((a, z) => a - z).forEach((a, j) => expect(Math.abs(again[j] - a)).toBeLessThan(0.6)); // drawn 4 cm to one side, along 11.75 m
});

test('no correction moves another door or window, or breaks the building', () => {
  read.levels.forEach((l, level) => wallsOf(l).forEach((w, i) => {
    const L = w.length, n: Point = [-(w.to[1] - w.from[1]) / L * 0.1, (w.to[0] - w.from[0]) / L * 0.1], by = (p: Point): Point => [p[0] + n[0], p[1] + n[1]];
    const moved = moveWall(read, { level, kind: 'wall', i }, by(w.from), by(w.to));
    expect(problems(moved)).toEqual([]);
    expect(moved.levels[level].openings).toHaveLength(l.openings!.length);
    l.openings!.forEach((o, j) => { // on other walls they stay; on this one they go with it
      const [a, z] = [mid(ends(l, { level, kind: 'opening', i: j })), mid(ends(moved.levels[level], { level, kind: 'opening', i: j }))];
      expect(Math.hypot(z[0] - a[0], z[1] - a[1])).toBeLessThan(o.wall === i ? 0.13 : 0.06);
    });
    expect(roomsOf(moved, moved.levels[level]).length).toBe(roomsOf(read, l).length); // walls that met it still do
  }));
});

test('accepting, deleting and bringing back lines', () => {
  const doubt = structuredClone(read);
  lv(doubt).walls![1][3] = { from: 'lines', sure: false };
  lv(doubt).openings![0] = { ...lv(doubt).openings![0], sure: false, from: 'lines' };
  lv(doubt).maybe = [[[1, 1], [3, 1], 0.1]];
  const frozen = JSON.stringify(doubt), list = toCheck(lv(doubt), 0);
  expect(list.map((p) => p.kind)).toEqual(['wall', 'opening']);
  expect(why(lv(doubt), list[0])).toMatch(/little else/);
  const ok = accept(accept(doubt, list[0]), list[1]);
  expect(toCheck(lv(ok), 0)).toEqual([]);
  expect(lv(ok).walls![1][3]).toEqual({ from: 'lines', sure: true, checked: true });
  const built = accept(ok, { level: 0, kind: 'maybe', i: 0 });
  expect(lv(built).maybe).toEqual([]);
  expect(lv(built).walls!.at(-1)!.slice(0, 3)).toEqual([[1, 1], [3, 1], 0.1]);
  expect(remove(doubt, { level: 0, kind: 'wall', i: 0 })).toEqual(doubt); // an outside wall holds the floor together
  expect(lv(setOpening(doubt, list[1], { at: 99 })).openings![0].at).toBeGreaterThan(0);
  expect(problems(setOpening(doubt, list[1], { at: 99, width: 99 }))).toEqual([]);
  expect(exists(built, { level: 0, kind: 'maybe', i: 0 })).toBe(false);
  expect(JSON.stringify(doubt)).toBe(frozen); // what undo goes back to is never touched
});

test('a door that stands in no wall is listed, and gets a short wall when a person says it is there', () => {
  const doubt = structuredClone(read), was = [wallsOf(lv(doubt)).length, lv(doubt).openings!.length];
  lv(doubt).walls![0][3] = { from: 'lines', sure: false };
  lv(doubt).maybe = [[[1, 1], [3, 1], 0.1], [[2, 2], [2, 2.9], 0.1, 'door']];
  expect(problems(doubt)).toEqual([]);
  const list = toCheck(lv(doubt), 0), door = list.find((p) => p.kind === 'maybe')!;
  expect(list.map((p) => [p.kind, p.i])).toEqual([['wall', wallsOf(lv(doubt)).length - lv(doubt).walls!.length], ['maybe', 1]]);
  expect(linesOut(lv(doubt), 0).map((p) => p.i)).toEqual([0]); // the lines stay in their own list
  expect(nameOf(lv(doubt), door)).toBe('Door in no wall');
  expect(why(lv(doubt), door)).toMatch(/no wall was found/);
  const put = accept(doubt, door), wall = wallsOf(lv(put)).at(-1)!, line = ends(lv(put), { level: 0, kind: 'opening', i: was[1] });
  expect([wallsOf(lv(put)).length, lv(put).openings!.length]).toEqual([was[0] + 1, was[1] + 1]);
  expect(wall.length).toBeCloseTo(1.1);
  [line.from, line.to].forEach((p, i) => [2, [2, 2.9][i]].forEach((v, k) => expect(p[k]).toBeCloseTo(v)));
  expect(lv(put).maybe).toEqual([[[1, 1], [3, 1], 0.1]]);
  expect(problems(put)).toEqual([]);
  expect(toCheck(lv(put), 0).some((p) => p.kind === 'maybe')).toBe(false);
  expect(lv(remove(doubt, door)).maybe).toHaveLength(1);
});

test('a wall that is only there for its door is asked about once, with the door, and stays or goes with it', () => {
  const doubt = structuredClone(read), n = wallsOf(lv(doubt)).length, was = lv(doubt).openings!.length, before = toCheck(lv(doubt), 0).length;
  lv(doubt).walls!.push([[2, 1.9], [2, 3], 0.1, { from: 'lines', sure: false }]);
  lv(doubt).openings!.push({ wall: n, at: 0.1, width: 0.9, height: 2.1, kind: 'door', door: 'single', from: 'lines', sure: false });
  const list = toCheck(lv(doubt), 0), door = { level: 0, kind: 'opening' as const, i: was };
  expect(ownWall(lv(doubt), n)).toBe(was);
  expect(list).toHaveLength(before + 1);
  expect(list).toContainEqual(door);
  expect(why(lv(doubt), door)).toMatch(/short wall of its own/);
  const kept = accept(doubt, door);
  expect([markOf(lv(kept), door), wallsOf(lv(kept))[n].mark].map((m) => m?.checked)).toEqual([true, true]);
  expect([toCheck(lv(kept), 0).length, problems(kept)]).toEqual([before, []]);
  const gone = remove(doubt, door);
  expect([wallsOf(lv(gone)).length, lv(gone).openings!.length]).toEqual([n, was]);
  expect(wallsOf(lv(remove(kept, door))).length).toBe(n + 1); // once checked it is a wall like any other
});

test('a click in 3D finds what stands there', () => {
  read.levels.forEach((l, level) => {
    l.openings!.forEach((o, i) => expect(partAt(read, mid(ends(l, { level, kind: 'opening', i })), floorsOf(read)[level] + (o.sill ?? 0) + o.height / 2)).toEqual({ level, kind: 'opening', i }));
    expect(partAt(read, l.outline[0], floorsOf(read)[level] + l.height - 0.05)).toMatchObject({ level, kind: 'wall' });
  });
  expect(partAt(read, [-50, 0], 1)).toBeNull();
});

test('heights that nothing in the drawing gives are said, until a person gives them', () => {
  const b: Building = { name: 'B', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.8, assumed: true, outline: [[0, 0], [6, 0], [6, 4], [0, 4]], openings: [
    { wall: 0, at: 1, width: 1.2, height: 1.5, sill: 0.9, kind: 'window', assumed: 'height', from: 'lines', sure: true }, { wall: 1, at: 1, width: 0.9, height: 2.1, kind: 'door', from: 'lines', sure: true }] }] };
  const window: Part = { level: 0, kind: 'opening', i: 0 }, lv = (x: Building) => x.levels[0];
  expect(assumedOn(lv(b))).toBe('Nothing in the drawing says the height of the storey, nor how high 1 of its 2 doors and windows is. The usual heights stand in.');
  expect(heightOf(lv(b).openings![0])).toBe('1.50 m high, 0.90 m above the floor (assumed).');
  const taller = setOpening(b, window, { height: 1.8 });
  expect(lv(taller).openings![0]).toMatchObject({ height: 1.8, sill: 0.9, assumed: 'sill', from: 'you' });
  const known = setOpening(taller, window, { sill: 0 });
  expect(lv(known).openings![0]).toMatchObject({ height: 1.8, sill: 0 });
  expect(lv(known).openings![0].assumed).toBeUndefined();
  expect(lv(setOpening(b, window, { width: 1.5 })).openings![0].assumed).toBe('height'); // its width says nothing of its height
  expect(lv(setOpening(b, window, { height: 9 })).openings![0].height).toBe(1.9); // to the ceiling and no further
  const storey = setStorey(known, 0, 3.4);
  expect(lv(storey).height).toBe(3.4);
  expect(assumedOn(lv(storey))).toBe('');
  expect(lv(setStorey(b, 0, 1)).height).toBe(2.4); // never lower than its tallest window
  expect(problems(storey)).toEqual([]);
});
