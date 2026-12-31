'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, Fixture, Piece, Point } from '@/lib/building';
import { LEAF } from '@/lib/look';
import { doorOf, shapeOf as madeOf, type Shape } from '@/lib/shapes';

// The pieces of a building as bodies with a surface: one by one, as the crew puts them up, or as few bodies as will do for someone who walks inside.

const v2 = (pts: Point[]) => pts.map(([x, y]) => new THREE.Vector2(x, y));
/** A flat area of the plan, with its holes. */
export const areaOf = (outline: Point[], holes: Point[][] = []) => { const shape = new THREE.Shape(v2(outline)); shape.holes = holes.map((h) => new THREE.Path(v2(h))); return shape; };

function shapeOf(p: Piece): THREE.BufferGeometry {
  if (p.kind === 'slab') return new THREE.ExtrudeGeometry(areaOf(p.outline, p.holes), { depth: p.thickness, bevelEnabled: false });
  if (p.kind !== 'solid') return new THREE.BoxGeometry(...p.size);
  // sloping sides: each flat face its own fan of triangles, so its edges stay sharp
  const flat = (f: number[]) => { // a face may have a corner that points inwards, so it is cut into triangles as it lies, seen along the axis it faces most
    const at = f.map((i) => p.points[i]), n = at.reduce((s, a, i) => { const z = at[(i + 1) % at.length]; return [s[0] + a[1] * z[2] - a[2] * z[1], s[1] + a[2] * z[0] - a[0] * z[2], s[2] + a[0] * z[1] - a[1] * z[0]]; }, [0, 0, 0]), k = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs))), [u, v] = [(k + 1) % 3, (k + 2) % 3];
    return THREE.ShapeUtils.triangulateShape(at.map((a) => new THREE.Vector2(a[u], n[k] > 0 ? a[v] : -a[v])), []).flatMap((t) => t.map((i) => f[i]));
  };
  const g = new THREE.BufferGeometry(), at = p.faces.flatMap(flat).flatMap((i) => { const [x, y, z] = p.points[i]; return [x, z, -y]; });
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.computeVertexNormals();
  return g;
}
/** Where it goes. A slab is drawn in plan (x, y): turning it -90 degrees about x puts plan y on -z and extrudes upward. */
const placeIn = (p: Piece): { position: [number, number, number]; rotation: [number, number, number] } => p.kind === 'slab' ? { position: [0, p.y, 0], rotation: [-Math.PI / 2, 0, 0] } : p.kind === 'solid' ? { position: [0, 0, 0], rotation: [0, 0, 0] } : { position: p.center, rotation: [0, p.rotY, 0] };

/** A default look (light render outside, white inside, tinted glass, dark aluminium frames), with the building's own colours where its drawings name them. */
export function matsOf(c: NonNullable<Building['colors']>, inside = false) {
  const std = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    outside: std(c.outside ?? '#d6d1c7', 0.9),
    inside: std(c.inside ?? '#f1eee8', 0.85),
    slab: std('#a8a39a', 0.9), flat: std('#8b8478', 0.9), /* a flat roof: in the sun a slab's grey is the paper's own */ roof: std('#8a5a48', 0.85),
    glass: new THREE.MeshStandardMaterial({ color: c.glass ?? '#4f6b7d', roughness: 0.04, metalness: 0.35, transparent: true, opacity: inside ? 0.16 : 0.6, envMapIntensity: 1.4 }), // from inside one looks through it
    frame: std(c.frame ?? '#3b3f44', 0.45, 0.6),
    // ponytail: fittings share six fixed materials; per-item colours when a drawing gives them
    wood: std('#b08a5e', 0.7), fabric: std('#3f444c', 0.95), porcelain: std('#f7f6f2', 0.25), steel: std('#b7bcc2', 0.35, 0.7),
    stone: std('#cfcac0', 0.8), plant: std('#4d7a45', 0.9),
  };
}
export type Mats = ReturnType<typeof matsOf>;
const matOf = (p: Piece): keyof Mats => p.kind === 'slab' ? (p.roof ? 'flat' : 'slab') : p.kind === 'solid' ? (p.of === 'wall' ? 'outside' : 'roof') : p.kind === 'thing' ? p.mat ?? 'wood' : p.kind === 'glass' || p.kind === 'frame' ? p.kind : p.exterior ? 'outside' : 'inside';

