'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { ComponentRef, RefObject, useEffect, useRef, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import type { OrbitControls } from '@react-three/drei';
import type { Building } from '@/lib/building';
import { EYE, roomAt, walk, type Place, type Spot, type Stand } from '@/lib/walk';

// The 3D view from inside: at eye height, stopped by walls, up and down the stairs (lib/walk.ts).
// Visitors who ask for less motion get still views: they pick a room and turn a quarter at a time.

export type Go = 'on' | 'back' | 'turnLeft' | 'turnRight' | 'left' | 'right';
/** Where the walk is and what is held down. A ref, not state: it changes with every picture. */
export type Way = { spot: Spot; look: number; tilt: number; held: Set<Go> };
export const startAt = (s: Spot & { look: number }): Way => ({ spot: { at: s.at, feet: s.feet }, look: s.look, tilt: 0, held: new Set() });

const KEYS: Record<string, Go> = { ArrowUp: 'on', w: 'on', ArrowDown: 'back', s: 'back', ArrowLeft: 'turnLeft', ArrowRight: 'turnRight', a: 'left', d: 'right' };
const PACE = 1.6, TURN = 1.7; // metres and radians a second: an unhurried walk
const query = '(prefers-reduced-motion: reduce)';
export const useStill = () => useSyncExternalStore((on) => { const m = window.matchMedia(query); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, () => window.matchMedia(query).matches, () => false);

/** One press of a button, for those who cannot hold it: a step, or a turn. */
export function press(way: Way, place: Place, go: Go, still: boolean) {
  const turn = still ? Math.PI / 2 : Math.PI / 6;
  if (go === 'turnLeft') way.look += turn;
  else if (go === 'turnRight') way.look -= turn;
  else way.spot = walk(place, way.spot, stride(way.look, new Set([go]), 0.6));
}

function stride(look: number, held: Set<Go>, far: number): [number, number] {
  const on = +held.has('on') - +held.has('back'), aside = +held.has('left') - +held.has('right'), n = Math.hypot(on, aside) || 1;
  return [((Math.cos(look) * on - Math.sin(look) * aside) * far) / n, ((Math.sin(look) * on + Math.cos(look) * aside) * far) / n];
}

/** Moves the camera. Lives inside the canvas while someone walks, and puts the view back when they stop. */
export function Walker({ wayRef, place, still, onMove }: { wayRef: RefObject<Way>; place: Place; still: boolean; onMove: (s: Spot) => void }) {
  const get = useThree((s) => s.get), eye = useRef<number | null>(null), told = useRef('');

  useEffect(() => {
    const { camera, controls, gl } = get(), cam = camera as THREE.PerspectiveCamera, orbit = controls as ComponentRef<typeof OrbitControls> | null;
    const was = { at: cam.position.clone(), turn: cam.quaternion.clone(), fov: cam.fov, near: cam.near };
    if (orbit) orbit.enabled = false;
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || !!t.closest('input, textarea, select, [role="tab"], dialog'));
    const down = (e: KeyboardEvent) => {
      const go = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!go || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      e.preventDefault(); // the arrows would scroll the page
      if (!still) wayRef.current.held.add(go);
      else if (go.startsWith('turn') && !e.repeat) press(wayRef.current, place, go, true);
    };
    const up = (e: KeyboardEvent) => { const go = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key]; if (go) wayRef.current.held.delete(go); };
    const drop = () => wayRef.current.held.clear(); // a key let go in another window is never heard of
    let from: { id: number; x: number; y: number } | null = null;
    const el = gl.domElement;
    const grab = (e: PointerEvent) => { if (!from) { from = { id: e.pointerId, x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); } };
    const drag = (e: PointerEvent) => {
      if (e.pointerId !== from?.id) return;
      const w = wayRef.current, k = 2.4 / el.clientHeight; // the view follows the hand
      w.look += (e.clientX - from.x) * k; w.tilt = Math.max(-1.2, Math.min(1.2, w.tilt + (e.clientY - from.y) * k));
      from = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const loose = (e: PointerEvent) => { if (e.pointerId === from?.id) from = null; };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', drop);
    el.addEventListener('pointerdown', grab); el.addEventListener('pointermove', drag); el.addEventListener('pointerup', loose); el.addEventListener('pointercancel', loose);
    return () => {
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', drop);
      el.removeEventListener('pointerdown', grab); el.removeEventListener('pointermove', drag); el.removeEventListener('pointerup', loose); el.removeEventListener('pointercancel', loose);
      cam.position.copy(was.at); cam.quaternion.copy(was.turn); cam.fov = was.fov; cam.near = was.near; cam.updateProjectionMatrix();
      if (orbit) orbit.enabled = true;
    };
  }, [get, wayRef, place, still]);

  useFrame(({ camera, gl }, dt) => {
    const w = wayRef.current, cam = camera as THREE.PerspectiveCamera, t = Math.min(dt, 0.25);
    if (w.held.size) {
      w.look += (+w.held.has('turnLeft') - +w.held.has('turnRight')) * TURN * t;
      const [dx, dy] = stride(w.look, w.held, PACE * t);
      if (dx || dy) w.spot = walk(place, w.spot, [dx, dy]);
    }
    const high = w.spot.feet + EYE; // stairs are climbed smoothly; a new room is simply there
    eye.current = eye.current === null || still || Math.abs(high - eye.current) > 1 ? high : eye.current + (high - eye.current) * Math.min(1, t * 10);
    cam.position.set(w.spot.at[0], eye.current, -w.spot.at[1]);
    cam.rotation.set(w.tilt, w.look - Math.PI / 2, 0, 'YXZ');
    const fov = cam.aspect < 1 ? 78 : 62;
    if (cam.fov !== fov || cam.near !== 0.05) { cam.fov = fov; cam.near = 0.05; cam.updateProjectionMatrix(); }
    gl.domElement.dataset.look = w.look.toFixed(3); // for tools/check_pages.mjs
    const now = `${w.spot.at.map((v) => v.toFixed(4))} ${w.spot.feet.toFixed(4)}`;
    if (now !== told.current) { told.current = now; onMove(w.spot); }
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
          onPointerDown={(e) => { if (still) return; e.currentTarget.setPointerCapture(e.pointerId); wayRef.current.held.add(go); }}
          onPointerUp={() => wayRef.current.held.delete(go)} onPointerCancel={() => wayRef.current.held.delete(go)} onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => { if (still || e.detail === 0) press(wayRef.current, place, go, still); }}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
        </button>
      ))}
    </div>
  );
}

