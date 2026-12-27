// The building as an energy program wants it (gbXML 7.03): every room a closed box that shares its walls and floors with its
// neighbours, with no thickness. So rooms are measured to the middle of their walls and from floor to floor.
import { ClipType, FillRule } from 'clipper2-ts';
import { area, outlineOf, roofOf, straights, wallsOf, type Building, type Level, type Opening, type Point } from './building.ts';
import { net, roomsOf, shapes, type Room, type Shape } from './rooms.ts';

type P3 = [number, number, number];
type Kind = 'ExteriorWall' | 'UndergroundWall' | 'InteriorWall' | 'Roof' | 'UndergroundCeiling' | 'Ceiling' | 'InteriorFloor' | 'ExposedFloor' | 'SlabOnGrade' | 'UndergroundSlab';
export type Hole = { type: 'FixedWindow' | 'NonSlidingDoor' | 'SlidingDoor'; name: string; points: P3[] };
/** Points run anticlockwise seen from outside the first room; a second room is on the other side. */
export type Surface = { type: Kind; rooms: string[]; points: P3[]; holes: Hole[] };
export type Space = { id: string; name: string; level: number; area: number; height: number; volume: number; loft?: true }; // loft: the space under a pitched roof, which nobody heats
export type Energy = { spaces: Space[]; surfaces: Surface[]; doubts: string[] };

const EDGE = 0.002; // m: this much wall is left beside a door that fills its piece of a curved wall, because a door that reaches both ends leaves some programs no wall to put it in
const SNAP = 0.002; // m: corners closer than this are one corner
const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const both = (a: Shape[], b: Shape[]) => shapes(a.flatMap(([o, h]) => [o, ...h]), b.flatMap(([o, h]) => [o, ...h]), FillRule.EvenOdd, ClipType.Intersection);
const without = (a: Shape, b: Shape[]) => shapes([a[0], ...a[1]], b.flatMap(([o, h]) => [o, ...h]), FillRule.EvenOdd, ClipType.Difference);

/** A shape with holes, cut into pieces that have none: a surface in this format is one loop. */
function whole(s: Shape): Point[][] {
  if (!s[1].length) return net(s) > 0.001 ? [s[0]] : [];
  const xs = s[0].map((p) => p[0]), ys = s[0].map((p) => p[1]), h = s[1][0].map((p) => p[0]);
  const [x0, x1, y0, y1, cut] = [Math.min(...xs) - 1, Math.max(...xs) + 1, Math.min(...ys) - 1, Math.max(...ys) + 1, (Math.min(...h) + Math.max(...h)) / 2];
  const half = (a: number, z: number) => both([s], [[[[a, y0], [z, y0], [z, y1], [a, y1]], []]]).flatMap(whole);
  return [...half(x0, cut), ...half(cut, x1)];
}

/** Straight edges between the corners of every room on the floor, so that two neighbours cut their shared wall at the same places. */
function edges(ring: Point[], corners: Point[]): [Point, Point][] {
  return ring.flatMap((p, i) => {
    const q = ring[(i + 1) % ring.length], L = gap(p, q);
    if (L < SNAP) return [];
    const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
    const on = corners.map((c) => ({ c, s: (c[0] - p[0]) * u[0] + (c[1] - p[1]) * u[1], d: Math.abs((c[1] - p[1]) * u[0] - (c[0] - p[0]) * u[1]) })).filter(({ s, d }) => d < SNAP && s > SNAP && s < L - SNAP).sort((a, z) => a.s - z.s).map(({ c }) => c);
    const stops = [p, ...on.filter((c, k) => !k || gap(c, on[k - 1]) > SNAP), q];
    return stops.slice(1).map((c, k): [Point, Point] => [stops[k], c]);
  });
}