/** For the pictures an image model paints over (plates.ts): 1 for the building, 2 for the frames of its windows and 2.5 for the glass in them, 0 for what stands in it. */
const partOf = (m: keyof Mats) => (m === 'glass' ? 2.5 : m === 'frame' ? 2 : m === 'outside' || m === 'inside' || m === 'slab' || m === 'flat' || m === 'roof' ? 1 : 0);

type Drawn = { mat: keyof Mats; geo: THREE.BufferGeometry; position: [number, number, number]; rotation: [number, number, number] };
/** A thing in its own shape, a body for each of its materials. Of which side of which part each corner is goes with it, for the paint of a room (coat.ts). */
export const bodiesOf = (f: Fixture) => { const all = madeOf(f); return all && bodies(all); };
const bodies = (all: Shape[]) => all.map((s) => ({ mat: s.mat, geo: new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(s.position, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(s.normal, 3)).setAttribute('side', new THREE.Float32BufferAttribute(s.side, 4)).setIndex(s.index) }));
/** What is drawn for a piece. Nothing for the second and later boxes of a thing that has a shape of its own: it comes with the first. */
function drawn(p: Piece): Drawn[] {
  if (p.kind === 'thing' && p.made) return p.made === true ? [] : bodiesOf(p.made.f)!.map((x) => ({ ...x, position: (p.made as { at: [number, number, number] }).at, rotation: [0, p.rotY, 0] }));
  if (p.kind === 'thing' && p.leaf) return bodies(doorOf(...p.size)).map((x) => ({ ...x, ...placeIn(p) }));
  return [{ mat: matOf(p), geo: shapeOf(p), ...placeIn(p) }];
}

/** One piece on its own. */
export function Solid({ p, mats }: { p: Piece; mats: Mats }) {
  const all = useMemo(() => drawn(p), [p]);
  useEffect(() => () => all.forEach((x) => x.geo.dispose()), [all]);
  return all.map(({ mat, geo, position, rotation }) => <mesh key={mat} geometry={geo} material={mats[mat]} position={position} rotation={rotation} castShadow={mat !== 'glass'} receiveShadow />);
}

/** For each wall piece, the parts of its two ends (at its far end, and at its near one) that another piece does not stand against, as heights. A face that is hidden so, seen from its edge, would show as a hair of light down the wall. */
function endsOf(parts: Piece[]) {
  type End = { low: number; top: number; thick: number; way: number };
  const at = new Map<string, End[]>(), out = new Map<Piece, [number, number][][]>(), walls = parts.flatMap((p) => (p.kind === 'wall' ? [p] : []));
  const end = (p: (typeof walls)[number], s: 1 | -1) => {
    const [c, n] = [Math.cos(p.rotY), Math.sin(p.rotY)], back = c < -1e-6 || (Math.abs(c) <= 1e-6 && n < 0) ? -1 : 1, a = (Math.atan2(n * back, c * back) + Math.PI) % Math.PI; // one name for a line, whichever way it runs
    return { key: [p.center[0] + (c * s * p.size[0]) / 2, -p.center[2] + (n * s * p.size[0]) / 2, a].map((v) => Math.round(v * 500)).join(), it: { low: p.center[1] - p.size[1] / 2, top: p.center[1] + p.size[1] / 2, thick: p.size[2], way: s * back } };
  };
  for (const p of walls) for (const s of [1, -1] as const) { const { key, it } = end(p, s), l = at.get(key); if (l) l.push(it); else at.set(key, [it]); }
  for (const p of walls) out.set(p, ([1, -1] as const).map((s) => {
    const { key, it } = end(p, s);
    let left: [number, number][] = [[it.low, it.top]];
    for (const o of at.get(key)!) if (o.way !== it.way && o.thick > it.thick - 1e-6) left = left.flatMap(([a, z]): [number, number][] => [[a, Math.min(z, o.low)], [Math.max(a, o.top), z]]).filter(([a, z]) => z - a > 1e-6);
    return left;
  }));
  return out;
}

