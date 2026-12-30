'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { Ref, RefObject, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { partsOf, tallOf, type Building, type Fixture, type Point } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { thingName } from '@/lib/find';
import { add, along, carried, CATALOG, change, loadOf, lookedAt, onto, placeFor, rest, settle, takeOut, thingAt, turnFor, worldFor, type Load, type Thing } from '@/lib/furnish';
import { length } from '@/lib/glb';
import { holds, roomsOf, type Room } from '@/lib/rooms';
import { STEP, type Place } from '@/lib/walk';
import Metres from './Metres';
import { useObjects, type Run } from '../workshop';
import { bringIn, missing, modelOf } from './Models';
import { bringRun, calledOf, heightless } from './objects';
import { bodiesOf, type Mats } from './Solids';
import type { Way } from './Walk';

// Putting furniture into the building (lib/furnish.ts has the rules): what is carried goes where one looks or points, and is put down with a click.
// On the plan a thing is dragged (FloorPlan.tsx).

const m = (v: number) => v.toFixed(2);
const sizeOf = (f: Fixture) => `${m(f.size[0])} by ${m(f.size[1])} m`;
/** A thing somebody has in their hands: a new one, or one that `was` in the building, with what stands on it (`load`). `turned`: they turned it themselves, so it no longer turns by itself. */
export type Carry = { f: Fixture; was: Thing | null; turned: boolean; load?: Load };
type Put = { level: number; f: Fixture; ok: boolean };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || !!t.closest('input, textarea, select, dialog'));

/** What is chosen, what is carried, and all that can be done with it. `on`: somebody is furnishing; `walk`: from inside, and not on the plan. */
export function useFurnish({ b, on, walk, plan, picked, onChange, undo }: { b: Building; on: boolean; walk: boolean; plan: number | null; picked: Room | undefined; onChange: (b: Building) => void; undo: (() => void) | null }) {
  const [held, setCarry] = useState<Carry | null>(null), [mark, setMark] = useState<(Thing & { is: string }) | null>(null), [say, setSay] = useState('');
  const putRef = useRef<Put | null>(null), is = (t: Thing | null, was = b) => (t ? JSON.stringify(was.levels[t.level]?.fixtures?.[t.i]) : undefined);
  const chosen = on && mark && is(mark) === mark.is ? mark : null, carry = on && walk ? held : null; // whatever else changed the building: only a thing that is still there is chosen
  const choose = (t: Thing | null, was = b) => { setMark(t && { level: t.level, i: t.i, is: is(t, was)! }); setSay(''); };
  const done = (next: Building, t: Thing | null) => { onChange(next); choose(t, next); };
  const last = (next: Building, level: number): Thing => ({ level, i: next.levels[level].fixtures!.length - 1 });
  const lift = (f: Fixture, was: Thing | null, turned: boolean) => { setCarry({ f, was, turned, ...(was && { load: loadOf(b, was) }) }); setMark(null); setSay(''); putRef.current = null; if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }; // so that Enter puts it down, and does not press the last button again
  const f = chosen && b.levels[chosen.level].fixtures![chosen.i];

  /** As it would be, where it is or close to it. False when there is no room for that. */
  const alter = (t: Thing, next: Fixture, no: string, go = settle) => {
    const bare = takeOut(b, t), rooms = roomsOf(b, b.levels[t.level]), got = go(worldFor(bare), next.up ? null : rooms.find((r) => holds(r, next.at)) ?? null, next, floorsOf(b)[t.level], 0.8, loadOf(b, t));
    if (got) done(change(b, t, got), t); else setSay(no);
  };
  const act = {
    choose, lift,
    /** A new thing: into the hands of who walks, and to a good place of its own on the plan. */
    bring: (f: Fixture) => {
      if (walk) return lift(f, null, false);
      const level = plan ?? 0, rooms = roomsOf(b, b.levels[level]), place = worldFor(b), all = picked ? [picked] : [...rooms].sort((p, q) => q.area - p.area);
      for (const r of all) { const got = placeFor(b, place, level, r, f); if (got) { const next = add(b, level, got); return done(next, last(next, level)); } }
      setSay(picked ? 'There is no free place for it in this room.' : 'There is no free place for it on this floor.');
    },
    down: () => {
      const p = putRef.current;
      if (!carry || !p) return;
      if (!p.ok) return setSay('There is no room for it there.');
      const next = carry.was ? carried(b, carry.was, p.level, p.f) : { b: add(b, p.level, p.f), t: null };
      setCarry(null); done(next.b, next.t ?? last(next.b, p.level));
    },
    leave: () => { setCarry(null); choose(carry?.was ?? null); },
    /** On the plan: a thing that was dragged. */
    drag: (t: Thing, next: Fixture) => done(change(b, t, next), t),
    move: () => { if (chosen && f) lift(f, chosen, true); },
    again: () => { if (f) { if (walk) lift(f, null, true); else act.bring(f); } },
    turn: (by: number) => {
      if (carry) setCarry({ ...carry, turned: true, f: { ...carry.f, rot: (putRef.current?.f.rot ?? carry.f.rot ?? 0) + by } });
      else if (chosen && f) alter(chosen, { ...f, rot: (f.rot ?? 0) + by }, 'There is no room to turn it here.');
    },
    shift: (by: Point) => { if (chosen && f) alter(chosen, { ...f, at: [f.at[0] + by[0], f.at[1] + by[1]] }, 'It cannot go further that way.', rest); },
    size: (w: number, d: number, h?: number) => { if (chosen && f) alter(chosen, { ...f, size: [w, d], ...(h && { h }) }, 'There is no room for one of that size here.'); },
    out: () => { if (chosen) done(takeOut(b, chosen), null); },
    /** One of the visitor's own objects, already open. */
    own: async (get: () => Promise<Fixture>) => {
      setSay('Opening the model…');
      try { const got = await get(); setSay(''); act.bring(got); } catch (e) { setSay(e instanceof Error ? e.message : 'This model could not be opened.'); }
    },
    open: async (file: File) => {
      setSay('Opening the model…');
      try {
        const was = b.levels.flatMap((lv) => lv.fixtures ?? []).filter(missing).map((x) => x.file), got = await bringIn(file, file.name);
        setSay('');
        if (was.includes(got.file)) setSay(`${got.name} is back in its place.`); else act.bring(got);
      } catch (e) { setSay(e instanceof Error ? e.message : 'This file could not be opened.'); }
    },
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => { keys.current = (e) => {
    if (typing(e.target)) return;
    const hit = (what: () => void) => { e.preventDefault(); what(); };
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) { if (undo) hit(undo); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (carry) { if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) hit(act.down); else if (e.code === 'Escape') act.leave(); else if (e.code === 'KeyR') hit(() => act.turn(e.shiftKey ? -90 : 90)); return; }
    if (!chosen) return;
    if (e.code === 'KeyR') hit(() => act.turn(e.shiftKey ? -90 : 90)); else if (e.code === 'KeyM' && walk) hit(act.move); else if (e.code === 'Delete' || e.code === 'Backspace') hit(act.out); else if (e.code === 'Escape') choose(null);
  }; });
  useEffect(() => { if (!on) return; const key = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [on]);

  return { carry, chosen, f, say, putRef, act };
}
export type Furnishing = ReturnType<typeof useFurnish>;

