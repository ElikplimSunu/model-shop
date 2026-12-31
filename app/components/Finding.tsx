'use client';

import { useFrame } from '@react-three/fiber';
import { RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { outlineOf, pointOn, straights, wallsOf, type Building, type Point } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { goalFor, goalsOf, longOf, restOf, seen, sightsOf, wayTo, type Goal, type Seen } from '@/lib/find';
import { roomsOf } from '@/lib/rooms';
import { EYE, free, roomAt, floorAt, type Place, type Spot, type Stand } from '@/lib/walk';
import { useHere, type Way } from './Walk';

// What one needs in a building one does not know: what am I looking at, where am I, and how do I get there (lib/find.ts).

const NEAR = 12; // metres: what stands further off is not named

/** A point in the middle of the view, and the name of what is there. */
export function Aim({ b, wayRef, quiet }: { b: Building; wayRef: RefObject<Way>; quiet?: boolean }) {
  const [it, setIt] = useState<Seen | null>(null);
  const sights = useMemo(() => sightsOf(b), [b]), rooms = useMemo(() => b.levels.map((lv) => roomsOf(b, lv)), [b]);
  useEffect(() => {
    const look = () => {
      const w = wayRef.current, got = seen(b, sights, { at: w.spot.at, up: w.spot.feet + EYE, look: w.look, tilt: w.tilt }, rooms), now = got && got.far < NEAR ? got : null;
      setIt((was) => (was?.name === now?.name && was?.size === now?.size ? was : now));
    };
    const each = setInterval(look, 200); // five times a second is as fast as one reads
    return () => clearInterval(each);
  }, [b, wayRef, sights, rooms]);
  return (
    <div className="aim">
      <i />
      {it && !quiet && <p><b>{it.name}</b> {it.size}{it.doubt && <> <mark>To check</mark></>}</p>}
    </div>
  );
}

/** A way that somebody asked for. `way` is null when there is none on foot. */
export type Trip = { goal: Goal; way: Spot[] | null; there?: true; in: Building };

/** Keeps a trip up to date: a new way for someone who leaves it, and an end when they are there. */
export function useTrip(b: Building, place: Place | null, wayRef: RefObject<Way>) {
  const [kept, setTrip] = useState<Trip | null>(null), trip = kept?.in === b ? kept : null; // another building: another way
  useEffect(() => {
    if (!trip?.way || !place) return;
    const { heard } = wayRef.current, end = trip.way.at(-1)!;
    let last = 0;
    const on = () => {
      const { spot } = wayRef.current, off = Math.hypot(spot.at[0] - end.at[0], spot.at[1] - end.at[1]) + Math.abs(spot.feet - end.feet), now = performance.now();
      if (trip.there) { if (off > 3) setTrip(null); return; }
      if (off < 0.7) { setTrip({ ...trip, there: true }); return; }
      if (restOf(trip.way!, spot) || now - last < 1000) return;
      last = now;
      setTrip({ ...trip, way: wayTo(place, spot, trip.goal.at) });
    };
    heard.add(on);
    return () => { heard.delete(on); };
  }, [trip, place, wayRef]);
  const ask = (goal: Goal | null, on = place): Spot[] | null => {
    if (!goal || !on) { setTrip(null); return null; }
    const w = wayRef.current, way = wayTo(on, w.spot, goal.at), first = way?.find((s) => Math.hypot(s.at[0] - w.spot.at[0], s.at[1] - w.spot.at[1]) > 0.5);
    if (first) { w.look = Math.atan2(first.at[1] - w.spot.at[1], first.at[0] - w.spot.at[0]); w.tilt = -0.2; } // turned to where it starts, and a little down to the arrows
    setTrip({ goal, way, in: b });
    return way;
  };
  return [trip, ask] as const;
}

/** Ask for a room or a door, and how far it still is. */
export function Find({ b, place, all, wayRef, trip, onAsk, onGo }: { b: Building; place: Place; all: Stand[]; wayRef: RefObject<Way>; trip: Trip | null; onAsk: (g: Goal | null) => void; onGo: (s: Goal['at'][number]) => void }) {
  const goals = useMemo(() => goalsOf(b, place, all), [b, place, all]), list = useId();
  const [missed, setMissed] = useState(''), later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const left = useHere(wayRef, (s) => { const rest = trip?.way && restOf(trip.way, s, 4); return rest ? Math.round(longOf(rest)) : null; });
  if (!goals.length) return null;
  const ask = (typed: string) => { const g = goalFor(goals, typed); setMissed(g || !typed.trim() ? '' : typed.trim()); if (g) onAsk(g); };
  const done = (el: HTMLInputElement) => { ask(el.value); el.blur(); };
  if (trip) return (
    <span className="trip">
      <span role="status">{trip.there ? <>You are at <b>{trip.goal.name}</b>.</> : trip.way ? <>{left !== null && <b className="num">{left} m</b>} to <b>{trip.goal.name}</b></> : <>No way on foot to <b>{trip.goal.name}</b>. A door may be missing in the drawing.</>}</span>
      {!trip.there && <button type="button" onClick={() => { const end = trip.way?.at(-1); onGo(trip.goal.at.find((g) => g.at === end?.at) ?? trip.goal.at[0]); onAsk(null); }}>Stand there</button>}
      <button type="button" onClick={() => onAsk(null)}>{trip.there ? 'Find another' : 'Stop'}</button>
    </span>
  );
  return (
    <form className="field find" onSubmit={(e) => { e.preventDefault(); clearTimeout(later.current); done(e.currentTarget.elements[0] as HTMLInputElement); }}>
      <label className="sr-only" htmlFor={`${list}i`}>Find</label>
      <input id={`${list}i`} list={list} placeholder="Find a room" autoComplete="off" enterKeyHint="go" aria-describedby={missed ? `${list}e` : undefined}
        onKeyDown={(e) => { const el = e.currentTarget, typed = el.value; if (e.key === 'Enter' && !e.nativeEvent.isComposing) later.current = setTimeout(() => { if (el.isConnected && el.value === typed) done(el); }); }}// Safari keeps Enter for its list of suggestions, also when none of them is picked, and the form hears nothing; where it does hear, that is the one answer
        onChange={(e) => { setMissed(''); if (goals.some((g) => g.name === e.target.value)) done(e.target); }} />{/* picked from the list, or typed out in full */}
      <datalist id={list}>{goals.map((g) => <option key={g.name} value={g.name}>{g.at.length > 1 && !g.name.startsWith('Door') ? `the nearest of ${g.at.length}` : b.levels[g.at[0].level].name}</option>)}</datalist>
      {missed && <span role="alert" id={`${list}e`}>Nothing here is called {missed}.</span>}
    </form>
  );
}

const APART = 0.7; // metres between two arrows on the floor

/** The way, as arrows on the floor. Those that have been walked past are gone. */
export function Trail({ way, wayRef }: { way: Spot[]; wayRef: RefObject<Way> }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.ShapeGeometry(new THREE.Shape([[-0.1, -0.13], [0, -0.13], [0.12, 0], [0, 0.13], [-0.1, 0.13], [0.02, 0]].map(([x, y]) => new THREE.Vector2(x, y)))), []);
  useEffect(() => () => geo.dispose(), [geo]);
  const arrows = useMemo(() => { // from the far end back, so that the first `count` of them are those still ahead
    const out: { m: THREE.Matrix4; left: number }[] = [];
    let left = 0, next = APART / 2;
    for (let i = way.length - 1; i > 0; i--) {
      const [p, q] = [way[i - 1], way[i]], flat = Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1]), L = Math.hypot(flat, q.feet - p.feet), turn = Math.atan2(q.at[1] - p.at[1], q.at[0] - p.at[0]);
      for (; next <= left + L; next += APART) {
        const k = 1 - (next - left) / L, feet = q.feet === p.feet ? p.feet : Math.max(p.feet, q.feet);
        out.push({ left: next, m: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, 0, turn)).setPosition(p.at[0] + (q.at[0] - p.at[0]) * k, feet + 0.015, -(p.at[1] + (q.at[1] - p.at[1]) * k)) });
      }
      left += L;
    }
    return out;
  }, [way]);
  useEffect(() => { arrows.forEach((a, i) => mesh.current!.setMatrixAt(i, a.m)); mesh.current!.instanceMatrix.needsUpdate = true; mesh.current!.computeBoundingSphere(); }, [arrows]);
  useFrame(() => {
    const rest = restOf(way, wayRef.current.spot, 4), left = rest ? longOf(rest) : Infinity, n = arrows.findIndex((a) => a.left > left - 0.3);
    if (mesh.current) mesh.current.count = n < 0 ? arrows.length : n;
  });
  return <instancedMesh key={arrows.length} ref={mesh} args={[geo, undefined, Math.max(1, arrows.length)]}><meshBasicMaterial color="#1f7a5c" side={THREE.DoubleSide} toneMapped={false} polygonOffset polygonOffsetFactor={-2} /></instancedMesh>;
}

