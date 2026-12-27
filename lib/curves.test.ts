// pnpm exec vitest run lib/curves.test.ts
// Curved walls and pitched roofs against what a compass and a set square give.
import { describe, expect, it } from 'vitest';
import { area, circleOf, extents, outlineOf, pieces, pointOn, problems, roofOf, SAMPLES, wallsOf, type Building, type P3, type Piece, type Point } from './building.ts';
import { compare } from './compare.ts';
import { along, ends, moveWall, remove, setBow } from './edit.ts';
import { energyOf, facing } from './gbxml.ts';
import { planOf } from './plan.ts';
import { tablesOf } from './quantities.ts';
import { roomsOf } from './rooms.ts';
import { placeOf, stands } from './walk.ts';

const HOUSE = SAMPLES.find((s) => s.name.includes('round end'))!;
/** A 4 by 6 m room with a half circle of radius 3 in place of its right-hand wall. */
const half: Building = { name: 'Half round', wallThickness: 0.2, levels: [{ name: 'Ground', height: 3, outline: [[0, 0], [4, 0], [4, 6], [0, 6]], curves: [{ wall: 1, bow: -3 }],
  openings: [{ wall: 1, at: 3, width: 1.5, height: 1.2, sill: 0.9, kind: 'window' }] }] };
const near = (a: number, b: number, by: number) => expect(Math.abs(a - b), `${a} is not ${b}`).toBeLessThan(by);
const with_ = (b: Building, level: object, more = {}): Building => ({ ...b, ...more, levels: [{ ...b.levels[0], ...level }] });
/** The volume inside a closed set of flat faces, and how far it is from closed. */
const solid = ({ points, faces }: { points: P3[]; faces: number[][] }) => {
  const loops = faces.map((f) => f.map((i) => points[i]));
  return { volume: loops.reduce((v, l) => { const n = facing(l); return v + (n[0] * l[0][0] + n[1] * l[0][1] + n[2] * l[0][2]) / 3; }, 0), open: Math.hypot(...[0, 1, 2].map((k) => loops.reduce((s, l) => s + facing(l)[k], 0))) };
};