/** The doors and windows of the walls that lie along a-b, as upright rectangles seen with a on the left. */
function holesOn(lv: Level, a: Point, b: Point, z: number): { hole: Hole; of: Opening }[] {
  const L = gap(a, b), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], walls = wallsOf(lv);
  const at = (p: Point) => ({ s: (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1], d: Math.abs((p[1] - a[1]) * u[0] - (p[0] - a[0]) * u[1]) });
  return (lv.openings ?? []).flatMap((o, i) => {
    // a curved wall is many flat ones here, and a window in it is cut into as many
    const door = o.kind === 'door' || (o.kind === undefined && o.sill === undefined), edge = door ? EDGE : 0;
    let start = 0;
    const part = straights(walls[o.wall], 0).map((w) => { const s0 = start; start += w.length; return { w, s0 }; }).map(({ w, s0 }) => {
      const k = walls[o.wall].length / start, v = [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length], bent = !!walls[o.wall].bow;
      const ends = [o.at, o.at + o.width].map((s) => s / k - s0).map((s) => (bent ? Math.max(0, Math.min(w.length, s)) : s)).map((s) => at([w.from[0] + v[0] * s, w.from[1] + v[1] * s]));
      return { ends, lo: Math.max(edge, Math.min(ends[0].s, ends[1].s)), hi: Math.min(L - edge, Math.max(ends[0].s, ends[1].s)) };
    }).find(({ ends, lo, hi }) => Math.max(ends[0].d, ends[1].d) <= 0.01 && hi - lo >= 0.02);
    if (!part) return [];
    const { lo, hi } = part;
    const low = z + (o.sill ?? 0), top = low + o.height, on = (s: number, h: number): P3 => [a[0] + u[0] * s, a[1] + u[1] * s, h];
    return [{ of: o, hole: { type: door ? (o.door === 'sliding' ? 'SlidingDoor' as const : 'NonSlidingDoor' as const) : 'FixedWindow' as const, name: `${door ? 'Door' : 'Window'} ${o.tag ?? i + 1}`, points: [on(lo, low), on(hi, low), on(hi, top), on(lo, top)] } }];
  });
}

/** A loop's area as an arrow standing on it. Round a closed room these add up to nothing. */
export function facing(p: P3[]): P3 {
  const n: P3 = [0, 0, 0];
  for (let j = 1; j + 1 < p.length; j++) {
    const [u, w] = [p[j], p[j + 1]].map((q) => q.map((v, m) => v - p[0][m]));
    [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]].forEach((v, m) => { n[m] += v / 2; });
  }
  return n;
}

/** The space under a pitched roof: a room of its own, closed by the ceilings of the rooms below, the slopes, and what stands of the outside walls. The roof beyond the walls shades nothing here. */
function loftOver(b: Building, outline: Point[], under: { id: string; shape: Shape }[], z: number, level: number, spaces: Space[], surfaces: Surface[]) {
  const { slopes } = roofOf(b)!, id = 'loft', own: Surface[] = [], turn = (r: Point[]) => [...r].reverse();
  for (const r of under) for (const ring of whole(r.shape)) own.push({ type: 'Ceiling', rooms: [r.id, id], holes: [], points: ring.map((p): P3 => [...p, z]) });
  for (const ring of without([outline, []], under.map((r) => r.shape)).flatMap(whole)) own.push({ type: 'Ceiling', rooms: [id, id], holes: [], points: turn(ring).map((p): P3 => [...p, z]) }); // over ducts and gaps
  const parts = slopes.map((s) => ({ low: s.low, rings: both([[outline, []]], [[s.outline, []]]).flatMap(whole) }));
  for (const { low, rings } of parts) for (const ring of rings) own.push({ type: 'Roof', rooms: [id], holes: [], points: ring.map((p): P3 => [...p, low(p)]) });
  const corners = parts.flatMap((s) => s.rings.flat());
  outline.forEach((p, i) => { // each wall up to the roof: its top edge bends where the slope over it changes
    const q = outline[(i + 1) % outline.length], ways = edges([p, q], corners); // there and back again: the first half is the way there
    const stops = [p, ...ways.slice(0, ways.length / 2).map(([, c]) => c).filter((c) => gap(c, p) > SNAP && gap(c, q) > SNAP), q].filter((c, k, all) => !k || gap(c, all[k - 1]) > SNAP);
    const up = stops.map((c, k): P3 => { const m = k ? stops[k - 1] : stops[1], at: Point = [(c[0] + m[0]) / 2, (c[1] + m[1]) / 2]; return [...c, (parts.find((s) => s.rings.some((r) => touches(r, at))) ?? parts[0]).low(c)]; });
    const points: P3[] = [[...p, z], [...q, z], ...up.reverse()].filter((c, k, all) => !k || Math.hypot(...c.map((v, m) => v - all[k - 1][m])) > SNAP) as P3[];
    while (points.length > 2 && Math.hypot(...points[0].map((v, m) => v - points.at(-1)![m])) < SNAP) points.pop();
    if (points.length > 2 && Math.hypot(...facing(points)) > 0.001) own.push({ type: 'ExteriorWall', rooms: [id], holes: [], points });
  });
  surfaces.push(...own);
  const volume = own.reduce((v, s) => { const f = facing(s.points), k = s.rooms[0] === id ? 1 : -1; return v + (k * (s.points[0][0] * f[0] + s.points[0][1] * f[1] + (s.points[0][2] - z) * f[2])) / 3; }, 0);
  spaces.push({ id, name: 'Roof space', level, area: area(outline), height: Math.max(...own.flatMap((s) => s.points.map((p) => p[2]))) - z, volume, loft: true });
}
/** Whether a point lies on the edge of a shape. */
const touches = (ring: Point[], c: Point) => ring.some((p, i) => { const q = ring[(i + 1) % ring.length], L = gap(p, q) || 1; return Math.abs(gap(p, c) + gap(c, q) - L) < 1e-6; });

