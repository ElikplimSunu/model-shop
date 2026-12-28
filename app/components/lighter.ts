import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

/** How many triangles one thing in a building may have. A model made from a photo has 300,000 and more, which is good to look at alone; twenty of them would bring a room to a stop. */
export const MOST = 30_000;
const OFF = 0.02; // of its size: no point of the lighter shape is further from the true one, however many triangles that takes

const drawn = (o: THREE.Object3D): o is THREE.Mesh => o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) && !Array.isArray(o.material) && !Object.keys(o.geometry.morphAttributes).length;
const triangles = (g: THREE.BufferGeometry) => (g.index?.count ?? g.attributes.position.count) / 3;

/** The same shape with fewer triangles: about `most`, more where the shape needs them. Its pictures stay where they were on it. */
export async function lighter(geometry: THREE.BufferGeometry, most: number, off = OFF): Promise<THREE.BufferGeometry> {
  await MeshoptSimplifier.ready;
  const n = geometry.attributes.position.count, read = (name: string, k: number) => { const a = geometry.attributes[name], out = new Float32Array(n * k); for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) out[i * k + c] = a.getComponent(i, c); return out; };
  const index = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: n }, (_, i) => i), goal = Math.floor(most) * 3;
  const guides = ([['normal', 3, 0.2], ['uv', 2, 1]] as const).filter(([name]) => geometry.attributes[name]), wide = guides.reduce((s, [, k]) => s + k, 0), at = read('position', 3), more = new Float32Array(n * wide);
  let from = 0;
  for (const [name, k] of guides) { const v = read(name, k); for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) more[i * wide + from + c] = v[i * k + c]; from += k; }
  const [left] = wide ? MeshoptSimplifier.simplifyWithAttributes(index, at, 3, more, wide, guides.flatMap(([, k, weight]) => Array<number>(k).fill(weight)), null, goal, off) : MeshoptSimplifier.simplify(index, at, 3, goal, off, ['Prune']);
  const [place, count] = MeshoptSimplifier.compactMesh(left), out = new THREE.BufferGeometry(); // it numbers the corners that are left anew, in `left` itself
  for (const [name, a] of Object.entries(geometry.attributes)) {
    const k = a.itemSize, v = new Float32Array(count * k);
    place.forEach((to, i) => { if (to < count) for (let c = 0; c < k; c++) v[to * k + c] = a.getComponent(i, c); });
    out.setAttribute(name, new THREE.BufferAttribute(v, k));
  }
  return out.setIndex(new THREE.BufferAttribute(left, 1));
}

/** Makes a model light enough to stand in a building among others. */
export async function lighten(model: THREE.Object3D, most = MOST) {
  const all: THREE.Mesh[] = [];
  model.traverse((o) => { if (drawn(o)) all.push(o); });
  const now = all.reduce((s, m) => s + triangles(m.geometry), 0);
  if (now <= most) return;
  const done = new Map<THREE.BufferGeometry, THREE.BufferGeometry>(); // one shape may be in the model several times
  for (const m of all) if (!done.has(m.geometry)) done.set(m.geometry, await lighter(m.geometry, Math.max(12, (triangles(m.geometry) * most) / now)));
  for (const m of all) m.geometry = done.get(m.geometry)!;
  for (const heavy of done.keys()) heavy.dispose();
}