describe('a curved wall', () => {
  it('lies on its circle, is as long as its arc, and keeps its openings along the curve', () => {
    const w = wallsOf(half.levels[0])[1], o = circleOf(w)!;
    near(o.r, 3, 1e-9); near(o.c[0], 4, 1e-9); near(o.c[1], 3, 1e-9); near(w.length, 3 * Math.PI, 1e-9);
    const mid = pointOn(w, w.length / 2);
    near(mid[0], 7, 1e-9); near(mid[1], 3, 1e-9);
    near(pointOn(w, w.length)[1], 6, 1e-9);
    for (const s of [-0.1, 0, 2, 5, w.length, w.length + 0.1]) near(along(w, pointOn(w, s, 0.07)).s, s, 1e-9);
    near(along(w, pointOn(w, 4, 0.07)).off, 0.07, 1e-9);
    expect(problems(half)).toEqual([]);
  });

  it('stands in 3D no more than 5 mm off the curve, with no gap to see through', () => {
    const walls = pieces(half).filter((p): p is Extract<Piece, { rotY: number }> => p.kind === 'wall' && p.center[0] > 4 && p.size[1] > 2.9);
    expect(walls.length).toBeGreaterThan(20);
    const covered = (p: Point) => walls.some((b) => { const [x, y] = [p[0] - b.center[0], p[1] + b.center[2]], [c, s] = [Math.cos(b.rotY), Math.sin(b.rotY)]; return Math.abs(x * c + y * s) <= b.size[0] / 2 + 1e-6 && Math.abs(y * c - x * s) <= b.size[2] / 2 + 1e-6; });
    const w = wallsOf(half.levels[0])[1];
    for (let s = 0.3; s < w.length - 0.3; s += 0.0137) if (s < 2.95 || s > 4.55) for (const d of [-0.094, 0, 0.094]) expect(covered(pointOn(w, s, d)), `at ${s}`).toBe(true);
    for (let s = 3.02; s < 4.48; s += 0.05) expect(covered(pointOn(w, s)), `the window at ${s}`).toBe(false);
  });

  it('gives its room the right area, and every table its length', () => {
    near(area(outlineOf(half.levels[0])), 24 + (Math.PI * 9) / 2, 0.06);
    const [room] = roomsOf(half, half.levels[0]);
    near(room.area, 3.9 * 5.8 + (Math.PI * 2.9 ** 2) / 2, 0.06); // to the inside faces
    near(roomsOf(half, half.levels[0], 'centres')[0].area, area(outlineOf(half.levels[0])), 0.01);
    const t = tablesOf(half), row = t.find((x) => x.name === 'Walls')!.rows[1];
    near(row[4] as number, 3 * Math.PI, 0.001);
    expect(t.find((x) => x.name === 'Wall types')!.rows.map((r) => r[0])).toEqual(['Outside, curved', 'Outside']);
    near(extents(half).width, 7.2, 1e-6);
    const e = energyOf(half);
    expect(e.doubts).toEqual([]);
    near(e.surfaces.flatMap((s) => s.holes).reduce((n, h) => n + Math.hypot(...facing(h.points)), 0), 1.5 * 1.2, 0.01);
  });

  it('is drawn bent on the plan', () => {
    const body = planOf(half, half.levels[0]).solid.filter((s) => s.wall === 1);
    near(body.reduce((n, s) => n + area(s.corners), 0), (3 * Math.PI - 1.5) * 0.2, 0.01);
    expect(planOf(half, half.levels[0]).windows[0].corners.length).toBeGreaterThan(6);
  });

  it('can be bent, straightened, moved and taken away, and its doors stay with it', () => {
    const at = { level: 0, kind: 'wall' as const, i: 1 }, plain = setBow(half, at, 0);
    expect(plain.levels[0].curves).toBeUndefined();
    near(plain.levels[0].openings![0].at, 3 - 3 * Math.cos(1.25) - 0.75, 0.001); // straight across from where it was
    const back = setBow(plain, at, -3);
    near(wallsOf(back.levels[0])[1].length, 3 * Math.PI, 1e-9);
    expect(setBow(half, at, 40).levels[0].curves![0].bow).toBe(6); // no further than its ends are apart
    const lv = HOUSE.levels[0], round = lv.openings!.findIndex((o) => wallsOf(lv)[o.wall].bow), c = circleOf(wallsOf(lv)[lv.openings![round].wall])!;
    for (const q of ends(lv, { level: 0, kind: 'opening', i: round }).via!) near(Math.hypot(q[0] - c.c[0], q[1] - c.c[1]), c.r, 1e-6); // a window is drawn along the curve, not across it
    const p = ends(HOUSE.levels[0], { level: 0, kind: 'wall', i: 6 });
    expect(p.via!.length).toBeGreaterThan(4);
    const less = remove(HOUSE, { level: 0, kind: 'wall', i: 5 });
    expect(less.levels[0].curves).toEqual([{ wall: 1, bow: -2.2 }, { wall: 5, bow: -0.8 }]);
    expect(problems(less)).toEqual([]);
    const { from, to } = wallsOf(HOUSE.levels[0])[6], moved = moveWall(HOUSE, { level: 0, kind: 'wall', i: 6 }, [from[0] - 0.5, from[1]], [to[0] - 0.5, to[1]]);
    expect(problems(moved)).toEqual([]);
    const { changes } = compare(half, setBow(half, at, -1.5));
    expect(changes.map((c) => c.text)).toContain('Outside wall: curved, radius 3.00 m, now curved, radius 3.75 m');
  });

  it('closes the rooms on both sides of a curved inside wall that runs into the outside wall at a slant', () => {
    const floor = { outline: [[0, 0], [9, 0], [9, 7], [0, 7]] as Point[], openings: [], rooms: [] };
    for (const bow of [-0.8, 0.8, -1.35, 0.2]) {
      const b = with_(half, { ...floor, walls: [[[5, 0], [5, 4.2]], [[5, 4.2], [0, 4.2]], [[5, 4.2], [5, 7]]], curves: [{ wall: 6, bow }] });
      const { spaces, doubts } = energyOf(b);
      expect(doubts).toEqual([]);
      near(spaces.reduce((s, r) => s + r.area, 0), 63, 0.01);
    }
  });

  it('says what is wrong with a curve in plain words', () => {
    const say = (curves: object[]) => problems(with_(half, { curves, openings: [] }))[0];
    expect(say([{ wall: 9, bow: 1 }])).toMatch(/there is no wall 9/);
    expect(say([{ wall: 1, bow: 0 }])).toMatch(/bow must be a number/);
    expect(say([{ wall: 1, bow: 7 }])).toMatch(/cannot bend that far/);
    expect(say([{ wall: 1, bow: 1 }, { wall: 1, bow: 2 }])).toMatch(/has a curve already/);
  });
});