export function energyOf(b: Building): Energy {
  const slab = b.slab ?? 0.2, ground = b.site?.[0]?.level ?? 0, spaces: Space[] = [], surfaces: Surface[] = [], doubts: string[] = [];
  let z = b.base ?? 0, below: { id: string; shape: Shape }[] = [];
  b.levels.forEach((lv, level) => {
    const height = lv.height + (b.roof && level === b.levels.length - 1 ? 0 : slab), top = z + height, corners: Point[] = [];
    const snap = (p: Point): Point => { const c = corners.find((k) => gap(k, p) < SNAP); if (!c) corners.push(p); return c ?? p; };
    const outline = outlineOf(lv);
    outline.forEach(snap);
    const here = roomsOf(b, lv, 'centres').map((r: Room, i) => {
      const shape: Shape = [r.outline.map(snap), r.holes.map((h) => h.map(snap))], id = `room-${level + 1}-${i + 1}`;
      spaces.push({ id, name: [r.number, r.name].filter(Boolean).join(' ') || `${lv.name}, room ${i + 1}`, level, area: net(shape), height, volume: net(shape) * height });
      return { id, shape };
    });
    const missed = area(outline) - here.reduce((s, r) => s + net(r.shape), 0);
    if (Math.abs(missed) > 0.05) doubts.push(`${lv.name}: ${Math.abs(missed).toFixed(1)} m² of the floor is in no room (ducts and gaps between walls)`);

    // walls: an edge that a neighbour has the other way round is shared, one along the outline is outside
    const sides = here.flatMap(({ id, shape: [o, h] }) => [o, ...h].flatMap((ring) => edges(ring, corners)).map(([p, q]) => ({ id, p, q })));
    const used = new Set<number>(), shown = new Map<Opening, number>();
    const outer = edges(outline, corners);
    sides.forEach(({ id, p, q }, i) => {
      if (used.has(i)) return;
      const j = sides.findIndex((s, k) => k !== i && !used.has(k) && gap(s.p, q) < SNAP && gap(s.q, p) < SNAP);
      if (j >= 0) used.add(j);
      const outside = j < 0 && outer.some(([a, c]) => (gap(a, p) < SNAP && gap(c, q) < SNAP) || (gap(a, q) < SNAP && gap(c, p) < SNAP));
      const holes = holesOn(lv, p, q, z);
      holes.forEach(({ of, hole }) => shown.set(of, (shown.get(of) ?? 0) + (hole.type === 'FixedWindow' ? 0 : 2 * EDGE) + gap(hole.points[0].slice(0, 2) as Point, hole.points[1].slice(0, 2) as Point)));
      surfaces.push({ // the room is on the left of p-q, so this loop faces away from it
        type: !outside ? 'InteriorWall' : (z + top) / 2 < ground - 0.01 && !holes.length ? 'UndergroundWall' : 'ExteriorWall',
        rooms: j >= 0 ? [id, sides[j].id] : outside ? [id] : [id, id], // a gap between walls: nothing is known behind it, so no heat goes through
        points: [[...p, z], [...q, z], [...q, top], [...p, top]], holes: holes.map((h) => h.hole),
      });
    });
    const lost = (lv.openings ?? []).filter((o) => (shown.get(o) ?? 0) < o.width * 0.998 - 0.01).length;
    if (lost) doubts.push(`${lv.name}: ${lost} ${lost === 1 ? 'door or window is' : 'doors or windows are'} left out or cut short, in walls that end inside a room or stand in no room's side`);

    // floors and roofs: where a room lies over another they share a floor, and what is left over meets the ground or the air
    const flat = (type: Kind, rooms: string[], parts: Shape[], h: number, up: boolean) => parts.flatMap(whole).forEach((ring) => surfaces.push({ type, rooms, holes: [], points: (up ? ring : [...ring].reverse()).map((p): P3 => [...p, h]) }));
    for (const lower of below) for (const upper of here) flat('InteriorFloor', [upper.id, lower.id], both([lower.shape], [upper.shape]), z, false);
    for (const lower of below) flat(z < ground - 0.01 ? 'UndergroundCeiling' : 'Roof', [lower.id], without(lower.shape, here.map((r) => r.shape)), z, true);
    for (const upper of here) flat(level || z > ground + 0.5 ? 'ExposedFloor' : z < ground - 0.5 ? 'UndergroundSlab' : 'SlabOnGrade', [upper.id], below.length ? without(upper.shape, below.map((r) => r.shape)) : [upper.shape], z, false);
    if (level === b.levels.length - 1 && b.roof) loftOver(b, outline, here, top, level, spaces, surfaces);
    else if (level === b.levels.length - 1) for (const r of here) flat(top < ground - 0.01 ? 'UndergroundCeiling' : 'Roof', [r.id], [r.shape], top, true);
    below = here;
    z = top;
  });
  const round = new Map(spaces.map((s) => [s.id, [0, 0, 0]]));
  for (const s of surfaces) s.rooms.forEach((r, k) => facing(s.points).forEach((v, m) => { round.get(r)![m] += k ? -v : v; }));
  for (const s of spaces) if (Math.hypot(...round.get(s.id)!) > 0.02) doubts.push(`${s.name}: its walls do not quite meet, so it is not closed. Look at its corners on the drawing`);
  return { spaces, surfaces, doubts };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const BUILT = { ExteriorWall: 'Outside wall', UndergroundWall: 'Wall against the ground', InteriorWall: 'Inside wall', Roof: 'Roof', UndergroundCeiling: 'Roof under the ground', InteriorFloor: 'Floor between storeys', Ceiling: 'Ceiling under the roof space', ExposedFloor: 'Floor over open air', SlabOnGrade: 'Floor on the ground', UndergroundSlab: 'Basement floor' };
/** What a surface is called in the file: short, because ESP-r tells names apart by their first twelve letters. */
const called = (s: Surface, i: number) => `${s.type.endsWith('Wall') ? (s.type === 'InteriorWall' ? 'Inside' : 'Wall') : s.type === 'Roof' ? 'Roof' : s.type.endsWith('Ceiling') ? 'Ceiling' : 'Floor'} ${i + 1}`;

/** The file. North is up (y) in it: the plan is turned by the building's `north`. */
export function toGbXml(b: Building): string {
  const { spaces, surfaces, doubts } = energyOf(b), a = ((b.north ?? 0) * Math.PI) / 180, [sin, cos] = [Math.sin(a), Math.cos(a)];
  const n = (v: number) => String(+v.toFixed(5) || 0);
  const loop = (pts: P3[]) => `<PolyLoop>${pts.map(([x, y, z]) => `<CartesianPoint>${[x * cos - y * sin, x * sin + y * cos, z].map((v) => `<Coordinate>${n(v)}</Coordinate>`).join('')}</CartesianPoint>`).join('')}</PolyLoop>`;
  const built = [...new Set(surfaces.map((s) => s.type))];
  const shell = (id: string) => surfaces.flatMap((s) => s.rooms[0] === id ? [loop(s.points), ...(s.rooms[1] === id ? [loop([...s.points].reverse())] : [])] : s.rooms[1] === id ? [loop([...s.points].reverse())] : []).join('');
  const about = `Rooms are measured to the middle of their walls and from floor to floor. What walls, floors and glass are made of is not in the drawing: set it in your energy program. ${doubts.join('. ')}`.trim();
  const brief = b.name.length > 32 ? b.name.slice(0, 32).replace(/\W+\w*$/, '') || b.name.slice(0, 32) : b.name; // ESP-r stops at a longer one; the whole name is the campus's
  const file = `<?xml version="1.0" encoding="UTF-8"?>
<gbXML xmlns="http://www.gbxml.org/schema" version="7.03" temperatureUnit="C" lengthUnit="Meters" areaUnit="SquareMeters" volumeUnit="CubicMeters" useSIUnitsForResults="true" SurfaceReferenceLocation="Centerline">
<Campus id="campus"><Name>${esc(b.name)}</Name><Description>${esc(about)}</Description>
<Building id="building" buildingType="Unknown"><Name>${esc(brief)}</Name><Area>${n(spaces.reduce((s, r) => s + (r.loft ? 0 : r.area), 0))}</Area>
${b.levels.map((lv, i) => `<BuildingStorey id="storey-${i + 1}"><Name>${esc(lv.name)}</Name><Level>${n((b.base ?? 0) + b.levels.slice(0, i).reduce((h, l) => h + l.height + (b.slab ?? 0.2), 0))}</Level></BuildingStorey>`).join('\n')}
${spaces.map((s) => `<Space id="${s.id}" buildingStoreyIdRef="storey-${s.level + 1}"${s.loft ? ' conditionType="Unconditioned"' : ''}><Name>${esc(s.name)}</Name><Area>${n(s.area)}</Area><Volume>${n(s.volume)}</Volume><ShellGeometry id="shell-${s.id}" unit="Meters"><ClosedShell>${shell(s.id)}</ClosedShell></ShellGeometry></Space>`).join('\n')}
</Building>
${surfaces.map((s, i) => `<Surface id="surface-${i + 1}" surfaceType="${s.type}" constructionIdRef="${s.type}" exposedToSun="${['ExteriorWall', 'Roof'].includes(s.type)}">${s.rooms.map((r) => `<AdjacentSpaceId spaceIdRef="${r}"/>`).join('')}<PlanarGeometry>${loop(s.points)}</PlanarGeometry>${s.holes.map((h, k) => `<Opening id="opening-${i + 1}-${k + 1}" openingType="${h.type}"><PlanarGeometry>${loop(h.points)}</PlanarGeometry><Name>${esc(h.name)}</Name></Opening>`).join('')}<Name>${called(s, i)}</Name></Surface>`).join('\n')}
</Campus>
${built.map((t) => `<Construction id="${t}"><Name>${BUILT[t]}</Name></Construction>`).join('\n')}
</gbXML>
`;
  // Some programs (ESP-r is one) read this format line by line, as Revit writes it: one part to a line, and a surface's name after the rooms it stands between.
  let deep = 0;
  return file.replace(/>\s*</g, '>\n<').split('\n').map((l) => {
    if (l.startsWith('</')) deep--;
    const line = '  '.repeat(deep) + l;
    if (/^<\w[^>]*[^/]>$/.test(l)) deep++;
    return line;
  }).join('\n');
}
