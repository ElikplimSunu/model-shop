'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { ComponentRef, ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import type { OrbitControls } from '@react-three/drei';
import type { Building, Point } from '@/lib/building';
import { BUTTON, controller, stick } from '@/lib/controller';
import { called } from '@/lib/find';
import { EYE, roomAt, walk, type Place, type Spot, type Stand } from '@/lib/walk';

// The 3D view from inside: at eye height, stopped by walls, up and down the stairs (lib/walk.ts).
// Visitors who ask for less motion get still views: they pick a room and turn a quarter at a time.

export type Go = 'on' | 'back' | 'turnLeft' | 'turnRight' | 'left' | 'right' | 'fast';
/** Where the walk is and what is held down. A ref, not state: it changes with every picture. `brief` is what was pressed since the last picture: a short tap on a slow computer is over before the next one. `heard` are the parts of the page that show where one is. */
export type Way = { spot: Spot; look: number; tilt: number; held: Set<Go>; brief: Set<Go>; heard: Set<() => void> };
export const newWay = (): Way => ({ spot: { at: [0, 0], feet: 0 }, look: 0, tilt: 0, held: new Set(), brief: new Set(), heard: new Set() });
const hold = (way: Way, go: Go) => { way.held.add(go); way.brief.add(go); }, drop = (way: Way) => { way.held.clear(); way.brief.clear(); };
/** Stand somewhere else. */
export function go(way: Way, s: Spot & { look: number }) {
  Object.assign(way, { spot: { at: s.at, feet: s.feet }, look: s.look, tilt: 0 });
  drop(way); way.heard.forEach((f) => f());
}
/** Something about where one is now. Only when it changes is what shows it drawn again, not at every step. */
export const useHere = <T,>(wayRef: RefObject<Way>, of: (s: Spot) => T) => useSyncExternalStore((on) => { const { heard } = wayRef.current; heard.add(on); return () => { heard.delete(on); }; }, () => of(wayRef.current.spot));

// by where a key is, not by what is printed on it: W A S D are Z Q S D on a French keyboard
const KEYS: Record<string, Go> = { ArrowUp: 'on', KeyW: 'on', ArrowDown: 'back', KeyS: 'back', ArrowLeft: 'turnLeft', ArrowRight: 'turnRight', KeyA: 'left', KeyD: 'right', ShiftLeft: 'fast', ShiftRight: 'fast' };
export const PACE = 1.6; // metres a second: an unhurried walk
const FAST = 3.4, TURN = 1.7; // a hurried one, and radians a second
const EDGE = 1.4; // how far up or down one looks

