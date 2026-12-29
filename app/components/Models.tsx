'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Building, Fixture, Piece } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { MOST_FACES, type Shape } from '@/lib/ifc-shape';
import { sha256 } from '@/lib/sha256';
import { BASE } from '@/lib/site';
import { lighten, lighter } from './lighter';
import { find, keep } from './shelf';

// Things that somebody brings in as a .glb file, such as one from the Objects page. The building's numbers name the file by its fingerprint;
// the file itself stays in this browser. Where it is not at hand, a plain box as big stands in its place. One with very many triangles stands there with fewer.

type Model = { body: THREE.Group; size: [number, number, number] }; // standing on zero, its middle over zero; width, depth and height as the file has them
const models = new Map<string, Model | null>(), heard = new Set<() => void>(); // null: looked for, and not here
let turn = 0;
const know = (id: string, m: Model | null) => { models.set(id, m); turn++; heard.forEach((f) => f()); };

async function open(bytes: ArrayBuffer, light = true): Promise<Model> {
  const draco = new DRACOLoader().setDecoderPath(`${BASE}/draco/`), loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
  try {
    const { scene } = await loader.parseAsync(bytes, ''), box = new THREE.Box3().setFromObject(scene, true), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    if (box.isEmpty() || !(size.x > 1e-4 && size.z > 1e-4 && size.y > 1e-4)) throw new Error('empty');
    if (light) await lighten(scene);
    scene.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
    scene.position.sub(new THREE.Vector3(mid.x, box.min.y, mid.z));
    return { body: new THREE.Group().add(scene), size: [size.x, size.z, size.y] };
  } finally { draco.dispose(); }
}

/** Width, depth and height of a .glb file, as it has them. */
export const sizeIn = async (file: Blob) => (await open(await file.arrayBuffer(), false)).size;

/** Opens a .glb file as a thing to put down, as big as the file says: a .glb is in metres. Throws an Error with words for the page. */
export async function bringIn(file: Blob, called: string): Promise<Fixture> {
  const bytes = await file.arrayBuffer();
  if (new TextDecoder('latin1').decode(bytes.slice(0, 4)) !== 'glTF') throw new Error('This is not a .glb file. Other kinds of 3D file can be saved as .glb in the program that made them.');
  const id = await sha256(bytes);
  let m: Model;
  try { m = models.get(id) ?? await open(bytes); } catch { throw new Error('This .glb file could not be opened. Save it again from the program that made it.'); }
  know(id, m); void keep('models', id, bytes);
  const r = (v: number) => Math.max(0.001, Math.round(v * 1000) / 1000);
  return { kind: 'model', name: called.replace(/\.(glb|jpe?g|png|webp)$/i, '').trim().slice(0, 60) || 'Model', file: id, at: [0, 0], size: [r(m.size[0]), r(m.size[1])], h: r(m.size[2]) };
}

/** Which models are at hand, looking for those of this building that are not. It changes when one has come. */
export function useModels(b: Building): number {
  const ids = [...new Set(b.levels.flatMap((lv) => (lv.fixtures ?? []).flatMap((f) => (f.kind === 'model' && f.file ? [f.file] : []))))].sort().join();
  useEffect(() => {
    for (const id of ids.split(',')) if (id && !models.has(id)) { models.set(id, null); void find<ArrayBuffer>('models', id).then(async (bytes) => { if (bytes) know(id, await open(bytes)); }).catch(() => {}); }
  }, [ids]);
  return useSyncExternalStore((on) => { heard.add(on); return () => { heard.delete(on); }; }, () => turn, () => 0);
}
/** Whether a piece is only the box that stands for a model which is there itself. */
export const boxOnly = (p: Piece) => 'of' in p && typeof p.of === 'object' && !!models.get(p.of.file ?? '');
/** Whether the file of a thing is missing in this browser. */
export const missing = (f: Fixture) => f.kind === 'model' && !models.get(f.file ?? '');

/** The model of a thing in the thing's own frame: standing on zero, facing the way a chair does. */
export function modelOf(f: Fixture): THREE.Group | null {
  const m = models.get(f.file ?? '');
  if (!m) return null;
  const body = m.body.clone();
  body.scale.setScalar(f.size[0] / m.size[0]); body.name = f.name ?? 'Model';
  return body;
}
/** Every model of the building where it stands, for the view and for the .glb file. */
export function modelsOf(b: Building, levels: number): THREE.Group {
  const all = new THREE.Group(), floors = floorsOf(b);
  all.name = 'Models';
  b.levels.slice(0, levels).forEach((lv, l) => (lv.fixtures ?? []).forEach((f) => {
    const body = f.kind === 'model' && modelOf(f);
    if (body) { body.position.set(f.at[0], floors[l] + (f.up ?? 0), -f.at[1]); body.rotation.y = ((f.rot ?? 0) * Math.PI) / 180; all.add(body); }
  }));
  return all;
}
export function Models({ b, levels, at }: { b: Building; levels: number; at: number }) {
  const all = useMemo(() => modelsOf(b, levels), [b, levels, at]); // eslint-disable-line react-hooks/exhaustive-deps -- `at` changes when a model has come
  return all.children.length > 0 && <group userData={{ part: 0, owned: true }}><primitive object={all} dispose={null} /></group>; // part: it stands in the building; owned: it wears its own pictures (plates.ts, coat.ts)
}

