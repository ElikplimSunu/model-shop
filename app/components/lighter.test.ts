import * as THREE from 'three';
import { expect, test } from 'vitest';
import { lighten, MOST } from './lighter';

const count = (o: THREE.Object3D) => { let n = 0; o.traverse((m) => { if (m instanceof THREE.Mesh) n += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3; }); return n; };

test('a heavy model is made light and keeps its size, its pictures and which side is out', async () => {
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 300, 200)), again = new THREE.Mesh(ball.geometry), all = new THREE.Group().add(ball, again), box = new THREE.Box3().setFromObject(all, true);
  expect(count(all)).toBeGreaterThan(200_000);
  await lighten(all);
  expect(count(all)).toBeLessThanOrEqual(MOST);
  expect(count(all)).toBeGreaterThan(MOST / 2);
  expect(again.geometry).toBe(ball.geometry); // one shape twice stays one shape twice
  const now = new THREE.Box3().setFromObject(all, true);
  for (const side of ['min', 'max'] as const) expect(now[side].distanceTo(box[side])).toBeLessThan(0.005);
  const { position, normal, uv } = ball.geometry.attributes;
  expect([normal.count, uv.count]).toEqual([position.count, position.count]);
  const at = new THREE.Vector3(), out = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    at.fromBufferAttribute(position, i);
    expect(at.length()).toBeCloseTo(0.5, 3);
    expect(out.fromBufferAttribute(normal, i).dot(at.normalize())).toBeGreaterThan(0.99);
    if (Math.abs(at.y) < 0.99) expect(uv.getY(i)).toBeCloseTo(1 - Math.acos(at.y) / Math.PI, 2);
  }
});
test('a light model is left as it is', async () => {
  const box = new THREE.Mesh(new THREE.BoxGeometry()), was = box.geometry;
  await lighten(box);
  expect(box.geometry).toBe(was);
});