const useEvent = (names: string, now: () => boolean) => useSyncExternalStore((on) => { const all = names.split(' '); for (const n of all) { window.addEventListener(n, on); document.addEventListener(n, on); } return () => { for (const n of all) { window.removeEventListener(n, on); document.removeEventListener(n, on); } }; }, now, () => false);
const useMedia = (query: string) => useSyncExternalStore((on) => { const m = window.matchMedia(query); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, () => window.matchMedia(query).matches, () => false);
export const useStill = () => useMedia('(prefers-reduced-motion: reduce)');
/** Whether the view has the mouse: moving it looks round, and there is no pointer. */
export const useMouse = () => useEvent('pointerlockchange', () => !!document.pointerLockElement);
/** Whether this is used with a finger. */
export const useFinger = () => useMedia('(pointer: coarse)');
const useController = () => useEvent('gamepadconnected gamepaddisconnected', () => !!controller());

/** The view over the whole screen: with the browser's own full screen where it has one, and over the whole window where it has not (an iPhone). */
export function useFull(stage: RefObject<HTMLElement | null>, walking: boolean) {
  const [asked, setAsked] = useState(false), full = asked && walking;
  const fill = (on: boolean) => {
    setAsked(on);
    if (on) stage.current?.requestFullscreen?.()?.catch(() => {});
  };
  useEffect(() => {
    if (!full) return;
    let had = false;
    const change = () => { if (document.fullscreenElement) had = true; else if (had) setAsked(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement && !document.pointerLockElement) setAsked(false); };
    document.addEventListener('fullscreenchange', change); window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('fullscreenchange', change); window.removeEventListener('keydown', key);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [full]);
  return [full, fill] as const;
}

/** One press of a button, for those who cannot hold it: a step, or a turn. */
export function press(way: Way, place: Place, go: Go, still: boolean) {
  const turn = still ? Math.PI / 2 : Math.PI / 6;
  if (go === 'turnLeft') way.look += turn;
  else if (go === 'turnRight') way.look -= turn;
  else way.spot = walk(place, way.spot, stride(way.look, STEP[go], 0.6));
}

/** Ahead and to the left, for each thing that is held. */
const STEP: Record<Go, Point> = { on: [1, 0], back: [-1, 0], left: [0, 1], right: [0, -1], turnLeft: [0, 0], turnRight: [0, 0], fast: [0, 0] };
/** From ahead and aside to the plan: never faster on a slant, slower with a stick that is half pushed. */
export function stride(look: number, [on, aside]: Point, far: number): Point {
  const k = far / Math.max(1, Math.hypot(on, aside));
  return [(Math.cos(look) * on - Math.sin(look) * aside) * k, (Math.sin(look) * on + Math.cos(look) * aside) * k];
}

/** Tells the page where one is now, when that has changed. The view's own element says it for tools/check_pages.mjs. */
export function tell(w: Way, told: RefObject<Spot | null>, view: HTMLElement) {
  if (w.spot !== told.current) { told.current = w.spot; w.heard.forEach((f) => f()); }
  Object.assign(view.dataset, { look: w.look.toFixed(3), tilt: w.tilt.toFixed(3), spot: `${w.spot.at.map((v) => v.toFixed(4))},${w.spot.feet.toFixed(4)}` });
}

/** Moves the camera. Lives inside the canvas while someone walks, and puts the view back when they stop. A click hands it the mouse, unless clicks mean something else: all of them (`busy`), or this one (`use` says so; it is told where, or null for the middle of the view). */
export function Walker({ wayRef, place, still, busy, use, onRoom, onOut, onFull, onLook, onNext }: { wayRef: RefObject<Way>; place: Place; still: boolean; busy: boolean; use?: RefObject<((at: Point | null, finger: boolean) => boolean) | null>; onRoom: (by: number) => void; onOut: () => void; onFull: () => void; onLook?: () => void; /** To where the next picture of the room was taken. */ onNext?: () => void }) {
  const get = useThree((s) => s.get), eye = useRef<number | null>(null), told = useRef<Spot | null>(null), down = useRef(new Set<number>());

  useLayoutEffect(() => { // before the first picture from inside, or that is what would be put back
    const { camera, gl } = get(), cam = camera as THREE.PerspectiveCamera;
    const was = { at: cam.position.clone(), turn: cam.quaternion.clone(), fov: cam.fov, near: cam.near, far: cam.far };
    return () => {
      cam.position.copy(was.at); cam.quaternion.copy(was.turn); cam.fov = was.fov; cam.near = was.near; cam.far = was.far; cam.updateProjectionMatrix();
      if (document.pointerLockElement === gl.domElement) document.exitPointerLock();
    };
  }, [get]);
  // The mouse turns the head now, not the building. Who comes back to a walk is in it before these are ready
  const orbits = useThree((s) => s.controls);
  useEffect(() => {
    const orbit = get().controls as ComponentRef<typeof OrbitControls> | null;
    if (!orbit) return;
    orbit.enabled = false;
    return () => { orbit.enabled = true; };
  }, [get, orbits]);

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || !!t.closest('input, textarea, select, [role="tab"], dialog'));
    const press1 = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      if (e.code === 'KeyF' && !e.repeat) onFull();
      if (e.code === 'KeyI' && !e.repeat) onLook?.();
      if (e.code === 'KeyP' && !e.repeat) onNext?.();
      const go = KEYS[e.code];
      if (!go) return;
      e.preventDefault(); // the arrows would scroll the page
      if (!still) hold(wayRef.current, go);
      else if (go.startsWith('turn') && !e.repeat) press(wayRef.current, place, go, true);
    };
    const up = (e: KeyboardEvent) => { const go = KEYS[e.code]; if (go) wayRef.current.held.delete(go); };
    const leave = () => drop(wayRef.current); // a key let go in another window is never heard of
    window.addEventListener('keydown', press1); window.addEventListener('keyup', up); window.addEventListener('blur', leave);
    return () => { window.removeEventListener('keydown', press1); window.removeEventListener('keyup', up); window.removeEventListener('blur', leave); };
  }, [wayRef, place, still, onFull, onLook, onNext]);

  useEffect(() => {
    const el = get().gl.domElement, mine = () => document.pointerLockElement === el;
    const turn = (x: number, y: number) => { const w = wayRef.current; w.look += x; w.tilt = Math.max(-EDGE, Math.min(EDGE, w.tilt + y)); };
    let from: { id: number; x: number; y: number; far: number } | null = null;
    const grab = (e: PointerEvent) => { if (mine()) { if (e.button === 0) use?.current?.(null, false); } else if (!from) { from = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 }; el.setPointerCapture(e.pointerId); } };
    const drag = (e: PointerEvent) => {
      if (e.pointerId !== from?.id) return;
      const [x, y] = [e.clientX - from.x, e.clientY - from.y], k = 2.4 / el.clientHeight; // the view follows the hand
      turn(x * k, y * k);
      from = { id: e.pointerId, x: e.clientX, y: e.clientY, far: from.far + Math.abs(x) + Math.abs(y) };
    };
    const loose = (e: PointerEvent) => {
      if (e.pointerId !== from?.id) return;
      const mouse = e.pointerType === 'mouse', click = e.type === 'pointerup' && e.button === 0 && from.far < (mouse ? 4 : 10), r = el.getBoundingClientRect();
      from = null;
      const used = click && use?.current?.([((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2], !mouse);
      if (click && mouse && !busy && !used) Promise.resolve(el.requestPointerLock?.()).catch(() => {}); // refused for a second after Esc: the next click has it
    };
    let had = false; // the first move after the view got the mouse tells where the mouse was before, not how far it went
    const free = (e: MouseEvent) => { if (had && mine()) turn(-e.movementX * 0.0023, -e.movementY * 0.0023); had = mine(); }; // and here it follows the eyes
    if (busy && mine()) document.exitPointerLock();
    el.addEventListener('pointerdown', grab); el.addEventListener('pointermove', drag); el.addEventListener('pointerup', loose); el.addEventListener('pointercancel', loose); document.addEventListener('mousemove', free);
    return () => { el.removeEventListener('pointerdown', grab); el.removeEventListener('pointermove', drag); el.removeEventListener('pointerup', loose); el.removeEventListener('pointercancel', loose); document.removeEventListener('mousemove', free); };
  }, [get, wayRef, busy, use]);

  useFrame(({ camera, gl }, dt) => {
    if (gl.xr.isPresenting) return; // a head moves it (Headset.tsx)
    const w = wayRef.current, cam = camera as THREE.PerspectiveCamera, t = Math.min(dt, 0.25), pad = controller(), on = (b: number) => !!pad?.buttons[b]?.pressed;
    const fresh = Object.values(BUTTON).filter((b) => on(b) && !down.current.has(b));
    down.current = new Set(Object.values(BUTTON).filter(on));
    if (fresh.includes(BUTTON.next)) onRoom(1);
    if (fresh.includes(BUTTON.last)) onRoom(-1);
    if (fresh.includes(BUTTON.back)) onOut();
    if (fresh.includes(BUTTON.look)) onLook?.();
    if (fresh.includes(BUTTON.picture)) onNext?.();
    if (still && fresh.includes(BUTTON.left)) press(w, place, 'turnLeft', true);
    if (still && fresh.includes(BUTTON.right)) press(w, place, 'turnRight', true);
    const [px, py] = stick(pad?.axes[0], pad?.axes[1]), [lx, ly] = stick(pad?.axes[2], pad?.axes[3]);
    w.tilt = Math.max(-EDGE, Math.min(EDGE, w.tilt - ly * TURN * 0.7 * t));
    if (!still) {
      const h = new Set([...w.held, ...w.brief]), go: Point = [-py + +on(BUTTON.up) - +on(BUTTON.down), -px];
      for (const k of h) { go[0] += STEP[k][0]; go[1] += STEP[k][1]; }
      w.look += (+(h.has('turnLeft') || on(BUTTON.left)) - +(h.has('turnRight') || on(BUTTON.right)) - lx * 1.4) * TURN * t;
      if (go[0] || go[1]) w.spot = walk(place, w.spot, stride(w.look, go, (h.has('fast') || on(BUTTON.fast) || on(BUTTON.stick) ? FAST : PACE) * t));
      w.brief.clear();
    }
    const high = w.spot.feet + EYE; // stairs are climbed smoothly; a new room is simply there
    eye.current = eye.current === null || still || Math.abs(high - eye.current) > 1 ? high : eye.current + (high - eye.current) * Math.min(1, t * 10);
    cam.position.set(w.spot.at[0], eye.current, -w.spot.at[1]);
    cam.rotation.set(w.tilt, w.look - Math.PI / 2, 0, 'YXZ');
    const fov = cam.aspect < 1 ? 78 : 62;
    if (cam.fov !== fov || cam.near !== 0.05) { cam.fov = fov; cam.near = 0.05; cam.far = 700; cam.updateProjectionMatrix(); } // far enough for the horizon
    tell(w, told, gl.domElement);
  });
  return null;
}