/** What colour a model has on the whole: its picture, looked at where the model wears it. */
function colourOf(all: THREE.Mesh[]): [number, number, number] {
  const sum = [0, 0, 0], c = new THREE.Color();
  let n = 0;
  for (const { geometry, material } of all) {
    const m = [material].flat()[0] as THREE.MeshStandardMaterial, uv = geometry.attributes.uv, image = m.map?.image as CanvasImageSource & { width: number } | undefined, S = 128;
    let dots: Uint8ClampedArray | null = null;
    if (image && uv) try { const g = Object.assign(document.createElement('canvas'), { width: S, height: S }).getContext('2d', { willReadFrequently: true })!; g.drawImage(image, 0, 0, S, S); dots = g.getImageData(0, 0, S, S).data; } catch { /* its plain colour then */ }
    for (let i = 0; i < geometry.attributes.position.count; i += 7) {
      c.copy(m.color ?? c.set('#999'));
      if (dots) { const at = (v: number) => Math.min(S - 1, Math.floor((v - Math.floor(v)) * S)), k = (at(uv.getY(i)) * S + at(uv.getX(i))) * 4; c.multiply(new THREE.Color().setRGB(dots[k] / 255, dots[k + 1] / 255, dots[k + 2] / 255, THREE.SRGBColorSpace)); }
      sum[0] += c.r; sum[1] += c.g; sum[2] += c.b; n++;
    }
  }
  c.setRGB(sum[0] / n, sum[1] / n, sum[2] / n).convertLinearToSRGB();
  return [c.r, c.g, c.b].map((v) => Math.round(Math.min(1, v) * 1e4) / 1e4) as [number, number, number];
}
const shapes = new Map<string, Promise<Shape | null>>();
/** The shape of a model for the .ifc file: without its picture, in one colour, and much lighter, because the programs that open such a file are made for walls. 1 across; null when that cannot be done. */
const shapeOf = (id: string, m: Model) => {
  if (!shapes.has(id)) shapes.set(id, (async () => {
    const all: THREE.Mesh[] = [];
    m.body.updateMatrixWorld(true);
    m.body.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh)) all.push(o); });
    const bare = all.map((o) => { const g = new THREE.BufferGeometry(), p = o.geometry.attributes.position, at = new THREE.Vector3(), v = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) at.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).multiplyScalar(1 / m.size[0]).toArray(v, i * 3); g.setAttribute('position', new THREE.BufferAttribute(v, 3)); return g.setIndex(o.geometry.index ? [...o.geometry.index.array] : Array.from({ length: p.count }, (_, i) => i)); });
    const whole = mergeVertices(mergeGeometries(bare)!, 1e-4), light = await lighter(whole, MOST_FACES / 2, 1), p = light.attributes.position, index = light.index!.array;
    if (index.length / 3 > MOST_FACES) return null;
    const r = (v: number) => Math.round(v * 1e4) / 1e4;
    const points = Array.from({ length: p.count }, (_, i): [number, number, number] => [r(p.getX(i)), r(-p.getZ(i)), r(p.getY(i))]);
    return { points, faces: Array.from({ length: index.length / 3 }, (_, i): [number, number, number] => [index[i * 3], index[i * 3 + 1], index[i * 3 + 2]]), colour: colourOf(all) };
  })().catch(() => null));
  return shapes.get(id)!;
};
/** The shapes of the models in a building that are at hand in this browser, by their files. */
export async function shapesFor(b: Building): Promise<Record<string, Shape>> {
  const out: Record<string, Shape> = {};
  for (const id of new Set(b.levels.flatMap((lv) => (lv.fixtures ?? []).flatMap((f) => (f.kind === 'model' && f.file ? [f.file] : []))))) {
    if (!models.get(id)) { const bytes = await find<ArrayBuffer>('models', id), m = bytes && await open(bytes).catch(() => null); if (m) know(id, m); }
    const m = models.get(id), shape = m && await shapeOf(id, m);
    if (shape) out[id] = shape;
  }
  return out;
}
