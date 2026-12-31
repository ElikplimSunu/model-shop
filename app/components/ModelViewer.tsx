'use client';

import { Canvas, events, useFrame, useLoader, useThree, type CanvasProps } from '@react-three/fiber';
import { ContactShadows, Grid, OrbitControls } from '@react-three/drei';
import { Component, ComponentRef, ReactNode, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { length, scaled } from '@/lib/glb';
import { Crops } from './Sheet';
import { Tool } from './Tools';
import { download } from '@/lib/save';

type Stats = { url: string; w: number; d: number; h: number; tris: number; real: boolean };
type Controls = { target: THREE.Vector3; update(): void; saveState(): void };

const SIDE = 2; // every model is scaled so its longest side is 2 units; the grid and camera are set for that

const darkQuery = '(prefers-color-scheme: dark)';
export const useDark = () => useSyncExternalStore(
  (cb) => { const m = matchMedia(darkQuery); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
  () => matchMedia(darkQuery).matches,
  () => false,
);

let can: boolean | undefined; // asked once, of a canvas that is then let go
const told = new Set<() => void>();
const ask = () => {
  if (can === undefined) { const gl = document.createElement('canvas').getContext('webgl2'); can = !!gl; gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
  return can;
};
/** Whether this browser can draw in 3D here. On a remote desktop it often cannot, and some offices turn it off. */
export const useCan3D = () => useSyncExternalStore((cb) => { told.add(cb); return () => { told.delete(cb); }; }, ask, () => true);

/** The library's own pointer events. It ties them to the view a moment after drawing starts, and a view that was closed in that moment has nothing to tie them to. */
export const pointers: CanvasProps['events'] = (store) => { const own = events(store); return { ...own, connect: (to) => { if (to) own.connect!(to); } }; };

/** A 3D view, or in its place what still works without one. */
export function In3D({ children, instead }: { children: ReactNode; instead: ReactNode }) {
  if (useCan3D()) return <Guard onError={() => { can = false; told.forEach((f) => f()); }}>{children}</Guard>;
  return (
    <div className="empty">
      <h2>No 3D view in this browser</h2>
      <p>It cannot draw in 3D here. That is common on a remote desktop, or where an office has turned WebGL off.</p>
      {instead}
    </div>
  );
}

/** Neutral studio lighting built locally (no HDR download), close to model-viewer's "neutral". */
export function Studio() {
  const gl = useThree((s) => s.gl);
  const env = useMemo(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return tex;
  }, [gl]);
  useEffect(() => () => env.dispose(), [env]);
  return <primitive object={env} attach="environment" />;
}

/**
 * Draws the view only when something in it is different: the camera, a part, a colour. At rest nothing is drawn, so a laptop stays cool,
 * and where there is no graphics card (a remote desktop) the page round the view stays quick. The clock goes on, for the keys and a controller.
 * Whatever changes the scene by hand, and not through React, calls `invalidate`. This stands last in its canvas.
 */
export function AtRest() {
  const get = useThree((s) => s.get), drawn = useRef(new THREE.Matrix4()), now = useRef(new THREE.Matrix4()), more = useRef(0);
  useEffect(() => { get().invalidate(); }); // each time the page gives the canvas anything new, or takes a thing out
  useEffect(() => {
    const el = get().gl.domElement, again = () => get().invalidate();
    el.addEventListener('webglcontextrestored', again); // the graphics card was taken away for a while
    return () => el.removeEventListener('webglcontextrestored', again);
  }, [get]);
  useFrame(({ gl, scene, camera, internal }) => {
    camera.updateMatrixWorld();
    const was = drawn.current.elements, is = now.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    if (internal.frames > 0 || is.some((v, i) => Math.abs(v - was[i]) > 1e-5)) more.current = 2; // twice: an effect may come a moment after the change
    if (!more.current && !gl.xr.isPresenting) return;
    more.current = Math.max(0, more.current - 1);
    drawn.current.copy(now.current);
    gl.render(scene, camera);
  }, 1);
  return null;
}

function Model({ url, wireframe, onStats }: { url: string; wireframe: boolean; onStats: (s: Stats) => void }) {
  const gltf = useLoader(GLTFLoader, url);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as Controls | null, invalidate = useThree((s) => s.invalidate);

  // Stand the model on the grid, scale it to SIDE, aim the camera, and remember that view for Reset. Before the first picture, because its shadow is worked out only once.
  useLayoutEffect(() => {
    const root = gltf.scene;
    root.scale.setScalar(1);
    root.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const k = SIDE / Math.max(size.x, size.y, size.z);
    const c = box.getCenter(new THREE.Vector3());
    root.scale.setScalar(k);
    root.position.set(-c.x * k, -box.min.y * k, -c.z * k);

    let tris = 0;
    root.traverse((o) => {
      const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null;
      if (g) tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    });
    onStats({ url, w: size.x, d: size.z, h: size.y, tris, real: gltf.asset.extras?.trueSize === true });

    // Back the camera off until the whole model fits the narrower of the two fields of view (phones are tall).
    const h = size.y * k;
    const cam = camera as THREE.PerspectiveCamera;
    const vFov = THREE.MathUtils.degToRad(cam.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * cam.aspect);
    const radius = size.clone().multiplyScalar(k / 2).length();
    const dist = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * 1.1; // a margin for the readout and tools
    cam.position.copy(new THREE.Vector3(1, 0.7, 1).normalize().multiplyScalar(dist)).add(new THREE.Vector3(0, h / 2, 0));
    if (controls) { controls.target.set(0, h / 2, 0); controls.update(); controls.saveState(); }
  }, [gltf, url, camera, controls, onStats]);

  useEffect(() => {
    gltf.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => { (x as THREE.MeshStandardMaterial).wireframe = wireframe; });
    });
    invalidate();
  }, [gltf, wireframe, invalidate]);

  return <primitive object={gltf.scene} />;
}

