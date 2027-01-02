'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import { ComponentRef, type Dispatch, type Ref, type SetStateAction, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Change } from '@/lib/compare';
import type { Extra, Kind } from '@/lib/ifc';
import FloorPlan, { keyOf, titleOf, type Picked } from './FloorPlan';
import { areaOf, matsOf, objectOf, Solid, Whole } from './Solids';
import { AtRest, In3D, pointers, Studio, useCan3D, useDark } from './ModelViewer';
import { go, newWay, InRoom, Pad, Rooms, useFinger, useFull, useMouse, useStill, Walker, Where } from './Walk';
import { Aim, Find, FloorMap, Trail, useTrip } from './Finding';
import { Finishes, Surfaces, surfacesFor } from './Surfaces';
import { Furnish, Hand, useFurnish, type Use } from './Furnish';
import { useAssistantThere } from '../assistant-there';
import { tab } from '../tab';
import { useObjects } from '../workshop';
import { boxOnly, Models, modelsOf, shapesFor, useModels } from './Models';
import { Headset, putOn, useHeadset } from './Headset';
import { FilmPanel, Filming, useFilm } from './Film';
import { Coats, Imagined, LookPanel, LookSwitch, useLook } from './Look';
import { Captured, TapeLine } from './Captured';
import { lengthOf, type Held, type Tape } from './Captures';
import SheetView, { nextAfter, type Tool } from './SheetView';
import { called, goalFor, goalsOf, longOf } from '@/lib/find';
import { extents, facesOf, grounds, outlineOf, pointOn, wallsOf, type Building, type Piece, type Point } from '@/lib/building';
import { accept, ends, exists, floorsOf, heightOf, loose, markOf, nameOf, partAt, remove, setBow, setOpening, setThickness, why, type Part } from '@/lib/edit';
import Metres from './Metres';
import { Crops } from './Sheet';
import { File, Menu, Tool as Pick } from './Tools';
import { energyOf, toGbXml } from '@/lib/gbxml';
import { doubtOf } from '@/lib/outlines';
import { tablesOf } from '@/lib/quantities';
import { roomsOf, type Room, type Rule } from '@/lib/rooms';
import { linkTo } from '@/lib/link';
import { home, STATIC } from '@/lib/site';
import { free, openPieces, placeOf, roomAt, stands, type Stand } from '@/lib/walk';
import { without as bareOf } from '@/lib/furnish';
import { solidOf, startIn, together } from '@/lib/capture';
import type { Codes } from '@/lib/codes';
import { workbook } from '@/lib/xlsx';
import { download, type FileKind, slug } from '@/lib/save';

type Controls = ComponentRef<typeof OrbitControls>;

