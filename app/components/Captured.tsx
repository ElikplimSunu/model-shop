import { Html, Line } from '@react-three/drei';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { lengthOf, type Held, type Tape } from './Captures';

const DRAWN = 1_500_000; // points drawn at once: more slow a laptop down and show nothing more

/** A capture in the 3D view: its own surface with its photos on it, or its points. `cut`: without its ceiling, to look in from above. */
export function Captured({ h, cut, onPoint }: { h: Held; cut: boolean; onPoint: ((at: THREE.Vector3) => void) | null }) {
  const gl = useThree((s) => s.gl), top = h.lie.up + (h.shape.high - 0.25) * h.scale;
  const points = useMemo(() => {
    if (h.mesh) return null;
    const v = h.shape.points, n = v.length / 3, step = Math.ceil(n / DRAWN), many = Math.ceil(n / step), at = new Float32Array(3 * many), paint = new Uint16Array(3 * many);
    const linear = Uint16Array.from({ length: 256 }, (_, i) => Math.round(65535 * new THREE.Color().setRGB(i / 255, 0, 0, THREE.SRGBColorSpace).r)); // as the drawing library counts light
    for (let i = 0, k = 0; i < n; i += step, k += 3) {
      at.set([v[3 * i], v[3 * i + 2], -v[3 * i + 1]], k);
      const grey = 90 + 130 * Math.max(0, Math.min(1, v[3 * i + 2] / (h.shape.high || 1))); // no colours in the file: darker near the floor
      for (let c = 0; c < 3; c++) paint[k + c] = linear[h.shape.colors ? h.shape.colors[3 * i + c] : Math.round(grey)];
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('color', new THREE.BufferAttribute(paint, 3, true));
    return new THREE.Points(g, new THREE.PointsMaterial({ size: 0.03, vertexColors: true, toneMapped: false }));
  }, [h.shape, h.mesh]);
  const thing = h.mesh ?? points!;
  useEffect(() => () => thing.traverse((o) => { const { geometry, material } = o as THREE.Mesh; geometry?.dispose(); for (const m of material ? [material].flat() : []) m.dispose(); }), [thing]); // out of the graphics card; it comes back by itself when it is shown again
  useEffect(() => { // from the file's own axes to upright, and from plan y to this view's -z
    if (!h.mesh) return;
    const [a, b, c, d, e, f, g, i, j, k, l, m] = h.shape.own;
    h.mesh.matrixAutoUpdate = false; h.mesh.matrix.set(a, b, c, d, j, k, l, m, -e, -f, -g, -i, 0, 0, 0, 1); h.mesh.matrixWorldNeedsUpdate = true;
  }, [h.mesh, h.shape]);
  useEffect(() => {
    gl.localClippingEnabled = true;
    const planes = cut ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), top)] : [];
    thing.traverse((o) => { const m = (o as THREE.Mesh).material; for (const q of m ? [m].flat() : []) { q.clippingPlanes = planes; q.needsUpdate = true; } });
  }, [gl, thing, cut, top]);
  return (
    <group position={[h.lie.x, h.lie.up, -h.lie.y]} rotation={[0, h.lie.turn, 0]} scale={h.scale}>
      <primitive object={thing} onClick={onPoint ? (ev: ThreeEvent<MouseEvent>) => { const seen = ev.intersections.find((q) => !cut || q.point.y < top); if (ev.delta > 4 || !seen) return; ev.stopPropagation(); onPoint(seen.point); } : undefined} />
    </group>
  );
}

/** The two clicked points with the length between them. */
export function TapeLine({ tape }: { tape: Tape }) {
  const at = tape.ends.map(([x, y, z]) => new THREE.Vector3(x, z, -y)), length = lengthOf(tape);
  return (
    <>
      {at.map((p, i) => <Html key={i} position={p} center zIndexRange={[12, 0]}><span className="tape-end" /></Html>)}
      {length !== null && <>
        <Line points={at} color="#c2410c" lineWidth={2.5} depthTest={false} renderOrder={6} />
        <Html position={at[0].clone().add(at[1]).multiplyScalar(0.5)} center zIndexRange={[12, 0]}><span className="dim-label num" data-tape>{length.toFixed(2)} m</span></Html>
      </>}
    </>
  );
}
