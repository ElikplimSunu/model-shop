// What tools/to_ifc.py writes besides the walls, doors, windows, floors and rooms: the rest of what the 3D view shows, ready measured.
import { Color } from 'three';
import { extents, grounds, outlineOf, partsOf, roofOf, type Building } from './building.ts';
import type { Shape } from './ifc-shape.ts';
import { roomCode, SYSTEMS, titleOf, type Codes } from './codes.ts';
import { thingName } from './find.ts';
import { withRooms } from './rooms.ts';
import { chosen } from './surfaces.ts';

export const EXTRAS = { stairs: 'Stairs and landings', furniture: 'Furniture and fittings', parapet: 'Parapet and its glass', site: 'The ground round the building', colours: 'Colours' } as const;
export type Extra = keyof typeof EXTRAS;

/** The kinds of .ifc file, as the page names them. */
export const KINDS = { IFC2X3: 'IFC2X3, to open or link in Revit', IFC4: 'IFC4 Reference View, to look at, measure and check in other programs' } as const;
export type Kind = keyof typeof KINDS;

/** The 3D view's look, with the building's own colours where its drawings name them. */
export const LOOK = { outside: '#d6d1c7', inside: '#f1eee8', slab: '#a8a39a', roof: '#8a5a48', glass: '#4f6b7d', frame: '#3b3f44', wood: '#b08a5e', fabric: '#3f444c', porcelain: '#f7f6f2', steel: '#b7bcc2', stone: '#cfcac0', plant: '#4d7a45', ground: '#b9b6a8' };

export function forIfc(b: Building, without: Extra[] = [], codes: Codes | null = null, shapes: Record<string, Shape> = {}) {
  const on = (x: Extra) => !without.includes(x), e = extents(b), rooms = withRooms(b);
  const stair = (kind: string) => kind === 'stair' || kind === 'landing';
  const coded = (code: string) => (codes && code ? [code, titleOf(codes, code)] : null);
  return {
    ...rooms,
    codes: codes && { name: SYSTEMS[codes.system].name, source: SYSTEMS[codes.system].source, edition: SYSTEMS[codes.system].edition,
      ...Object.fromEntries((['outside', 'inside', 'door', 'window', 'floor', 'roof'] as const).map((k) => [k, coded(codes[k])])) },
    levels: rooms.levels.map((lv) => ({ ...lv, slab: outlineOf(lv), spaces: lv.spaces.map((s) => ({ ...s, finishes: chosen(b, lv, s), code: coded(codes ? roomCode(codes, s.name) : '') })), things: (lv.fixtures ?? []).filter((f) => on(stair(f.kind) ? 'stairs' : 'furniture')).map((f) => ({ kind: f.kind, name: thingName(f), at: f.at, rot: f.rot ?? 0, parts: partsOf(f), ...(f.kind === 'model' && Object.hasOwn(shapes, f.file ?? '') && { shape: f.file, wide: f.size[0], up: f.up ?? 0 }) })) })),
    pitched: roofOf(b) && { slopes: roofOf(b)!.slopes.map(({ outline, points, faces, area }) => ({ outline, points, faces, area })), gables: roofOf(b)!.gables },
    parapet: on('parapet') ? b.parapet ?? 0 : 0,
    ground: on('site') ? grounds(b, Math.max(e.width, e.depth) / 2 + 15).map((g) => ({ ...g, holes: g.holes ?? [] })) : [], // 15 m of it on each side
    shapes,
    look: on('colours') ? Object.fromEntries(Object.entries({ ...LOOK, ...b.colors }).map(([k, css]) => { const { r, g, b: blue } = new Color(css).convertLinearToSRGB(); return [k, [r, g, blue].map((v) => +v.toFixed(4))]; })) : null,
  };
}
