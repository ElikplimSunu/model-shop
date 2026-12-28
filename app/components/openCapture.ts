import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { readCloud } from '@/lib/as-built';
import { pointsOn } from '@/lib/capture';
import { BASE } from '@/lib/site';

/** What a capture file holds: points, their colours, and the surface itself when it has one. Nothing is sent anywhere. */
export type Opened = { points: Float64Array; colors: Uint8Array | null; mesh: THREE.Group | null };

/** Open a .glb, .ply or .xyz file. Throws an Error with words for the page. */
export async function openCapture(file: File): Promise<Opened> {
  const bytes = await file.arrayBuffer();
  if (new TextDecoder('latin1').decode(bytes.slice(0, 4)) !== 'glTF') return { ...readCloud(bytes), mesh: null };
  const draco = new DRACOLoader().setDecoderPath(`${BASE}/draco/`), loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
  try {
    const { scene } = await loader.parseAsync(bytes, '').catch(() => { throw new Error('This .glb file could not be opened. Save it again from the app that made it.'); });
    scene.updateMatrixWorld(true);
    const all: Float64Array[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh, cloud = o as THREE.Points; if (!mesh.isMesh && !cloud.isPoints) return;
      const g = mesh.geometry.clone().applyMatrix4(o.matrixWorld), at = g.attributes.position;
      all.push(mesh.isMesh ? pointsOn(plain(at), g.index?.array ?? null) : Float64Array.from(plain(at)));
      // the light is in the photos already, so none is added
      const soft = (m: THREE.Material) => { const { map = null, color, vertexColors } = m as THREE.MeshStandardMaterial; return new THREE.MeshBasicMaterial({ map, color, vertexColors, side: THREE.DoubleSide, toneMapped: false }); };
      if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(soft) : soft(mesh.material);
    });
    const points = new Float64Array(all.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of all) { points.set(p, i); i += p.length; }
    if (points.length < 3 * 2000) throw new Error('There is too little in this .glb file to be a capture of a building.');
    return { points, colors: null, mesh: scene };
  } finally { draco.dispose(); }
}

/** Corners as plain numbers in a row: a compressed file may keep them as small whole numbers, or among other things. */
function plain(at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): ArrayLike<number> {
  if (!at.normalized && 'array' in at && at.array instanceof Float32Array && !('data' in at)) return at.array;
  const out = new Float32Array(3 * at.count); for (let i = 0; i < at.count; i++) { out[3 * i] = at.getX(i); out[3 * i + 1] = at.getY(i); out[3 * i + 2] = at.getZ(i); } return out;
}