const called = (s: Stand) => [s.room.number, s.room.name].filter(Boolean).join(' ') || 'Room without a name';

/** Go and stand in another room. */
export function Rooms({ b, all, here, onGo, more = [], onMore }: { b: Building; all: Stand[]; here: Stand | null; onGo: (s: Stand) => void; more?: { id: number; name: string }[]; onMore?: (id: number) => void }) {
  return (
    <label className="field">Stand in
      <select value={here ? all.indexOf(here) : ''} onChange={(e) => { const v = e.target.value; if (v.startsWith('c')) onMore?.(Number(v.slice(1))); else onGo(all[Number(v)]); e.target.blur(); }}>
        {!here && <option value="" disabled>no room</option>}
        {b.levels.map((lv, l) => <optgroup key={l} label={lv.name}>{all.map((s, i) => s.level === l && <option key={i} value={i}>{called(s)}</option>)}</optgroup>).reverse()}
        {more.length > 0 && <optgroup label="Captures">{more.map((h) => <option key={h.id} value={`c${h.id}`}>{h.name}</option>)}</optgroup>}
      </select>
    </label>
  );
}

export function Where({ b, all, spot, still, capture }: { b: Building; all: Stand[]; spot: Spot; still: boolean; capture?: string }) {
  const s = roomAt(all, spot);
  return (
    <p className="sizes" data-spot={`${spot.at.map((v) => v.toFixed(4))},${spot.feet.toFixed(4)}`}>
      <b role="status">{s ? `${called(s)}, ${b.levels[s.level].name}` : capture ? `In ${capture}` : 'Between rooms'}</b>. {still ? 'Pick a room, and turn with the arrows. Drag to look up and down.' : 'Walk with the arrow keys, or hold the arrows on the view. Drag to look round.'}
    </p>
  );
}