const PAD: { go: Go; label: string; d: string }[] = [
  { go: 'turnLeft', label: 'Turn left', d: 'M9 5 4 9l5 4M4 9h7a5 5 0 0 1 5 5v2' },
  { go: 'on', label: 'Walk forward', d: 'M10 16V4M5 9l5-5 5 5' },
  { go: 'turnRight', label: 'Turn right', d: 'm11 5 5 4-5 4M16 9H9a5 5 0 0 0-5 5v2' },
  { go: 'back', label: 'Walk back', d: 'M10 4v12M5 11l5 5 5-5' },
];

/** The same by hand: hold a button to walk or turn. */
export function Pad({ wayRef, place, still }: { wayRef: RefObject<Way>; place: Place; still: boolean }) {
  return (
    <div className="pad" data-still={still || undefined} role="group" aria-label="Walk">
      {PAD.filter((p) => !still || p.go.startsWith('turn')).map(({ go, label, d }) => (
        <button key={go} type="button" aria-label={label} data-go={go}
          onPointerDown={(e) => { if (still) return; e.currentTarget.setPointerCapture(e.pointerId); hold(wayRef.current, go); }}
          onPointerUp={() => wayRef.current.held.delete(go)} onPointerCancel={() => wayRef.current.held.delete(go)} onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => { if (still || e.detail === 0) press(wayRef.current, place, go, still); }}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
        </button>
      ))}
    </div>
  );
}