class Guard extends Component<{ children: ReactNode; onError: (e: Error) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: Error) { this.props.onError(e); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Axo() {
  return (
    <svg className="axo" viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      <path d="M60 14 L104 38 L104 86 L60 110 L16 86 L16 38 Z" />
      <path d="M16 38 L60 62 L104 38 M60 62 L60 110" />
      <path className="hidden-edge" d="M60 14 L60 62" opacity="0.5" />
      <line x1="10" y1="94" x2="54" y2="118" strokeWidth="0.8" />
      <line x1="66" y1="118" x2="110" y2="94" strokeWidth="0.8" />
    </svg>
  );
}

/** The name of the file, without its ending. "chair.jpg" -> "chair"; a 500-character prompt -> its first 40 safe characters. */
const stem = (label: string) =>
  label.replace(/\.(jpe?g|png|webp|glb)$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'model';

/** One measurement of the object. Any of the three may be typed, and the other two follow from the shape. */
function Side({ label, metres, onSet }: { label: string; metres: number | null; onSet: (metres: number) => void }) {
  const was = metres === null ? '' : (metres * 100).toFixed(1), box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current!.value = was; }, [was]); // written into the same box, so that going to the next one by Tab is not interrupted
  const done = (el: HTMLInputElement) => { const v = length(el.value); if (v && el.value.trim() !== was) onSet(v); else el.value = was; };
  return <label className="metres">{label}<input ref={box} type="text" autoComplete="off" defaultValue={was} onBlur={(e) => done(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') done(e.currentTarget); }} /></label>;
}

export interface ViewerProps {
  url: string | null;
  name: string;
  bytes?: number;
  reference?: string;
  busy: boolean;
  /** The clock of the job at work, shown where its model will be. */
  waiting?: ReactNode;
  /** How many metres one unit of the file is, once a person has given a measurement. */
  metres?: number;
  onMetres: (metres: number) => void;
  /** Puts it into the building that is open on Buildings. */
  onPlace: () => void;
  going: boolean;
  onOpenSample: () => void;
  onError: (message: string) => void;
}

export default function ModelViewer({ url, name, bytes, reference, busy, waiting, metres, onMetres, onPlace, going, onOpenSample, onError }: ViewerProps) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [wire, setWire] = useState(false);
  const [spin, setSpin] = useState(false);
  const dark = useDark(), can3D = useCan3D(), sides = useRef<HTMLDivElement>(null), [unsized, setUnsized] = useState(''); // unsized: the model that was to go into the building without a size
  const shown = stats && stats.url === url ? stats : null;
  const real = metres ?? (shown?.real ? 1 : null); // a model made from a photo has no size until someone gives one
  const f = (n: number) => (n / Math.max(shown!.w, shown!.d, shown!.h)).toFixed(2);
  const save = async () => {
    try { download(await scaled(await (await fetch(url!)).blob(), real!), stem(name), 'glb', ''); } catch { onError('The model could not be saved at that size.'); }
  };

  return (
    <section className="view" aria-label="3D view">
      {url && can3D && (
        <div className="viewbar top">
          <b className="what">{name}</b>
          <span className="get"><button type="button" disabled={going || !shown} onClick={() => { if (real !== null) return onPlace(); setUnsized(url); sides.current?.querySelector<HTMLInputElement>('label:last-of-type input')?.focus(); }}>{going ? 'Getting it ready…' : 'Put it in the building'}</button>
              {metres ? <button type="button" disabled={!shown} onClick={save}>Download .glb</button> : <a href={url} download={`${stem(name)}.glb`}>Download .glb</a>}</span>
        </div>
      )}
      {url && (
        <div className="desk">
        {can3D && (
          <div className="tools" role="group" aria-label="Tools">
            <Tool icon="turn" on={spin} off={!shown} onClick={() => setSpin(!spin)}>Turntable</Tool>
            <Tool icon="wires" on={wire} off={!shown} onClick={() => setWire(!wire)}>Wireframe</Tool>
            <Tool icon="home" off={!shown} onClick={() => controls.current?.reset()}>Reset view</Tool>
          </div>
        )}
        <div className="stage">
        <In3D instead={<><p>The model is made all the same, for another program to open.</p><a className="second" href={url} download={`${stem(name)}.glb`}>Download .glb</a></>}>
        <Canvas events={pointers} dpr={[1, 2]} camera={{ fov: 40, position: [3.3, 2.9, 3.3] }}
          onCreated={({ gl }) => { gl.toneMapping = THREE.NeutralToneMapping; }}>
          <Studio />
          <directionalLight position={[3, 5, 2]} intensity={0.8} />
          <Grid infiniteGrid cellSize={0.25} sectionSize={1} cellThickness={0.6} sectionThickness={1}
            cellColor={dark ? '#2f302b' : '#c9c2b2'} sectionColor={dark ? '#4a4a42' : '#a49c89'}
            fadeDistance={14} fadeStrength={1.5} position={[0, -0.002, 0]} />
          <Guard key={url} onError={() => onError('That file could not be opened as a 3D model.')}>
            <Suspense fallback={null}>
              <Model url={url} wireframe={wire} onStats={setStats} />
              <ContactShadows position={[0, 0, 0]} scale={5} blur={2.4} far={2.5} opacity={dark ? 0.6 : 0.4} resolution={256} frames={1} />
            </Suspense>
          </Guard>
          <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08}
            minDistance={1.2} maxDistance={14} autoRotate={spin} autoRotateSpeed={1.2} />
          <AtRest />
        </Canvas>
        </In3D>
        {can3D && <Crops no="02">View · perspective</Crops>}
        {can3D && !shown && <p className="reading" role="status">Reading model…</p>}
        {busy && <p className="busy-tag" role="status">Making a new model…</p>}
        {reference && can3D && (
          <figure className="ref">
            {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
            <img src={reference} alt="The source photo" />
            <figcaption>Source photo</figcaption>
          </figure>
        )}
        </div>
        </div>
      )}

      {!url && (
        <div className={`empty ${busy ? 'drawing' : ''}`}>
          <Crops no="02">View · perspective</Crops>
          <Axo />
          {busy ? (
            <>
              <h2>Making your model</h2>
              {waiting}
            </>
          ) : (
            <>
              <h2>Nothing on the sheet yet</h2>
              <p>Add a photo or describe an object, then press Generate.</p>
              <button type="button" className="second" onClick={onOpenSample}>Open the sample mug</button>
            </>
          )}
        </div>
      )}

      {url && shown && (
        <>
          <div className="truesize" role="group" aria-label="Real size" ref={sides}>
            {([['Width', shown.w], ['Depth', shown.d], ['Height', shown.h]] as const).map(([label, n]) => (
              <Side key={url + label} label={label} metres={real === null ? null : n * real} onSet={(v) => onMetres(v / n)} />
            ))}
            <span>cm</span>
            <p role={real === null && unsized === url ? 'alert' : undefined}>{real !== null ? 'The .glb is saved at this size.' : unsized === url ? 'How big is it really? Type one measurement, and then it can go into the building.' : 'Type one real measurement and the other two follow.'}</p>
          </div>
          <p className="sizes">{real === null && <><b className="num">{f(shown.w)} × {f(shown.d)} × {f(shown.h)}</b> width, depth, height as proportions, </>}<span className="num">{Math.round(shown.tris).toLocaleString('en-US')}</span> triangles{bytes ? `, ${(bytes / 1024 / 1024).toFixed(1)} MB` : ''}</p>
        </>
      )}
    </section>
  );
}