/** One piece of ground: catches shadows, and when floors lie below ground, shows the earth see-through over them. */
function Ground({ g, earth, dark }: { g: ReturnType<typeof grounds>[number]; earth: boolean; dark: boolean }) {
  const geo = useMemo(() => new THREE.ShapeGeometry(areaOf(g.outline, g.holes)), [g]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <group position={[0, g.y, 0]} rotation={[-Math.PI / 2, 0, 0]}>{/* plan y onto -z, like the slabs */}
      <mesh geometry={geo} receiveShadow renderOrder={2}><shadowMaterial opacity={dark ? 0.35 : 0.18} /></mesh>
      {earth && ( /* drawn first and writing no depth, so the grid and shadows still show on it */
        <mesh geometry={geo} position={[0, 0, -0.015]} renderOrder={-1}>
          <meshBasicMaterial color={dark ? '#1f201c' : '#e6e1d4'} transparent opacity={dark ? 0.82 : 0.72} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** Shadow area for a building: big enough to hold it and its shadow, small enough to keep the shadow sharp. */
const sunFor = (e: ReturnType<typeof extents>) => ({ reach: Math.max(e.width, e.depth, e.height + e.below) * 1.2 });

/** Late-afternoon sun from the south-west, casting shadows across the whole building. */
function Sun({ e }: { e: ReturnType<typeof extents> }) {
  const { reach } = sunFor(e);
  const target = useMemo(() => new THREE.Object3D(), []);
  const c: [number, number, number] = [(e.minX + e.maxX) / 2, (e.height - e.below) / 2, -(e.minY + e.maxY) / 2];
  return (
    <>
      <primitive object={target} position={c} />{/* in the scene, so the light keeps aiming at the building */}
      <directionalLight target={target} position={[c[0] - reach * 0.6, c[1] + reach * 1.1, c[2] + reach * 0.8]} intensity={1.6} castShadow
        shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-reach} shadow-camera-right={reach} shadow-camera-top={reach} shadow-camera-bottom={-reach}
        shadow-camera-near={0.1} shadow-camera-far={reach * 4} />
    </>
  );
}

/** Daylight round someone who stands in the building: a pale sky and the ground up to the horizon. In a headset there is no page behind the view, and without this there would be nothing but black outside the windows. */
function Outdoors({ at: [x, y, z] }: { at: [number, number, number] }) {
  const geo = useMemo(() => {
    const g = new THREE.SphereGeometry(1, 32, 48), p = g.attributes.position, paint = new Float32Array(p.count * 3), c = new THREE.Color(), [land, haze, sky] = ['#c9ccc5', '#e6eaea', '#a3bed2'].map((v) => new THREE.Color(v));
    for (let i = 0; i < p.count; i++) { const up = p.getY(i); c.copy(haze).lerp(up < 0 ? land : sky, Math.min(1, up < 0 ? -up * 14 : up * 1.5)).toArray(paint, i * 3); }
    return g.setAttribute('color', new THREE.BufferAttribute(paint, 3));
  }, []);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} position={[x, y, z]} scale={FAR_OFF} renderOrder={-10} frustumCulled={false}><meshBasicMaterial vertexColors side={THREE.BackSide} depthWrite={false} toneMapped={false} /></mesh>;
}
const FAR_OFF = 300; // metres

/** Inside, where someone walks. Nothing moves in the building, so its shadows are worked out once, and not again for every picture; and with a roof on, less of the light from all round comes in. */
function Indoors({ of: [parts, captured, models] }: { of: [Piece[], Held[], number] }) {
  const get = useThree((s) => s.get);
  useEffect(() => { const { shadowMap } = get().gl; shadowMap.autoUpdate = false; shadowMap.needsUpdate = true; return () => { shadowMap.autoUpdate = true; }; }, [get, parts, captured, models]);
  useEffect(() => { const { scene } = get(); scene.environmentIntensity = 0.62; return () => { scene.environmentIntensity = 1; }; }, [get]);
  return null;
}

const CREW = ['var(--red)', '#3b82c4', '#3a9a6a', '#d08a1e', '#8a5cc4']; // the site's own colour, plus four
const BUILD = 3; // seconds to put up a building, whatever its size

/**
 * A new building goes up piece by piece while five cursors build it together. Each cursor
 * owns a slice of the plan, cut by angle round the middle, and puts up its own pieces floor by floor, so the
 * crew spreads round the building instead of chasing one point. They fly in from outside and leave when done.
 * Runs once per building, not on every edit, and not at all for people who ask for reduced motion.
 */
function Crew({ run, name, late, onDone, children }: { run: string; name: string; late: React.ReactNode; onDone: (run: string) => void; children: React.ReactNode }) {
  const group = useRef<THREE.Group>(null), after = useRef<THREE.Group>(null);
  const crew = useRef<(THREE.Group | null)[]>([]);
  const look = useRef<(HTMLDivElement | null)[]>([]); // drei's Html ignores a hidden parent, so the cursors fade by style
  const state = useRef({ run: '', t: 0, done: true, jobs: [] as { obj: THREE.Object3D; at: THREE.Vector3 }[][], home: [] as THREE.Vector3[], built: [] as number[] });
  useFrame(({ gl, invalidate }, dt) => {
    const g = group.current, s = state.current;
    if (!g) return;
    if (s.run !== run || !s.done) invalidate(); // pieces come and cursors move without React
    if (s.run !== run) { // a new building: hide it all, share it out, and start
      s.run = run; s.t = 0;
      s.done = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!s.done && g.children.length) {
        const at = g.children.map((c) => c.getWorldPosition(new THREE.Vector3()));
        const box = new THREE.Box3().setFromPoints(at), mid = box.getCenter(new THREE.Vector3());
        const r = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2 + 3, slice = (2 * Math.PI) / CREW.length;
        s.jobs = CREW.map(() => []); s.built = CREW.map(() => 0);
        g.children.forEach((c, i) => { // pieces keep their building order (floor by floor) inside each slice
          c.visible = false;
          s.jobs[Math.floor((Math.atan2(at[i].z - mid.z, at[i].x - mid.x) + Math.PI) / slice) % CREW.length].push({ obj: c, at: at[i] });
        });
        s.home = CREW.map((_, k) => { const a = (k + 0.5) * slice - Math.PI; return new THREE.Vector3(mid.x + Math.cos(a) * r, box.min.y, mid.z + Math.sin(a) * r); });
        crew.current.forEach((c, k) => { if (c) { c.position.copy(s.home[k]); c.userData.to = s.home[k]; } });
        look.current.forEach((d) => { if (d) d.style.opacity = '1'; });
      } else s.done = true;
      if (s.done) onDone(run);
    }
    if (after.current) after.current.visible = s.done || s.t > BUILD; // floors are laid when the walls stand
    if (s.done) { look.current.forEach((d) => { if (d && d.style.opacity !== '0') d.style.opacity = '0'; }); return; }
    s.t += dt;
    const f = Math.min(1, s.t / BUILD);
    s.jobs.forEach((job, k) => { // every cursor works through its own slice at the same pace
      const next = Math.ceil(job.length * f), c = crew.current[k];
      for (let i = s.built[k]; i < next; i++) job[i].obj.visible = true;
      if (next > s.built[k]) gl.shadowMap.needsUpdate = true;
      if (c && next > s.built[k]) c.userData.to = job[next - 1].at;
      s.built[k] = next;
    });
    if (f >= 1) { // all up: each cursor heads back out the way it came, fading as it goes
      crew.current.forEach((c, k) => { if (c) c.userData.to = s.home[k]; });
      if (s.t > BUILD + 0.3) look.current.forEach((d) => { if (d) d.style.opacity = '0'; });
      if (s.t > BUILD + 0.8) { s.done = true; onDone(run); }
    }
    crew.current.forEach((c) => { if (c?.userData.to) c.position.lerp(c.userData.to, Math.min(1, dt * 7)); });
  });
  return <>
    <group ref={group} name={name}>{children}</group>
    <group ref={after}>{late}</group>
    {CREW.map((color, i) => (
    <group key={i} ref={(el) => { crew.current[i] = el; }}>
      <Html zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
        <div ref={(el) => { look.current[i] = el; }} style={{ opacity: 0, transition: 'opacity .4s ease' }}><svg width="22" height="22" viewBox="0 0 24 24" style={{ display: 'block', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.35))' }}>
          <path d="M3 2l7.6 19.2 2.7-8 7.9-2.8z" fill={color} stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" />
        </svg></div>
      </Html>
    </group>
    ))}
  </>;
}

/** Frames the whole building once per size, and saves that view for Reset. `inside`: somebody walks in it, whose eyes are not to be moved; if the size has changed meanwhile, it is framed anew when they come out. */
function Fit({ b, also, own, inside }: { b: Building; also: Held[]; own: boolean; inside: boolean }) {
  const framed = useRef('');
  const size = useThree((s) => s.size);
  const get = useThree((s) => s.get);
  const e = extents(b);
  if (!own && also.length) Object.assign(e, { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, height: 0, below: 0 }); // the model is hidden
  for (const h of also) { // captures stand beside it, or lie on it
    const [w, d, high] = h.shape.size.map((v) => v * h.scale), [c, s] = [Math.abs(Math.cos(h.lie.turn)), Math.abs(Math.sin(h.lie.turn))], [r, q] = [(w * c + d * s) / 2, (w * s + d * c) / 2];
    e.minX = Math.min(e.minX, h.lie.x - r); e.maxX = Math.max(e.maxX, h.lie.x + r); e.minY = Math.min(e.minY, h.lie.y - q); e.maxY = Math.max(e.maxY, h.lie.y + q); e.height = Math.max(e.height, h.lie.up + high);
    e.width = e.maxX - e.minX; e.depth = e.maxY - e.minY;
  }
  const key = `${e.width.toFixed(1)}|${e.depth.toFixed(1)}|${e.height.toFixed(1)}|${e.below.toFixed(1)}|${size.width}x${size.height}`;
  useEffect(() => {
    if (inside || framed.current === key) return;
    framed.current = key;
    const { camera, controls } = get(); // OrbitControls registers itself as the default (makeDefault)
    const cam = camera as THREE.PerspectiveCamera, c = controls as Controls | null;

    const center = new THREE.Vector3((e.minX + e.maxX) / 2, (e.height - e.below) / 2, -(e.minY + e.maxY) / 2);
    const radius = new THREE.Vector3(e.width, e.height + e.below, e.depth).length() / 2;
    const vFov = THREE.MathUtils.degToRad(cam.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * cam.aspect);
    const dist = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * 1.05;
    cam.position.copy(center).add(new THREE.Vector3(1, 0.75, 1).normalize().multiplyScalar(dist));
    cam.near = dist / 100; cam.far = dist * 20; cam.updateProjectionMatrix();
    cam.lookAt(center);
    if (c) { c.target.copy(center); c.update(); c.saveState(); }
  }, [key, inside]); // eslint-disable-line react-hooks/exhaustive-deps -- refit only when the size changes, not on every edit
  return null;
}

/** The lengths of the outside walls, on the ground in front of each. One that the building stands before is left out: it would lie over another wall and read as that one's. */
function Sizes({ labels, edge, top }: { labels: { pos: [number, number, number]; text: string }[]; edge: Point[]; top: number }) {
  const spans = useRef<(HTMLSpanElement | null)[]>([]);
  useFrame(({ camera: { position: eye } }) => labels.forEach(({ pos: [x, y, z] }, i) => {
    const [dx, dy] = [eye.x - x, z - eye.z]; // on the plan, from the label to the eye
    const behind = edge.some(([ax, ay], j) => {
      const [bx, by] = edge[(j + 1) % edge.length], [sx, sy, px, py] = [bx - ax, by - ay, ax - x, ay + z], den = dx * sy - dy * sx;
      const t = (px * sy - py * sx) / den, u = (px * dy - py * dx) / den; // how far along that line, and along this wall, they cross
      return t > 0 && t < 1 && u >= 0 && u <= 1 && y + t * (eye.y - y) < top;
    });
    if (spans.current[i]) spans.current[i]!.style.visibility = behind ? 'hidden' : ''; // not 'visible', which would show it through the plan as well
  }));
  return labels.map((l, i) => <Html key={i} position={l.pos} center zIndexRange={[10, 0]}><span ref={(el) => { spans.current[i] = el; }} className="dim-label num">{l.text}</span></Html>);
}

/** Roof and floors live in the page, so the assistant can change them too; hidden counts top floors, so a taller pasted building shows every floor. */
type Look = { roof: boolean; setRoof: (on: boolean) => void; hidden: number; setHidden: (n: number) => void };
/** The plan: which floor is shown from above (null: the 3D view), and the room picked on it. */
type Above = { rule: Rule; plan: number | null; setPlan: (level: number | null) => void; picked: Picked; setPicked: (p: Picked) => void };

/** Only for a building read from a drawing: its pages, the part that is picked, and what a correction does. */
export type Reading = { src: (picture: number) => string; onSheet: boolean; setOnSheet: (on: boolean) => void; part: Part | null; setPart: (p: Part | null) => void; onEdit: (b: Building) => void; undo: (() => void) | null };

/** The picked part in 3D: a see-through block that shows through the walls in front of it. */
function Picked3D({ b, part }: { b: Building; part: Part }) {
  const lv = b.levels[part.level], { from, to, via = [from, to] } = ends(lv, part), o = part.kind === 'opening' ? lv.openings![part.i] : null;
  const t = (part.kind === 'maybe' ? lv.maybe![part.i][2] : wallsOf(lv)[o ? o.wall : part.i].thickness ?? b.wallThickness) + 0.08, [z, h] = o ? [o.sill ?? 0, o.height] : [0, lv.height];
  return (
    <>{via.slice(1).map((q, i) => { const p = via[i]; return (
      <mesh key={i} position={[(p[0] + q[0]) / 2, floorsOf(b)[part.level] + z + h / 2, -(p[1] + q[1]) / 2]} rotation={[0, Math.atan2(q[1] - p[1], q[0] - p[0]), 0]} renderOrder={5}>
        <boxGeometry args={[Math.hypot(q[0] - p[0], q[1] - p[1]) + (via.length > 2 ? 0 : 0.04), h + 0.02, t]} />
        <meshBasicMaterial color="#e0a800" transparent opacity={0.6} depthTest={false} toneMapped={false} />
      </mesh>
    ); })}</>
  );
}

/** Which way north is, in whole degrees clockwise from up the plan. */
function North({ value, onSet }: { value: number; onSet: (v: number) => void }) {
  const done = (el: HTMLInputElement) => { const v = Number(el.value.replace(',', '.')); if (el.value.trim() && Number.isFinite(v) && v !== value) onSet(((v % 360) + 360) % 360); else el.value = String(value); };
  return <label className="metres" title="Degrees clockwise from straight up the plan. The .ifc and .gbxml files carry it.">North at<input key={value} type="text" inputMode="decimal" aria-label="North, in degrees clockwise from up the plan" defaultValue={value} onBlur={(e) => done(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') done(e.currentTarget); }} />°</label>;
}

/** A size in metres that is typed: it counts on Enter or on leaving the box. */

const within = ({ shape: { size }, lie, scale }: Held, [x, y]: Point) => { const [c, s, dx, dy] = [Math.cos(lie.turn), Math.sin(lie.turn), x - lie.x, y - lie.y]; return Math.abs(dx * c + dy * s) < (size[0] * scale) / 2 && Math.abs(dy * c - dx * s) < (size[1] * scale) / 2; };
const known = new WeakMap<Held, ReturnType<typeof solidOf>>();
/** What stops a person in a capture. It takes a moment to work out, so it is kept until the capture is moved. */
const firm = (h: Held) => { const got = known.get(h) ?? solidOf(h.shape, h.lie, h.scale); known.set(h, got); return got; };
const RAYS = { params: { Points: { threshold: 0.04 } } } as Partial<THREE.Raycaster>; // metres off a captured point that still counts as a click on it
const TOOLS = { wall: 'Drag from one end of the wall to the other. It jumps to walls close by.', door: 'Click on a wall where the door is.', window: 'Click on a wall where the window is.' };

/** Captures of the real building in this view, whether the model is shown with them, and the tape that measures both. */
export type Real = { all: Held[]; model: boolean; tape: Tape | null; setTape: Dispatch<SetStateAction<Tape | null>> };
export type Hands = { walkIn: (capture: number) => unknown; walkTo: (name: string) => { ok: boolean; reason?: string; say?: string; floor?: string; metres?: number }; /** Go in, and show the rooms as they could look, or plain. */ imagine: (on: boolean) => Promise<{ ok: boolean; reason?: string; [k: string]: unknown }> };

export default function BuildingViewer({ ref, tour = false, onTour, real, b, roof, setRoof, hidden, setHidden, rule, plan, setPlan, picked, setPicked, reading, comparing, onChange, onFiles, undo = null, without = [], schema = 'IFC2X3', codes = null, stays = false }: { ref?: Ref<Hands>; /** Go in at once, and show the rooms as they could look. */ tour?: boolean; onTour?: () => void; real: Real; b: Building; /** Its drawing must not leave this computer. */ stays?: boolean; without?: Extra[]; schema?: Kind; codes?: Codes | null;  reading: Reading | null; comparing?: { changes: Change[]; on?: Change; dots?: Point[]; level?: number } | null; onChange: (b: Building) => void; /** Show what can be set about the files. */ onFiles?: () => void; undo?: (() => void) | null } & Look & Above) {
  const [tool, setTool] = useState<Tool>(null);
  const part = reading && exists(b, reading.part) ? reading.part : null, sheet = reading && plan !== null ? b.levels[plan].sheet : undefined;
  const onSheet = !!sheet && reading!.onSheet, anySheet = !!reading && b.levels.some((lv) => lv.sheet);
  const here = part && (plan === null || part.level === plan) ? part : null, mark = here && markOf(b.levels[here.level], here), size = here && ends(b.levels[here.level], here);
  const outer = here?.kind === 'wall' && here.i < b.levels[here.level].outline.length;
  const settle = (next: Building) => { reading!.onEdit(next); reading!.setPart(nextAfter(b, next, here!)); };
  const [zoom, setZoom] = useState(1), [alike, setAlike] = useState(false), [doing, setDoing] = useState<'surfaces' | 'furnish' | 'look' | 'film' | 'north' | null>(null); // alike: a surface is chosen for all rooms of a kind; doing: what is changed while walking or on the plan
  const room = plan === null || !picked ? undefined : roomsOf(b, b.levels[plan], rule).find((r) => keyOf(r) === picked.at);
  const doubt = room && doubtOf(b, b.levels[plan!], room);
  const dark = useDark(), can3D = useCan3D();
  const controls = useRef<Controls>(null);
  const gl = useRef<THREE.WebGLRenderer>(null);
  const [ifc, setIfc] = useState<string | null>(null); // the IFC download: 'busy', or why it failed
  const shownLevels = Math.max(1, b.levels.length - hidden);
  const shown = useMemo(() => ({ ...b, levels: b.levels.slice(0, shownLevels) }), [b, shownLevels]);
  const run = `${b.name}|${b.levels.length}`; // which building it is, whatever is changed in it
  // walking: from inside, at eye height, with every floor and the roof in place
  const [walking, setWalking] = useState(false), walk = walking && plan === null, still = useStill(), way = useRef(newWay());
  const stage = useRef<HTMLDivElement>(null), [full, fill] = useFull(stage, walk), mouse = useMouse();
  const { model, tape, setTape } = real, captured = useMemo(() => real.all.filter((h) => h.shown), [real.all]);
  const furnish = useFurnish({ b, on: doing === 'furnish' && !onSheet, walk, plan, picked: room, onChange, undo }), { carry } = furnish, use = useRef<Use>(null), finger = useFinger();
  const lifted = carry?.was ?? null, bare = useMemo(() => bareOf(b, lifted), [b, lifted]); // what somebody carries is not in the building meanwhile
  const worldOf = () => { // what one walks in: the model, the captures, or both
    const own = placeOf(bare), solid = captured.map(firm);
    return { place: solid.length ? together(model ? own : null, solid.flat()) : own, all: model || !solid.length ? stands(bare, own) : [], solid };
  };
  const inside = useMemo(() => (walk ? worldOf() : null), [bare, walk, captured, model]); // eslint-disable-line react-hooks/exhaustive-deps -- worldOf reads just these
  const there = useAssistantThere(); // the first picture can keep a computer busy for a second or two: the assistant goes first
  const look = useLook(bare, inside?.all, stays);
  const films = useFilm(), filming = !!films.take;
  const [trip, ask] = useTrip(b, inside?.place ?? null, way);
  const stand = (s: Parameters<typeof go>[1]) => { go(way.current, s); setIfc(null); setTool(null); setTape(null); setWalking(true); setPlan(null); };
  const walkIn = (id: number) => {
    const i = captured.findIndex((h) => h.id === id), world = i < 0 ? null : worldOf(), start = world && startIn(world.solid[i], captured[i].lie, world.place);
    if (start) stand(start); else setIfc('There is no floor in this capture that one could stand on.');
    return !!start;
  };
  const enter = () => {
    if (!model && captured.length) return walkIn(captured[0].id);
    const all = stands(b, placeOf(b)), start = all.find((s) => s.level === plan && keyOf(s.room) === picked?.at) ?? all.filter((s) => s.level === (plan ?? all[0].level)).sort((a, z) => z.room.area - a.room.area)[0] ?? all[0];
    if (!start) { setIfc('There is no closed room to stand in.'); return false; }
    stand(start);
    return true;
  };
  const shop = useObjects(), handed = shop?.handed;
  useEffect(() => { // an object comes from the Objects page: into the hands of who walks, where they last stood
    if (!handed) return;
    shop.hand(null); setDoing('furnish'); // eslint-disable-line react-hooks/set-state-in-effect -- it comes once, from another page
    const was = tab.stood?.in === run ? tab.stood : null;
    if (can3D && was) stand(was);
    if (can3D && (was || enter())) return furnish.act.lift(handed, null, false);
    setPlan(plan ?? 0); furnish.act.bring(handed);
  }, [handed]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each object
  useEffect(() => { const w = way.current; return walk ? () => { tab.stood = { at: w.spot.at, feet: w.spot.feet, look: w.look, in: run }; } : undefined; }, [walk, run]);
  const headset = useHeadset();
  const wear = async () => { // the same walk, in the headset that this browser runs in or is wired to
    if (!walk && !enter()) return;
    setIfc(null);
    try { await putOn(gl.current!); } catch (e) { setIfc(`The headset did not start. ${e instanceof Error ? e.message : ''}`.trim()); }
  };
  const walkTo: Hands['walkTo'] = (name) => { // for the assistant: into the building if need be, and shown the way
    if (!can3D) return { ok: false, reason: 'This browser has no 3D view, so nobody can walk in it.' };
    const { place, all } = inside ?? worldOf(), goal = goalFor(goalsOf(b, place, all), name);
    if (!goal) return { ok: false, reason: `There is no room or door called "${name}" that one can walk to. website_get_building lists the rooms.` };
    if (!walk) enter();
    const found = ask(goal, place), end = goal.at.find((g) => g.at === found?.at(-1)?.at), from = found && roomAt(all, found[0])?.room.name;
    const far = Math.round(longOf(found ?? [])); // the way in one sentence and no "to": a small model that reads { to: 'Kitchen' } says that one stands there
    return found ? { ok: true, say: from === goal.name || far < 1 ? `They are at ${goal.name} already.` : `The arrows on the floor lead ${from ? `from ${from} ` : ''}to ${goal.name}. Walk ${far} m.`, floor: b.levels[(end ?? goal.at[0]).level].name, metres: far } : { ok: false, reason: `No way on foot leads to ${goal.name}: a door may be missing in the drawing.` };
  };
  const imagine: Hands['imagine'] = async (on) => { // for the assistant too
    if (!can3D) return { ok: false, reason: 'This browser has no 3D view, so nobody can walk in it.' };
    const { all } = inside ?? worldOf(), rooms = await look.show(on, all);
    if (!on) return { ok: true, imagined: false };
    if (!rooms.length) return { ok: false, reason: 'No room of this building is painted yet. "Imagined look", in the walk, paints them where the app runs on the visitor\'s own computer.' };
    if (!walk) enter();
    return { ok: true, imagined: true, painted_rooms: rooms.length > 12 ? `${rooms.length} of ${all.length}` : rooms.map((s) => called(s.room)), from_the_drawing: 'walls, doors, windows, where furniture stands', made_up: 'all else: materials, colours, light, what hangs on walls or is seen outside' };
  };
  useImperativeHandle(ref, () => ({ walkIn, walkTo, imagine }));
  const hop = (by: number) => { // the next room in the list, or the one before
    const { all } = inside!, i = all.indexOf(roomAt(all, way.current.spot)!);
    if (all.length) enterRoom(all[(Math.max(i, by < 0 ? 0 : -1) + by + all.length) % all.length]);
  };
  const seats = (s: Stand) => look.seats(s).filter((x) => free(inside!.place, x)), enterRoom = (s: Stand) => go(way.current, seats(s)[0] ?? s); // a painted room is entered where it looks best
  const nextPicture = () => {
    const here = roomAt(inside!.all, way.current.spot), all = here ? seats(here) : [], w = way.current;
    if (all.length) go(w, all[(all.findIndex((x) => Math.hypot(x.at[0] - w.spot.at[0], x.at[1] - w.spot.at[1]) < 0.05 && Math.cos(x.look - w.look) > 0.99) + 1) % all.length]);
  };
  const better = useEffectEvent(() => { // who still stands where the room was entered goes to where its first picture was taken: nearly all of it is seen from there
    const w = way.current, here = inside && roomAt(inside.all, w.spot), to = here && Math.hypot(here.at[0] - w.spot.at[0], here.at[1] - w.spot.at[1]) < 0.01 && seats(here)[0];
    if (to) go(w, to);
  });
  useEffect(() => { if (!look.job) better(); }, [look.of, look.job]);
  const begin = useEffectEvent(() => { if (!tour) return; onTour?.(); setDoing('look'); if (can3D) enter(); }); // its panel brings the painted rooms
  useEffect(() => { begin(); }, [tour]); // eslint-disable-line react-hooks/set-state-in-effect -- once, when it is asked for on the page
  const brought = useModels(b); // models that people brought in stand there themselves, once their files are open
  const parts = useMemo(() => (!model && captured.length ? [] : walk ? openPieces(bare, true) : openPieces(shown, true).filter((p) => roof || !p.roof)).filter((p) => !boxOnly(p)), [bare, walk, shown, roof, model, captured.length, brought]); // eslint-disable-line react-hooks/exhaustive-deps -- `brought` changes when a model has come
  const [built, setBuilt] = useState(''); // built: which building the crew has put up
  const levels = walk ? b.levels.length : shownLevels, open = !walk && (!roof || hidden > 0); // open: looked into from above
  const colors = JSON.stringify(b.colors ?? {}), mats = useMemo(() => matsOf(JSON.parse(colors), walk), [colors, walk]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  const e = extents(b);
  const sun = sunFor(e);
  const land = useMemo(() => grounds(b, sun.reach * 2), [b, sun.reach]);
  const low = Math.min(...land.map((g) => g.y));
  const under = e.ground - (b.base ?? 0); // how far the lowest floor is below the main ground

  // the length of each ground-floor outside wall along its outer face, 0.8 m outside the wall
  const ground = b.levels[0];
  const edge = outlineOf(ground), ccw = edge.reduce((s, [x, y], i) => { const [x2, y2] = edge[(i + 1) % edge.length]; return s + x * y2 - x2 * y; }, 0) > 0;
  const labels = facesOf(ground, b.wallThickness).map((w) => {
    const [mx, my] = pointOn(w, w.length / 2, ccw ? -0.8 : 0.8);
    return { pos: [mx, (b.base ?? 0) + 0.02, -my] as [number, number, number], text: `${w.face.toFixed(2)} m` };
  });

  const mark3D = ({ x, y, z }: THREE.Vector3, on: number) => setTape((was) => { // from what the tape says by now: a quick second click can come before this view was drawn again
    const first = was?.ends.length === 1 ? was : null; // a third click starts again
    return was && { ends: [...(first?.ends ?? []), [x, -z, y]], on: [...(first?.on ?? []), on] };
  });
  const long = tape && lengthOf(tape);
  const save = (what: Parameters<typeof download>[0], ext: FileKind) => download(what, slug(b.name), ext);
  const [link, setLink] = useState<{ said: string; whole?: string } | null>(null); // what came of copying one; `whole` when the browser would not
  const copyLink = async () => {
    const made = linkTo(b, home());
    const put = navigator.clipboard?.write(typeof ClipboardItem === 'undefined' ? [] : [new ClipboardItem({ 'text/plain': made.then((r) => new Blob([r.link ?? ''], { type: 'text/plain' })) })]); // asked for at once: Safari allows it only while the press lasts
    const [{ link: whole, note, reason }, copied] = await Promise.all([made, Promise.resolve(put ?? Promise.reject()).then(() => typeof ClipboardItem !== 'undefined', () => false)]);
    setLink(!whole ? { said: reason! } : { said: `${copied ? 'The link is copied. Whoever opens it gets' : 'Copy this link. Whoever opens it gets'} this building, to walk through and measure. All of it is in the link, and nothing was uploaded.${note ? ` ${note}` : ''}`, ...(!copied && { whole }) });
  };
  const saveScene = () => {
    const done = objectOf(parts, mats, b.name).add(surfacesFor(b, levels, open)), things = modelsOf(b, levels);
    const empty = () => { done.remove(things); done.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); }; // the models are on the screen too
    if (things.children.length) done.add(things);
    new GLTFExporter().parse(done, (out) => { save([out as ArrayBuffer], 'glb'); empty(); }, empty, { binary: true });
  };
  // the IFC is written on the server from the numbers (tools/to_ifc.py), not from the 3D scene
  const downloadIfc = async () => {
    setIfc('busy');
    try {
      const res = await fetch(`/api/building-ifc?without=${without.join()}&schema=${schema}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ building: b, codes, shapes: without.includes('furniture') ? {} : await shapesFor(b) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `The IFC writer answered ${res.status}.`);
      save(await res.blob(), 'ifc');
      setIfc(null);
    } catch (e) {
      setIfc(e instanceof Error ? e.message : 'The IFC could not be made.');
    }
  };

  const where = inside && <Where b={b} all={inside.all} wayRef={way} still={still} brief={full && !!trip} clicks={full || doing !== 'furnish'} painted={!!look.flip} capture={(at) => captured.find((h) => within(h, at))?.name} />;
  const rooms = inside && <Rooms b={b} all={inside.all} wayRef={way} onGo={enterRoom} more={captured} onMore={walkIn} />;
  const surfaces = (at: { level: number; room: Room } | null | undefined) => at && <Finishes b={b} level={at.level} room={at.room} all={alike} setAll={setAlike} onChange={onChange} />;
  const things = <Furnish furnish={furnish} walk={walk} keys={mouse} finger={finger} low={full} undo={undo} />;
  const hold = (t: NonNullable<typeof doing>) => ({ on: doing === t, onClick: () => setDoing(doing === t ? null : t) }), PUT = 'Put furniture and fittings into the building, move them, or take them out.';
  const find = inside && inside.all.length > 0 && <Find b={b} place={inside.place} all={inside.all} wayRef={way} trip={trip} onAsk={ask} onGo={(s) => go(way.current, s)} />;

  const floors = b.levels.map((lv) => lv.name).join('|'); // other floors, a new list: Firefox keeps a list as wide as its first words were

  return (
    <section className="view" aria-label={plan === null ? '3D view of the building' : 'Floor plan'}>
      <div className="viewbar top">
        <span className="pair" role="group" aria-label="How to show the building">
          <button type="button" aria-pressed={plan === null && !walk} onClick={() => { setTool(null); setWalking(false); setPlan(null); }}>3D</button>
          <button type="button" aria-pressed={walk} disabled={!can3D} title="Stand inside at eye height and walk about" onClick={() => { if (!walk) enter(); }}>Walk</button>
          <button type="button" aria-pressed={plan !== null && !onSheet} onClick={() => { setTool(null); setWalking(false); reading?.setOnSheet(false); if (plan === null) setPlan(part?.level ?? 0); }}>Plan</button>
          {anySheet && <button type="button" aria-pressed={onSheet} onClick={() => { setWalking(false); reading!.setOnSheet(true); const to = plan ?? part?.level ?? 0; setPlan(b.levels[to].sheet ? to : b.levels.findIndex((lv) => lv.sheet)); }}>Drawing</button>}
        </span>
        {plan !== null && b.levels.length > 1 && (
          <label className="field"><span>Floor</span>
            <select key={floors} value={plan} onChange={(ev) => setPlan(Number(ev.target.value))}>
              {b.levels.map((lv, i) => <option key={i} value={i}>{lv.name}</option>).reverse()}
            </select>
          </label>
        )}
        {plan === null && can3D && !walk && b.levels.length > 1 && (
          <label className="field"><span>Show</span>
            <select key={floors} value={shownLevels} onChange={(ev) => setHidden(b.levels.length - Number(ev.target.value))}>
              <option value={b.levels.length}>All {b.levels.length} floors</option>
              {b.levels.slice(0, -1).map((lv, i) => <option key={i} value={i + 1}>{i ? `Up to ${lv.name}` : `${lv.name} only`}</option>).reverse()}
            </select>
          </label>
        )}
        {walk && inside && !full && <>{rooms}{find}</>}
        <Menu name={ifc === 'busy' ? 'Making .ifc…' : 'Download'}>
          <ul>
            {!STATIC && /* the IFC is written by the server; the static copy has none */
              <File of="Revit" kind=".ifc" off={ifc === 'busy'} onClick={downloadIfc} what="For Revit and other building programs: storeys, walls with their thickness, doors, windows, floors, roof, rooms and grid lines." />}
            <File of="Revit add-in" kind=".json" onClick={() => save(JSON.stringify(b, null, 1), 'json')} what="The numbers themselves. The Model Shop add-in builds them in your own Revit project as native walls, doors, windows, floors and rooms." />
            <File of="Excel" kind=".xlsx" onClick={() => save([workbook(tablesOf(b))], 'xlsx')} what="Quantities: floors, rooms, walls by type, doors and windows, each with its measuring rule and where it was drawn." />
            <File of="Energy" kind=".gbxml" onClick={() => { save(toGbXml(b), 'gbxml'); const { doubts } = energyOf(b); setIfc(doubts.length ? `Check in the .gbxml file. ${doubts.join('. ')}.` : null); }} what="Closed rooms, their walls, floors, roofs, doors and windows. No materials: a drawing does not give them." />
            <File of="3D" kind=".glb" off={!can3D} onClick={saveScene} what="The building as it looks here, for Blender, PowerPoint and other programs that open 3D models." />
          </ul>
          {!stays && <ul><File of="Link" kind="to copy" onClick={() => void copyLink()} what="The whole building in one address, for somebody who will look at it in a browser. Nothing is uploaded." /></ul>}
          {onFiles && <button type="button" className="linkish" onClick={onFiles}>What goes into them, room outlines and handover</button>}
        </Menu>
      </div>

      <div className="desk">
      <div className="tools" role="group" aria-label="Tools">
        {plan === null && can3D && <Pick icon="measure" on={!!tape} title="The distance between two points that you click on" onClick={() => setTape(tape ? null : { ends: [], on: [] })}>Measure</Pick>}
        {plan === null && can3D && !walk && <>
          <Pick icon="roof" on={!roof} title="Look into the top floor from above" onClick={() => setRoof(!roof)}>Lift roof</Pick>
          <Pick icon="home" title="The whole building again, as it was first seen" onClick={() => controls.current?.reset()}>Reset view</Pick>
        </>}
        {walk && inside && inside.all.length > 0 && <>
          <Pick icon="chair" {...hold('furnish')} title={PUT}>Furnish</Pick>
          <Pick icon="surface" {...hold('surfaces')} title="Choose the floor, the walls and the ceiling of the room you are in.">Surfaces</Pick>
          <Pick icon="picture" {...hold('look')} title="See the rooms as they might look when they are finished, painted by an image model over what the drawing says.">Imagined look</Pick>
          <Pick icon="film" {...hold('film')} title="Save a walk through the building as a video file, for somebody who will not open this page.">Film</Pick>
        </>}
        {walk && inside && <Pick icon="full" title="The view over the whole screen. The F key does the same." onClick={() => fill(true)}>Full screen</Pick>}
        {headset && plan === null && can3D && <Pick icon="headset" title="Walk through the building at its true size, in the headset that is here." onClick={wear}>Enter VR</Pick>}
        {plan !== null && !onSheet && <><Pick icon="chair" {...hold('furnish')} title={PUT}>Furnish</Pick><Pick icon="north" {...hold('north')} title="Say which way north is on this plan">North</Pick></>}
        {onSheet && (['wall', 'door', 'window'] as const).map((t) => <Pick key={t} icon={t} on={tool === t} onClick={() => { reading!.setPart(null); setTool(tool === t ? null : t); }}>{t === 'wall' ? 'Draw a wall' : t === 'door' ? 'Add a door' : 'Add a window'}</Pick>)}
        {!walk && (here || onSheet) && <Pick icon="undo" off={!reading!.undo} onClick={() => reading!.undo?.()}>Undo</Pick>}
        {plan !== null && <><Pick icon="more" name="Larger" off={zoom > 7} onClick={() => setZoom(zoom * 1.5)}>Larger</Pick><Pick icon="less" name="Smaller" off={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom / 1.5))}>Smaller</Pick></>}
      </div>
      <div className="stage" ref={stage} data-full={full || undefined}>
      {onSheet ? <SheetView key={plan} b={b} level={plan!} src={reading!.src(sheet.picture)} zoom={zoom} part={part} setPart={reading!.setPart} tool={tool} setTool={setTool} onEdit={reading!.onEdit} />
        : plan !== null && <FloorPlan b={b} level={plan} rule={rule} picked={picked} onPick={setPicked} zoom={zoom} furnish={doing === 'furnish' ? furnish : undefined} part={part} onPart={reading?.setPart} changes={comparing?.changes} change={comparing?.on} dots={comparing?.level === plan ? comparing?.dots : undefined} />}
      <div className="solid" inert={plan !== null}>{/* kept under the plan, at rest, so the camera stays where it was */}
      <In3D instead={<><p>The plan, the rooms and the other downloads work as usual.</p><button type="button" className="second" onClick={() => setPlan(0)}>Show the plan</button></>}>
      <Canvas gl={{ stencil: true }} events={pointers} frameloop={plan === null && there ? 'always' : 'never'} dpr={[1, 2]} shadows camera={{ fov: 35, position: [20, 15, 20] }} raycaster={RAYS}
        onCreated={(s) => { s.gl.toneMapping = THREE.NeutralToneMapping; gl.current = s.gl; }}>
        <Studio />
        {walk && <hemisphereLight args={['#ffffff', '#d8d2c8', 1.15]} />}{/* a roof keeps the sun out: some light of its own, as from lamps */}
        <Sun key={sun.reach} e={e} />{/* new light per size: three sets a directional shadow's area only when its shadow map is first made */}
        {land.map((g, i) => <Ground key={i} g={g} earth={under > 0} dark={dark} />)}
        {!(walk && look.shown && look.flip) && <Grid infiniteGrid cellSize={1} sectionSize={5} cellThickness={0.6} sectionThickness={1}
          cellColor={dark ? '#2f302b' : '#c9c2b2'} sectionColor={dark ? '#4a4a42' : '#a49c89'}
          fadeDistance={90} fadeStrength={1.5} position={[0, low - 0.01, 0]} userData={{ aid: true }} />}{/* on the lowest ground, so it never floats over a sunken yard. Not outside the windows of a painted room */}
        <group onClick={tape ? (ev) => { if (ev.delta > 4) return; ev.stopPropagation(); mark3D(ev.point, 0); } : reading && !walk ? (ev) => { // a drag that turns the building is not a click
          if (ev.delta > 4) return;
          ev.stopPropagation();
          reading.setPart(partAt(b, [ev.point.x, -ev.point.z], ev.point.y));
        } : undefined}>
        <Crew run={run} name={b.name} onDone={setBuilt} late={parts.length > 0 && <><Surfaces b={b} levels={levels} open={open} inside={walk} /><Models b={walk ? bare : b} levels={levels} at={brought} /></>}>{/* puts a new building up piece by piece */}
          {walk || built === run ? <Whole parts={parts} mats={mats} /> : parts.map((p, i) => <Solid key={i} p={p} mats={mats} />)}
        </Crew>
        </group>
        {captured.map((h) => <Captured key={h.id} h={h} cut={!roof && !walk} onPoint={tape ? (at) => mark3D(at, h.id) : null} />)}
        {tape && <TapeLine tape={tape} />}
        {walk && inside && <Walker wayRef={way} place={inside.place} still={still} busy={!!tape} use={doing === 'furnish' ? use : undefined} onRoom={hop} onOut={() => (full ? fill(false) : setWalking(false))} onFull={() => fill(!full)} onLook={look.flip} onNext={look.flip && nextPicture} />}
        {walk && inside && <Filming b={b} films={films} all={inside.all} wayRef={way} look={look} />}
        {walk && inside && <Headset b={b} wayRef={way} place={inside.place} all={inside.all} still={still} onRoom={hop} onLook={look.flip} onNext={look.flip && nextPicture} imagined={(s) => look.shown && !!look.of(s)} />}
        {walk && inside && doing === 'furnish' && <Hand ref={use} b={bare} place={inside.place} wayRef={way} furnish={furnish} mats={mats} full={full} />}
        {walk && inside && built === run && inside.all.length > 0 && <Coats b={bare} look={look} all={inside.all} wayRef={way} parts={parts} />}
        {walk && <Indoors of={[parts, captured, brought]} />}
        {walk && <Outdoors at={[(e.minX + e.maxX) / 2, low, -(e.minY + e.maxY) / 2]} />}
        {walk && trip?.way && !trip.there && <Trail way={trip.way} wayRef={way} />}
        {part && part.level < shownLevels && <Picked3D b={b} part={part} />}
        {!walk && parts.length > 0 && <Sizes labels={labels} edge={edge} top={Math.min(e.height, shown.roof?.eaves ?? Infinity)} />}
        <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2 - 0.02} />
        <Fit b={b} also={captured} own={model} inside={walk && !!inside} />{/* after the controls: its effect needs them registered (effects run in tree order) */}
        <AtRest />
      </Canvas>
      </In3D>
      </div>
      {!full && <Crops no="02">{onSheet ? 'Drawing' : plan !== null ? 'Plan · to scale, metres' : walk ? 'Walk · eye height' : 'View · true scale, metres'}</Crops>}
      {walk && inside && !tape && inside.all.length > 0 && <Aim b={bare} wayRef={way} quiet={!!carry} />}
      {walk && inside && inside.all.length > 0 && <FloorMap b={b} place={inside.place} all={inside.all} wayRef={way} way={trip?.there ? null : trip?.way ?? null} onGo={(s) => go(way.current, s)} />}
      {walk && inside && inside.all.length > 0 && <Imagined look={look} all={inside.all} wayRef={way} />}
      {walk && inside && !mouse && <Pad wayRef={way} place={inside.place} still={still} />}
      {full && inside && (
        <div className="viewbar hud">
          {where}
          {filming ? <button type="button" onClick={films.stop}>Stop filming and save</button> : !mouse && <>{!trip && rooms}{find}{inside.all.length > 0 && <button type="button" aria-pressed={doing === 'furnish'} title={PUT} onClick={hold('furnish').onClick}>Furnish</button>}<LookSwitch look={look} onNext={look.shown ? nextPicture : undefined} /><button type="button" onClick={() => fill(false)}>Leave full screen</button></>}
        </div>
      )}
      {full && inside && doing === 'furnish' && things}
      </div>
      </div>

      <div className="settings">{/* of the tool in the hand, or of the part that is picked */}
        {doing === 'furnish' && !onSheet && !full && (walk ? inside : plan !== null) && things}
        {walk && inside && doing === 'surfaces' && !full && <InRoom all={inside.all} wayRef={way}>{(s) => surfaces(s) ?? <p className="viewbar">Go into a room to choose its floor, walls and ceiling.</p>}</InRoom>}
        {walk && inside && inside.all.length > 0 && !full && (doing === 'film' || filming) && <FilmPanel b={b} films={films} place={inside.place} all={inside.all} wayRef={way} look={look} still={still} />}
        {walk && inside && doing === 'look' && !full && <LookPanel b={bare} look={look} all={inside.all} wayRef={way} onNext={nextPicture} />}
        {!walk && !onSheet && !here && room && doing !== 'furnish' && surfaces({ level: plan!, room })}
        {!walk && here && (
          <div className="viewbar fixbar" role="group" aria-label="The part that is picked">
            {(here.kind === 'maybe' || !mark?.checked) && <button type="button" onClick={() => settle(accept(b, here))}>{here.kind !== 'maybe' ? 'It is right' : loose(b.levels[here.level], here) ? 'Put it in' : 'It is a wall'}</button>}
            {!outer && <button type="button" onClick={() => settle(remove(b, here))}>Delete</button>}
            {here.kind === 'opening' && <Metres label="Width" value={b.levels[here.level].openings![here.i].width} onSet={(width) => reading!.onEdit(setOpening(b, here, { width }))} />}
            {here.kind === 'opening' && <Metres label="Height" value={b.levels[here.level].openings![here.i].height} onSet={(height) => reading!.onEdit(setOpening(b, here, { height }))} />}
            {here.kind === 'opening' && b.levels[here.level].openings![here.i].sill !== undefined && <Metres label="Sill" least={0} value={b.levels[here.level].openings![here.i].sill!} onSet={(sill) => reading!.onEdit(setOpening(b, here, { sill }))} />}
            {here.kind === 'wall' && <Metres label="Thickness" value={wallsOf(b.levels[here.level])[here.i].thickness ?? b.wallThickness} onSet={(t) => reading!.onEdit(setThickness(b, here, t))} />}
            {here.kind === 'wall' && <Metres label="Curve" least={-50} title="How far its middle stands off the straight line between its two ends. 0 is a straight wall; a minus sign bends it the other way." value={wallsOf(b.levels[here.level])[here.i].bow ?? 0} onSet={(v) => reading!.onEdit(setBow(b, here, v))} />}
            {!onSheet && anySheet && b.levels[here.level].sheet && <button type="button" onClick={() => { setPlan(here.level); reading!.setOnSheet(true); }}>See it on the drawing</button>}
          </div>
        )}
        {plan !== null && !onSheet && doing === 'north' && <div className="viewbar" role="group" aria-label="North"><North value={b.north ?? 0} onSet={(north) => onChange({ ...b, north })} /><p>Degrees clockwise from straight up the plan. The files for Revit and for energy programs carry it.</p></div>}
      </div>

      {tape && plan === null ? (
        <p className="sizes" role="status">{long === null ? <><b>Measure:</b> click {tape.ends.length ? 'the second point' : 'two points, on the model or on a capture'}.</> : <><b className="num">{long.toFixed(2)} m</b> between the two points: <span className="num">{Math.hypot(tape.ends[1][0] - tape.ends[0][0], tape.ends[1][1] - tape.ends[0][1]).toFixed(2)} m</span> along the floor, <span className="num">{Math.abs(tape.ends[1][2] - tape.ends[0][2]).toFixed(2)} m</span> in height. Click again for another.</>}</p>
      ) : walk && inside ? where : here && size ? (
        <p className="sizes" role="status"><b>{nameOf(b.levels[here.level], here)}, <span className="num">{size.length.toFixed(2)} m</span></b>{plan === null && ` on ${b.levels[here.level].name}`}. {((mark?.sure === false && !mark.checked) || loose(b.levels[here.level], here)) && <><mark>To check</mark> </>}{why(b.levels[here.level], here)}{here.kind === 'opening' && ` ${heightOf(b.levels[here.level].openings![here.i]).replace(/^./, (c) => c.toUpperCase())}`}</p>
      ) : onSheet && tool ? (
        <p className="sizes" role="status">{TOOLS[tool]}</p>
      ) : onSheet ? (
        <p className="sizes"><b>Page {sheet.page}{sheet.name && `, ${sheet.name}`}</b> with what was read over it. <span className="key"><i data-kind="wall" />wall <i data-kind="door" />door <i data-kind="window" />window <i data-kind="check" />to check</span></p>
      ) : room ? (
        <p className="sizes" role="status"><b>{titleOf(room)}, <span className="num">{room.area.toFixed(1)} m²</span></b> on {b.levels[plan!].name}{doubt && <>. <mark>To check</mark> {doubt}</>}</p>
      ) : plan !== null ? (
        <p className="sizes"><b>{b.levels[plan].name}</b>{comparing?.dots ? comparing.level === plan ? <>, with the scan on it. <span className="key"><i data-kind="dots" />scan <i data-kind="was" />drawn <i data-kind="now" />as it stands</span></> : ', to scale. The scan is of another floor.' : comparing ? <>, and what changed. <span className="key"><i data-kind="was" />before <i data-kind="now" />now</span></> : ', to scale. Pick a room here or in the list.'}</p>
      ) : <p className="sizes">W <b className="num">{e.width.toFixed(2)}</b> D <b className="num">{e.depth.toFixed(2)}</b> H <b className="num">{(e.height - e.ground).toFixed(2)}</b> m outside, ground to roof top{under > 0 && `, lowest floor ${under.toFixed(2)} m below ground`}. <span>Grid: 1 m squares, a heavier line every 5 m</span></p>}
      {ifc && ifc !== 'busy' && <p className="sizes" role="alert">{ifc}</p>}
      {link && <p className="sizes" role="status">{link.said}{link.whole && <input aria-label="The link" readOnly value={link.whole} onFocus={(e) => e.target.select()} />} <button type="button" className="linkish" onClick={() => setLink(null)}>Close</button></p>}
    </section>
  );
}