const TILE = 20, HIGH = 3.5, NEAR = 5; // metres: what is of one material within a tile is one body, so that what is far off or behind one's back is still left out of the picture. Furniture, with its many small faces, goes by smaller tiles

/** The whole building as few bodies as will do. A browser spends its time on how many things it draws, a headset doubly so: it draws everything once for each eye. */
export function Whole({ parts, mats }: { parts: Piece[]; mats: Mats }) {
  const bodies = useMemo(() => {
    const by = new Map<string, { p: Piece; d: Drawn }[]>();
    for (const p of parts) for (const d of drawn(p)) {
      const [x, y, z] = p.kind === 'slab' ? [p.outline[0][0], p.y, p.outline[0][1]] : p.kind === 'solid' ? p.points[0] : p.center, tile = p.kind === 'thing' ? NEAR : TILE, k = [d.mat + (p.kind === 'thing' && p.leaf ? '|leaf' : ''), Math.floor(x / tile), Math.floor(y / HIGH), Math.floor(z / tile), tile].join('|');
      const l = by.get(k), it = { p, d }; if (l) l.push(it); else by.set(k, [it]);
    }
    const m = new THREE.Matrix4(), turn = new THREE.Euler(), ends = endsOf(parts);
    return [...by].map(([k, ps]) => {
      let ids = 0;
      const all = ps.map(({ p, d: { geo: own, position, rotation } }) => {
        let g = own.index && p.kind !== 'thing' ? own.toNonIndexed() : own; // things go into bodies of their own, so theirs can share their corners
        g.deleteAttribute('uv');
        if (p.kind === 'thing') { // the sides of all things in one body are told apart
          const s = g.attributes.side?.array ?? new Float32Array(g.attributes.position.count * 4), [c, n] = [Math.cos(rotation[1]), Math.sin(rotation[1])];
          let most = 0;
          for (let i = 0; i < s.length; i += 4) if (s[i + 3] > 0) { most = Math.max(most, s[i + 3]); s[i + 3] += ids; const [x, z] = [s[i], s[i + 2]]; s[i] = x * c + z * n; s[i + 2] = z * c - x * n; }
          ids += most;
          g.setAttribute('side', new THREE.BufferAttribute(s as Float32Array, 4));
        }
        const seen = p.kind === 'wall' && ends.get(p); // a box starts with its two ends, of six corners each
        if (seen) {
          const { position: at, normal } = g.attributes, pts = [...at.array.slice(36)], ns = [...normal.array.slice(36)], [mid, half] = [position[1], (p.kind === 'wall' ? p.size[1] : 0) / 2];
          seen.forEach((bits, k) => bits.forEach(([a, z]) => { for (let i = k * 6; i < k * 6 + 6; i++) { pts.push(at.getX(i), (at.getY(i) < 0 ? Math.max(a - mid, -half) : Math.min(z - mid, half)), at.getZ(i)); ns.push(normal.getX(i), 0, 0); } }));
          g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3));
        }
        return g.applyMatrix4(m.makeRotationFromEuler(turn.set(...rotation)).setPosition(...position));
      });
      return { k, mat: k.split('|')[0] as keyof Mats, leaf: k.split('|')[1] === 'leaf', geo: mergeGeometries(all) };
    });
  }, [parts]);
  useEffect(() => () => bodies.forEach((x) => x.geo.dispose()), [bodies]);
  return bodies.map(({ k, mat, leaf, geo }) => <mesh key={k} geometry={geo} material={mats[mat]} userData={{ part: leaf ? LEAF : partOf(mat) }} castShadow={mat !== 'glass'} receiveShadow />);
}

/** The building for a file: every piece an object of its own, whatever is on the screen. */
export function objectOf(parts: Piece[], mats: Mats, name: string) {
  const all = new THREE.Group();
  all.name = name;
  for (const p of parts) for (const { mat, geo, position, rotation } of drawn(p)) {
    const mesh = new THREE.Mesh(geo.deleteAttribute('side'), mats[mat]);
    mesh.position.set(...position); mesh.rotation.set(...rotation); all.add(mesh);
  }
  return all;
}