describe('a pitched roof', () => {
  const b = with_(half, { curves: undefined, openings: [] }, { roof: { eaves: 3.2, ridge: 5.4, along: 'x', overhang: 0.5 } }); // 4 by 6 m: the ridge runs along x, 3 m from each eaves

  it('has its ridge and eaves at their heights, over closed gables', () => {
    expect(problems(b)).toEqual([]);
    const r = roofOf(b)!, top = Math.max(...r.slopes.flatMap((s) => s.points.map((p) => p[2])));
    near(top, 5.4, 1e-9); near(r.under([2, 0]), 3.2, 1e-9); near(r.under([2, 6]), 3.2, 1e-9);
    near(extents(b).height, 5.4, 1e-9);
    for (const s of [...r.slopes, ...r.gables]) { const { volume, open } = solid(s); expect(volume).toBeGreaterThan(0); near(open, 0, 1e-9); }
    const w = 4 + 2 * 0.6, d = 6 + 2 * 0.6;
    near(r.slopes.reduce((v, s) => v + solid(s).volume, 0), w * d * 0.2, 1e-6);
    near(r.slopes[0].area, w * Math.hypot(d / 2, (2 / 3) * (d / 2)), 1e-6);
    // a gable end: 0.2 m thick, under a slope that falls 2 m in 3
    const gable = r.gables.filter((g) => g.wall === 3).reduce((v, g) => v + solid(g).volume, 0);
    near(gable, 0.2 * 2 * (3.1 * (2.2 + 2.2 - (2 / 3) * 3.1) / 2), 1e-6);
  });

  it('follows a round end, and is measured', () => {
    expect(problems(HOUSE)).toEqual([]);
    for (const s of roofOf(HOUSE)!.gables) { const { volume, open } = solid(s); expect(volume).toBeGreaterThan(0); near(open, 0, 1e-9); }
    for (const { points, faces } of [...roofOf(HOUSE)!.gables, ...roofOf(HOUSE)!.slopes]) { // no corner twice, and every edge between exactly two faces: some building programs drop a face with nothing in it
      expect(points.every((p, i) => points.every((q, j) => i === j || Math.hypot(...p.map((v, k) => v - q[k])) > 1e-6))).toBe(true);
      const edges = faces.flatMap((f) => f.map((v, i) => `${v} ${f[(i + 1) % f.length]}`));
      expect(new Set(edges).size).toBe(edges.length);
      expect(edges.every((e) => edges.includes(e.split(' ').reverse().join(' ')))).toBe(true);
    }
    const t = tablesOf(HOUSE).find((x) => x.name === 'Roof')!;
    expect(t.rows.length).toBe(2);
    expect(pieces(HOUSE).filter((p) => p.kind === 'solid' && p.of === 'slab').length).toBe(2);
    expect(stands(HOUSE, placeOf(HOUSE)).length).toBe(3); // and a person can stand in each of its rooms
    const loft = energyOf(HOUSE).spaces.at(-1)!; // the space under the roof is a room of its own in the energy file
    expect(loft.name).toBe('Roof space'); near(loft.volume, 91.6, 0.1);
  });

  it('slopes from every wall when it is hipped, with a valley where two wings meet', () => {
    const over = (outline: Point[], more = {}): Building => ({ name: 'Hip', wallThickness: 0.2, roof: { eaves: 3.1, ridge: 5.5, hip: true, overhang: 0.4, ...more }, levels: [{ name: 'Ground', height: 3, outline }] });
    const L: Point[] = [[0, 0], [18, 0], [18, 8], [12, 8], [12, 12], [0, 12]], T: Point[] = [[0, 0], [15, 0], [15, 5], [10, 5], [10, 12], [5, 12], [5, 5], [0, 5]];
    for (const [outline, plan] of [[[[0, 0], [12, 0], [12, 8], [0, 8]], 13 * 9], [L, 192 + 30 + 1], [T, 110 + 27 + 1]] as [Point[], number][]) { // the plan and half a metre all round it
      const h = over(outline), r = roofOf(h)!;
      expect(problems(h)).toEqual([]);
      expect(r.slopes.length).toBe(outline.length); // one for each wall
      near(Math.max(...r.slopes.flatMap((s) => s.points.map((p) => p[2]))), 5.5, 1e-9);
      near(r.slopes.reduce((v, s) => v + area(s.outline), 0), plan, 1e-4);
      for (const s of [...r.slopes, ...r.gables]) {
        const { volume, open } = solid(s), edges = s.faces.flatMap((f) => f.map((v, i) => `${v} ${f[(i + 1) % f.length]}`));
        expect(volume).toBeGreaterThan(0); near(open, 0, 1e-9);
        expect(new Set(edges).size).toBe(edges.length); expect(edges.every((e) => edges.includes(e.split(' ').reverse().join(' ')))).toBe(true);
      }
    }
    const r = roofOf(over(L))!, fall = 2.2 / 6; // the ridge of the wide wing lies 6 m in from its walls
    near(r.under([6, 6]), 5.3, 1e-6); near(r.under([13, 4]), 3.1 + 4 * fall, 1e-6); // the narrow wing's ridge is lower
    for (const d of [0, 1, 2, 3]) near(r.under([12 - d, 8 - d]), 3.1 + fall * d, 1e-6); // the valley, up from the inner corner
    expect(tablesOf(over(L)).find((x) => x.name === 'Roof')!.rows.map((row) => row[1])).toEqual(Array(6).fill(+((Math.atan(fall) * 180) / Math.PI).toFixed(1)));
    expect(problems(over([[0, 0], [12, 0], [9, 8], [0, 8]]))[0]).toMatch(/straight outside walls and square corners/);
  });

  it('gives each wing its own ridge and a gable at its end, with a valley where they meet', () => {
    const over = (outline: Point[], more = {}): Building => ({ name: 'Wings', wallThickness: 0.2, roof: { eaves: 3.1, ridge: 5.5, wings: true, overhang: 0.4, ...more }, levels: [{ name: 'Ground', height: 3, outline }] });
    const L: Point[] = [[0, 0], [16, 0], [16, 8], [6, 8], [6, 14], [0, 14]], T: Point[] = [[0, 0], [15, 0], [15, 5], [10, 5], [10, 12], [5, 12], [5, 5], [0, 5]];
    const H: Point[] = [[0, 0], [6, 0], [6, 8], [14, 8], [14, 0], [20, 0], [20, 20], [14, 20], [14, 13], [6, 13], [6, 20], [0, 20]];
    for (const [outline, slopes, gables] of [[[[0, 0], [12, 0], [12, 8], [0, 8]], 2, 2], [L, 4, 3], [T, 5, 3], [H, 6, 4]] as [Point[], number, number][]) {
      const h = over(outline), r = roofOf(h)!, wide = outline.reduce((s, [x, y], i) => { const [p, q] = outline[(i + 1) % outline.length]; return s + Math.hypot(p - x, q - y); }, 0) * 0.5 + 1;
      expect(problems(h)).toEqual([]);
      expect(r.slopes.length).toBe(slopes);
      near(Math.max(...r.slopes.flatMap((s) => s.points.map((p) => p[2]))), 5.5, 1e-9);
      near(r.slopes.reduce((v, s) => v + area(s.outline), 0), area(outline) + wide, 1e-4); // the plan and half a metre all round it, once
      const high = new Set(r.gables.filter((g) => g.points.some((p) => p[2] > 3.1 + 1)).map((g) => g.wall));
      expect(high.size).toBe(gables);
      for (const s of [...r.slopes, ...r.gables]) {
        const { volume, open } = solid(s), edges = s.faces.flatMap((f) => f.map((v, i) => `${v} ${f[(i + 1) % f.length]}`));
        expect(volume).toBeGreaterThan(0); near(open, 0, 1e-9);
        expect(new Set(edges).size).toBe(edges.length); expect(edges.every((e) => edges.includes(e.split(' ').reverse().join(' ')))).toBe(true);
      }
      const loft = energyOf({ ...h, levels: [{ ...h.levels[0], rooms: [{ name: 'All', at: [1, 1] }] }] });
      expect(loft.doubts).toEqual([]); expect(loft.spaces.at(-1)!.name).toBe('Roof space');
    }
    const r = roofOf(over(L))!, fall = 2.2 / 4;
    near(r.under([8, 4]), 5.3, 1e-6); near(r.under([0, 4]), 5.3, 1e-6); // the wide wing's ridge, right to its gable
    near(r.under([3, 12]), 3.1 + 3 * fall, 1e-6); near(r.under([3, 14]), 3.1 + 3 * fall, 1e-6); // the narrow one's, lower, and its gable
    for (const d of [0, 1, 2, 3]) near(r.under([6 - d, 8 - d]), 3.1 + fall * d, 1e-6); // the valley
    near(r.under([3, 1]), 3.1 + fall, 1e-6); // and past the wide ridge there is one slope down, not another gable
    expect(problems(over([[0, 0], [20, 0], [20, 6], [10, 6], [10, 10], [0, 10]], { along: 'x' }))[0]).toMatch(/not equally wide.*hip, true/);
  });

  it('says what is wrong with a roof in plain words', () => {
    const say = (roof: object, more = {}) => problems({ ...b, ...more, roof: { ...b.roof!, ...roof } })[0];
    expect(say({ eaves: 2 })).toMatch(/eaves are below the top floor's ceiling, which is 3.00 m/);
    expect(say({ ridge: 3.3 })).toMatch(/ridge must be at least/);
    expect(say({ along: 'z' })).toMatch(/needs eaves and ridge/);
    expect(say({}, { parapet: 1 })).toMatch(/no parapet/);
  });
});
