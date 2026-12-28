'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Building, Fixture, Piece } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { sha256 } from '@/lib/sha256';
import { BASE } from '@/lib/site';

// Things that somebody brings in as a .glb file, such as one from the Objects page. The building's numbers name the file by its fingerprint;
// the file itself stays in this browser. Where it is not at hand, a plain box as big stands in its place.

type Model = { body: THREE.Group; size: [number, number, number] }; // standing on zero, its middle over zero; width, depth and height as the file has them
const models = new Map<string, Model | null>(), heard = new Set<() => void>(); // null: looked for, and not here
let turn = 0;
const know = (id: string, m: Model | null) => { models.set(id, m); turn++; heard.forEach((f) => f()); };

/** The files, kept between visits. A browser that keeps nothing still has them until the page is left. */
const shelf = (mode: IDBTransactionMode) => new Promise<IDBObjectStore>((ok, no) => {
  const ask = indexedDB.open('model-shop', 1);
  ask.onupgradeneeded = () => ask.result.createObjectStore('models');
  ask.onsuccess = () => ok(ask.result.transaction('models', mode).objectStore('models'));
  ask.onerror = () => no(ask.error);
});
const keep = async (id: string, bytes: ArrayBuffer) => { try { (await shelf('readwrite')).put(bytes, id); } catch { /* private window, or no space */ } };
const find = async (id: string) => { try { const ask = (await shelf('readonly')).get(id); return await new Promise<ArrayBuffer | undefined>((ok) => { ask.onsuccess = () => ok(ask.result); ask.onerror = () => ok(undefined); }); } catch { return undefined; } };

async function open(bytes: ArrayBuffer): Promise<Model> {
  const draco = new DRACOLoader().setDecoderPath(`${BASE}/draco/`), loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
  try {
    const { scene } = await loader.parseAsync(bytes, ''), box = new THREE.Box3().setFromObject(scene, true), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    if (box.isEmpty() || !(size.x > 1e-4 && size.z > 1e-4 && size.y > 1e-4)) throw new Error('empty');
    scene.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
    scene.position.sub(new THREE.Vector3(mid.x, box.min.y, mid.z));
    return { body: new THREE.Group().add(scene), size: [size.x, size.z, size.y] };
  } finally { draco.dispose(); }
}

/** Opens a .glb file as a thing to put down, as big as the file says: a .glb is in metres. Throws an Error with words for the page. */
export async function bringIn(file: File): Promise<Fixture> {
  const bytes = await file.arrayBuffer();
  if (new TextDecoder('latin1').decode(bytes.slice(0, 4)) !== 'glTF') throw new Error('This is not a .glb file. Other kinds of 3D file can be saved as .glb in the program that made them.');
  const id = await sha256(bytes);
  let m: Model;
  try { m = models.get(id) ?? await open(bytes); } catch { throw new Error('This .glb file could not be opened. Save it again from the program that made it.'); }
  know(id, m); void keep(id, bytes);
  const r = (v: number) => Math.max(0.001, Math.round(v * 1000) / 1000);
  return { kind: 'model', name: file.name.replace(/\.glb$/i, '').slice(0, 60) || 'Model', file: id, at: [0, 0], size: [r(m.size[0]), r(m.size[1])], h: r(m.size[2]) };
}

/** Which models are at hand, looking for those of this building that are not. It changes when one has come. */
export function useModels(b: Building): number {
  const ids = [...new Set(b.levels.flatMap((lv) => (lv.fixtures ?? []).flatMap((f) => (f.kind === 'model' && f.file ? [f.file] : []))))].sort().join();
  useEffect(() => {
    for (const id of ids.split(',')) if (id && !models.has(id)) { models.set(id, null); void find(id).then(async (bytes) => { if (bytes) know(id, await open(bytes)); }).catch(() => {}); }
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
    if (body) { body.position.set(f.at[0], floors[l], -f.at[1]); body.rotation.y = ((f.rot ?? 0) * Math.PI) / 180; all.add(body); }
  }));
  return all;
}
export function Models({ b, levels, at }: { b: Building; levels: number; at: number }) {
  const all = useMemo(() => modelsOf(b, levels), [b, levels, at]); // eslint-disable-line react-hooks/exhaustive-deps -- `at` changes when a model has come
  return all.children.length > 0 && <primitive object={all} dispose={null} />;
}