const WINDOW = 26; // metres of the building that the map shows

/** This floor from above: where one stands, the way one looks, and the way that was asked for. A click on it stands you there. */
export function FloorMap({ b, place, all, wayRef, way, onGo }: { b: Building; place: Place; all: Stand[]; wayRef: RefObject<Way>; way: Spot[] | null; onGo: (s: Spot & { look: number }) => void }) {
  const floors = floorsOf(b), level = useHere(wayRef, (s) => Math.max(0, floors.findLastIndex((f) => s.feet > f - 0.6))), room = useHere(wayRef, (s) => roomAt(all, s));
  const svg = useRef<SVGSVGElement>(null), me = useRef<SVGPathElement>(null), lv = b.levels[level];
  const { d, open, box } = useMemo(() => {
    const at = ([x, y]: Point) => `${x.toFixed(2)} ${(-y).toFixed(2)}`, walls = wallsOf(lv), ring = outlineOf(lv), xs = ring.map((p) => p[0]), ys = ring.map((p) => -p[1]);
    const line = (a: Point, z: Point) => `M${at(a)}L${at(z)}`;
    return {
      d: walls.flatMap((w) => straights(w, b.wallThickness).map((p) => line(p.from, p.to))).join(''),
      open: (lv.openings ?? []).map((o) => ({ window: o.kind === 'window' || (o.sill ?? 0) > 0, d: line(pointOn(walls[o.wall], o.at), pointOn(walls[o.wall], o.at + o.width)) })),
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    };
  }, [b, lv]);
  useEffect(() => {
    let id = 0;
    const draw = () => {
      const { spot, look } = wayRef.current, side = Math.min(WINDOW, Math.max(box[2] - box[0], box[3] - box[1]) + 1.5);
      const fit = (v: number, lo: number, hi: number) => (hi - lo + 1.5 <= side ? (lo + hi - side) / 2 : Math.max(lo - 0.75, Math.min(hi + 0.75 - side, v - side / 2)));
      svg.current?.setAttribute('viewBox', `${fit(spot.at[0], box[0], box[2])} ${fit(-spot.at[1], box[1], box[3])} ${side} ${side}`);
      me.current?.setAttribute('transform', `translate(${spot.at[0]} ${-spot.at[1]}) rotate(${(-look * 180) / Math.PI}) scale(${side / WINDOW})`);
      id = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(id);
  }, [box, wayRef]);
  const path = (r: Point[]) => `M${r.map(([x, y]) => `${x} ${-y}`).join('L')}Z`;
  const jump = (e: React.MouseEvent) => {
    const m = svg.current!.getScreenCTM()!.inverse(), p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m), at: Point = [p.x, -p.y], feet = floors[level];
    if (floorAt(place, at, feet) === feet && free(place, { at, feet })) onGo({ at, feet, look: wayRef.current.look });
  };
  return (
    <svg ref={svg} className="map" role="img" aria-label={`Map of ${lv.name}. The arrow is you.`} onClick={jump}>
      <title>Click to stand there</title>
      {room?.level === level && <path className="here" fillRule="evenodd" d={[room.room.outline, ...room.room.holes].map(path).join('')} />}
      <path className="walls" d={d} />
      {open.map((o, i) => <path key={i} className={o.window ? 'window' : 'door'} d={o.d} />)}
      {way && <polyline className="way" points={way.filter((s) => s.feet > floors[level] - 0.6 && s.feet < floors[level] + lv.height - 0.6).map((s) => `${s.at[0]},${-s.at[1]}`).join(' ')} />}
      <path ref={me} className="me" d="M1.1 0L-0.75 0.75L-0.35 0L-0.75 -0.75Z" />
    </svg>
  );
}