/** What a click on the view does: `at` is where, from -1 to 1 each way, or null for its middle. True when it was meant for the furniture. */
export type Use = (at: Point | null, finger: boolean) => boolean;

/** One thing as a body, in its own frame. */
function Body({ f, mats }: { f: Fixture; mats: Mats }) {
  const own = useMemo(() => (f.kind === 'model' ? modelOf(f) : null), [f]), shape = useMemo(() => bodiesOf(f), [f]);
  useEffect(() => () => shape?.forEach((x) => x.geo.dispose()), [shape]);
  if (own) return <primitive object={own} dispose={null} />;
  if (shape) return shape.map(({ mat, geo }) => <mesh key={mat} geometry={geo} material={mats[mat]} />);
  return partsOf(f).map(([x0, x1, y0, y1, z0, z1, mat], i) => <mesh key={i} material={mats[mat]} position={[(x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2]}><boxGeometry args={[x1 - x0, z1 - z0, y1 - y0]} /></mesh>);
}

/** Inside the view: holds what is carried where one looks, or where the pointer is, and marks what is chosen. */
export function Hand({ ref, b, place, wayRef, furnish: { carry, chosen, f, putRef, act }, mats, full }: { full: boolean; ref: Ref<Use>; b: Building; place: Place; wayRef: RefObject<Way>; furnish: Furnishing; mats: Mats }) {
  const get = useThree((s) => s.get), group = useRef<THREE.Group>(null), foot = useRef<THREE.MeshBasicMaterial>(null), aim = useRef<Point | null>(null), was = useRef('');
  const floors = useMemo(() => floorsOf(b), [b]), rooms = useMemo(() => b.levels.map((lv) => roomsOf(b, lv)), [b]);
  const look = (at: Point | null) => {
    const { camera } = get(), eye = camera.position, v = new THREE.Vector3(at?.[0] ?? 0, at?.[1] ?? 0, 0.5).unproject(camera).sub(eye).normalize();
    return { at: [eye.x, -eye.z] as Point, up: eye.y, d: [v.x, -v.z, v.y] as [number, number, number] };
  };
  const hold = () => {
    if (!carry) return;
    const { at, up, d } = look(aim.current), feet = wayRef.current.spot.feet, level = Math.max(0, floors.findLastIndex((y) => y <= feet + STEP)), key = JSON.stringify([at, up, d, level, carry.f.rot, carry.turned]);
    if (key !== was.current || !putRef.current) {
      was.current = key; get().invalidate();
      const roomAt = (p: Point) => rooms[level].find((r) => holds(r, p)) ?? null;
      let to = lookedAt(place, at, up, d, floors[level]), room = roomAt(to);
      for (let k = 9; !room && k > 0; k--) { const p: Point = [at[0] + ((to[0] - at[0]) * k) / 10, at[1] + ((to[1] - at[1]) * k) / 10]; room = roomAt(p); if (room) to = p; } // who looks out of a door or a window puts it before that
      const wish: Fixture = { ...carry.f, up: 0, at: to, rot: carry.turned ? carry.f.rot : turnFor(room, to, at, carry.f.size[1]) }, got = onto(place, carry.f, at, up, d, floors[level], carry.turned, carry.load) ?? settle(place, room, wish, floors[level], undefined, carry.load); // on the desk one looks at, or else on the floor
      putRef.current = { level, f: got ?? wish, ok: !!got };
    }
    const { f: now, ok } = putRef.current;
    group.current?.position.set(now.at[0], floors[level] + (now.up ?? 0), -now.at[1]);
    if (group.current) { group.current.rotation.y = ((now.rot ?? 0) * Math.PI) / 180; group.current.visible = true; }
    foot.current?.color.set(ok ? '#2f9e6e' : '#c8412f');
  };
  useFrame(hold);
  useEffect(() => { aim.current = null; was.current = ''; }, [carry?.was, carry?.f.kind]);
  useImperativeHandle(ref, () => (at, finger) => {
    if (carry) { aim.current = at; hold(); if (!finger) act.down(); return true; } // a finger covers what it points at: it says where, and a button puts it down
    const { at: eye, up, d } = look(at), t = thingAt(b, place, eye, up, d);
    act.choose(t);
    return !!t || !full; // in the page the pointer goes to and fro between the view and the buttons, so a click beside a thing does not take it away
  });
  const turn = useRef(act.turn);
  useEffect(() => { turn.current = act.turn; });
  useEffect(() => {
    const el = get().gl.domElement;
    if (!carry) return;
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons && !document.pointerLockElement) { const r = el.getBoundingClientRect(); aim.current = [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2]; } else if (document.pointerLockElement) aim.current = null; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); if (e.deltaY) turn.current(e.deltaY > 0 ? 15 : -15); };
    el.addEventListener('pointermove', move); el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('pointermove', move); el.removeEventListener('wheel', wheel); };
  }, [get, carry]);

  const tall = f ? tallOf(f) : 0, held = carry?.f, load = carry?.load, bare = useMemo(() => (held ? { ...held, at: [0, 0] as Point, rot: 0, up: 0 } : null), [held]);
  const on = useMemo(() => (load && bare ? [...load.on.values()].map((x) => along(x, load.was, bare)) : []), [load, bare]); // what stands on it, in its own frame
  return (
    <>
      {bare && <group ref={group} visible={false}>
        <Body f={bare} mats={mats} />
        {on.map((x, i) => <group key={i} position={[x.at[0], x.kind === 'model' ? x.up ?? 0 : 0, -x.at[1]]} rotation={[0, ((x.rot ?? 0) * Math.PI) / 180, 0]}><Body f={x} mats={mats} /></group>)}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}><planeGeometry args={[bare.size[0] + 0.12, bare.size[1] + 0.12]} /><meshBasicMaterial ref={foot} transparent opacity={0.55} toneMapped={false} /></mesh>
      </group>}
      {chosen && f && <mesh position={[f.at[0], floors[chosen.level] + (f.up ?? 0) + tall / 2, -f.at[1]]} rotation={[0, ((f.rot ?? 0) * Math.PI) / 180, 0]} renderOrder={5}>
        <boxGeometry args={[f.size[0] + 0.03, tall + 0.03, f.size[1] + 0.03]} /><meshBasicMaterial color="#e0a800" transparent opacity={0.28} depthTest={false} toneMapped={false} />
      </mesh>}
    </>
  );
}