/** Go and stand in another room. */
export function Rooms({ b, all, wayRef, onGo, more = [], onMore }: { b: Building; all: Stand[]; wayRef: RefObject<Way>; onGo: (s: Stand) => void; more?: { id: number; name: string }[]; onMore?: (id: number) => void }) {
  const here = useHere(wayRef, (s) => roomAt(all, s));
  return (
    <label className="field"><span>Stand in</span>
      <select key={all.map((s) => called(s.room)).join('|')} value={here ? all.indexOf(here) : ''} onChange={(e) => { const v = e.target.value; if (v.startsWith('c')) onMore?.(Number(v.slice(1))); else onGo(all[Number(v)]); e.target.blur(); }}>
        {!here && <option value="" disabled>no room</option>}
        {b.levels.map((lv, l) => <optgroup key={l} label={lv.name}>{all.map((s, i) => s.level === l && <option key={i} value={i}>{called(s.room)}</option>)}</optgroup>).reverse()}
        {more.length > 0 && <optgroup label="Captures">{more.map((h) => <option key={h.id} value={`c${h.id}`}>{h.name}</option>)}</optgroup>}
      </select>
    </label>
  );
}

/** Something about the room one is in. Drawn again only in another room. */
export function InRoom({ all, wayRef, children }: { all: Stand[]; wayRef: RefObject<Way>; children: (s: Stand | null) => ReactNode }) {
  return children(useHere(wayRef, (s) => roomAt(all, s)));
}

/** Which room one is in, and how to go about with what is at hand. `clicks`: a click on the view gives it the mouse. */
export function Where({ b, all, wayRef, still, brief, clicks, painted, capture }: { b: Building; all: Stand[]; wayRef: RefObject<Way>; still: boolean; brief: boolean; clicks: boolean; painted: boolean; capture: (at: Point) => string | undefined }) {
  const name = useHere(wayRef, (spot) => { const s = roomAt(all, spot), c = !s && capture(spot.at); return s ? `${called(s.room)}, ${b.levels[s.level].name}` : c ? `In ${c}` : 'Between rooms'; });
  const mouse = useMouse(), pad = useController(), finger = useFinger();
  return (
    <p className="sizes">
      <b role="status">{name}</b>{!(brief && !mouse) && <span className="tip">. {still ? `Pick a room, and turn with the arrows${pad ? ', or use the shoulder buttons and the cross of your controller' : ''}. Drag to look up and down.`
        : mouse ? 'Look with the mouse, walk with W A S D, hurry with Shift. Esc gives the mouse back.'
        : pad ? 'Controller: the left stick walks, the right one looks, the shoulder buttons go from room to room.'
        : finger ? 'Hold the arrows on the view to walk. Drag to look round.'
        : `Walk with the arrow keys or W A S D. ${clicks && 'requestPointerLock' in document.documentElement ? 'Click the view to look with the mouse, or drag it.' : 'Drag to look round.'}`}{painted && (pad ? ' Y or triangle shows the rooms plain or imagined, X or square goes to the next picture.' : !finger && ' I shows the rooms plain or imagined, P goes to the next picture.')}</span>}
    </p>
  );
}
