'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, Piece, Point } from '@/lib/building';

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
export function matsOf(c: NonNullable<Building['colors']>) {
  const std = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    outside: std(c.outside ?? '#d6d1c7', 0.9),
    inside: std(c.inside ?? '#f1eee8', 0.85),
    slab: std('#a8a39a', 0.9), roof: std('#8a5a48', 0.85),
    glass: new THREE.MeshStandardMaterial({ color: c.glass ?? '#4f6b7d', roughness: 0.04, metalness: 0.35, transparent: true, opacity: 0.6, envMapIntensity: 1.4 }),
    frame: std(c.frame ?? '#3b3f44', 0.45, 0.6),
    // ponytail: fittings share six fixed materials; per-item colours when a drawing gives them
    wood: std('#b08a5e', 0.7), fabric: std('#3f444c', 0.95), porcelain: std('#f7f6f2', 0.25), steel: std('#b7bcc2', 0.35, 0.7),
    stone: std('#cfcac0', 0.8), plant: std('#4d7a45', 0.9),
  };
}
export type Mats = ReturnType<typeof matsOf>;
const matOf = (p: Piece): keyof Mats => p.kind === 'slab' ? 'slab' : p.kind === 'solid' ? (p.of === 'wall' ? 'outside' : 'roof') : p.kind === 'thing' ? p.mat ?? 'wood' : p.kind === 'glass' || p.kind === 'frame' ? p.kind : p.exterior ? 'outside' : 'inside';

/** One piece on its own. */
export function Solid({ p, mats }: { p: Piece; mats: Mats }) {
  const box = p.kind !== 'slab' && p.kind !== 'solid' && p.size, geo = useMemo(() => (box ? null : shapeOf(p)), [p, box]);
  useEffect(() => () => geo?.dispose(), [geo]);
  const rest = { material: mats[matOf(p)], ...placeIn(p), castShadow: p.kind !== 'glass', receiveShadow: true };
  return box ? <mesh {...rest}><boxGeometry args={box} /></mesh> : <mesh {...rest} geometry={geo!} />;
}

const TILE = 20, HIGH = 3.5; // metres: what is of one material within a tile is one body, so that what is far off or behind one's back is still left out of the picture

/** The whole building as few bodies as will do. A browser spends its time on how many things it draws, a headset doubly so: it draws everything once for each eye. */
export function Whole({ parts, mats }: { parts: Piece[]; mats: Mats }) {
  const bodies = useMemo(() => {
    const by = new Map<string, Piece[]>();
    for (const p of parts) {
      const [x, y, z] = p.kind === 'slab' ? [p.outline[0][0], p.y, p.outline[0][1]] : p.kind === 'solid' ? p.points[0] : p.center, k = [matOf(p), Math.floor(x / TILE), Math.floor(y / HIGH), Math.floor(z / TILE)].join('|');
      const l = by.get(k); if (l) l.push(p); else by.set(k, [p]);
    }
    const m = new THREE.Matrix4(), turn = new THREE.Euler();
    return [...by].map(([k, ps]) => {
      const all = ps.map((p) => {
        const own = shapeOf(p), g = own.index ? own.toNonIndexed() : own, { position, rotation } = placeIn(p);
        g.deleteAttribute('uv');
        return g.applyMatrix4(m.makeRotationFromEuler(turn.set(...rotation)).setPosition(...position));
      });
      return { k, mat: k.split('|')[0] as keyof Mats, geo: mergeGeometries(all) };
    });
  }, [parts]);
  useEffect(() => () => bodies.forEach((x) => x.geo.dispose()), [bodies]);
  return bodies.map(({ k, mat, geo }) => <mesh key={k} geometry={geo} material={mats[mat]} castShadow={mat !== 'glass'} receiveShadow />);
}

/** The building for a file: every piece an object of its own, whatever is on the screen. */
export function objectOf(parts: Piece[], mats: Mats, name: string) {
  const all = new THREE.Group();
  all.name = name;
  for (const p of parts) {
    const { position, rotation } = placeIn(p), mesh = new THREE.Mesh(shapeOf(p), mats[matOf(p)]);
    mesh.position.set(...position); mesh.rotation.set(...rotation); all.add(mesh);
  }
  return all;
}