/** The things to add, and what can be done with the one that is chosen or carried. `keys`: the view has the mouse, so nothing here can be clicked. */
export function Furnish({ furnish: { carry, chosen, f, say, act }, walk, keys, finger, low, undo }: { furnish: Furnishing; walk: boolean; keys: boolean; finger: boolean; low: boolean; undo: (() => void) | null }) {
  const model = f?.kind === 'model', shop = useObjects(), [asks, setAsks] = useState<{ run: Run; high: number } | null>(null); // asks: an object that nobody has given a real size
  const own = async (run: Run) => {
    const high = await heightless(run).catch(() => null);
    if (high) setAsks({ run, high }); else await act.own(() => bringRun(run, run.metres));
  };
  return (
    <div className={low ? 'viewbar furnish hud low' : 'viewbar furnish'} role="group" aria-label="Furnish">
      {carry ? <>
        <p role="status"><b>{thingName(carry.f)}</b>, <span className="num">{sizeOf(carry.f)}</span>. {keys ? 'Look where it should go. Click puts it down, R or the wheel turns it.' : finger ? 'Look or tap where it should go.' : 'Point to where it should go and click. R or the wheel turns it, Esc leaves it.'}</p>
        {!keys && <><button type="button" onClick={act.down}>Put it here</button><button type="button" onClick={() => act.turn(90)}>Turn</button><button type="button" onClick={act.leave}>{carry.was ? 'Leave it where it was' : 'Leave it'}</button></>}
      </> : <>
        {chosen && f ? <>
          <p role="status"><b>{thingName(f)}</b>{keys ? `, ${sizeOf(f)}. M moves it, R turns it, Delete takes it out.` : model ? `, ${sizeOf(f)}, ${m(f.h!)} m high.${missing(f) ? ' Its file is not in this browser, so a box stands in its place. Bring it in again and it is back.' : ''}` : '.'}</p>
          {!keys && <>
            <Metres label="Width" least={0.05} value={f.size[0]} title={model ? 'Its depth and height follow.' : undefined} onSet={(w) => (model ? act.size(w, (f.size[1] * w) / f.size[0], (f.h! * w) / f.size[0]) : act.size(w, f.size[1]))} />
            {!model && <Metres label="Depth" least={0.05} value={f.size[1]} onSet={(d) => act.size(f.size[0], d)} />}
            {walk && <button type="button" onClick={act.move}>Move</button>}
            <button type="button" onClick={() => act.turn(90)}>Turn</button>
            <button type="button" onClick={act.again}>One more</button>
            <button type="button" onClick={act.out}>Take out</button>
          </>}
        </> : <p>{keys ? 'Click on a thing to choose it. Esc gives the mouse back.' : walk ? 'Add something, or click on a thing to move, turn or take it out.' : 'Add something, or click on a thing. Drag it to move it.'}</p>}
        {!keys && <>
          <label className="field">Add
            <select value="" onChange={(e) => { const v = e.target.value, mine = shop?.runs.find((r) => v === `o${r.id}`), c = CATALOG[Number(v)]; setAsks(null); if (mine) void own(mine); else act.bring({ kind: c.kind, size: c.size, at: [0, 0] }); e.target.blur(); }}>
              <option value="" disabled>furniture or a fitting</option>
              {!!shop?.runs.length && <optgroup label="Your objects">{shop.runs.map((r) => <option key={r.id} value={`o${r.id}`}>{calledOf(r).slice(0, 60)}</option>)}</optgroup>}
              {CATALOG.map((c, i) => <option key={i} value={i}>{c.name}</option>)}
            </select>
          </label>
          <label className="filebutton" title="A 3D model in a .glb file, such as one from the Objects page. It comes in at the size the file gives, and stays in this browser.">Bring in a .glb
            <input type="file" accept=".glb" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void act.open(file); e.target.value = ''; }} />
          </label>
          <button type="button" disabled={!undo} onClick={() => { act.choose(null); undo?.(); }}>Undo</button>
          {asks && <form className="howbig" onSubmit={(e) => { // Objects asks the same, and what is typed in one place counts in the other
            e.preventDefault();
            const box = e.currentTarget.elements.namedItem('high') as HTMLInputElement, high = length(box.value), { run } = asks;
            if (!high) return box.select();
            shop?.setMetres(run.id, high / asks.high); setAsks(null); void act.own(() => bringRun(run, high / asks.high));
          }}>
            <label className="metres">How high is {calledOf(asks.run).slice(0, 40)} really?<input name="high" type="text" autoComplete="off" autoFocus /> cm</label><button type="submit">Put it in</button><button type="button" onClick={() => setAsks(null)}>Leave it</button>
          </form>}
        </>}
      </>}
      {say && <p className="say" role="alert">{say}</p>}
    </div>
  );
}
