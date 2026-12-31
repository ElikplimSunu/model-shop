'use client';

import { useThree } from '@react-three/fiber';
import { type RefObject, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { retone, toneOf, type Tone } from '@/lib/blend';
import type { Building } from '@/lib/building';
import { called } from '@/lib/find';
import { ROUND } from '@/lib/coat';
import { HALF, inView, promptFor, roomOnly, stampOf, STYLES, viewsOf, type From, type Style } from '@/lib/imagine';
import { judge, lightOf, linesOf, type Verdict } from '@/lib/look';
import { BASE, STATIC } from '@/lib/site';
import { around, nextOf, roomAt, roomBy, type Spot, type Stand } from '@/lib/walk';
import { coatOf, FINE, helper, type Coat, type Helper } from './coat';
import { takePlates, through, turn, type Plate } from './plates';
import { all as kept, drop, keep } from './shelf';
import { useHere, type Way } from './Walk';

// The imagined look: a room painted like a photograph by an image model, and laid on the walls, the floor and the furniture where the drawing
// has them, so that one walks about in it as before. The model may paint, it may not build: every picture is measured (lib/look.ts), and one
// in which a wall moved or a door was made up is painted again. After a few tries only what is right in the best of them is used.

/** A room as it was painted: its pictures and where each was taken from. `plain`: how many sides stayed plain because the painter would not leave the building alone. */
export type Painted = { stamp: string; room: string; style: Style; words: string; at: number; plain: number; sheets: { from: From; /** The file itself (a Blob is not kept by Safari in a private window), or its address. */ picture: ArrayBuffer | string; kept: number; /** What share of it is used, if not all: where the painter did not keep to the building, it is transparent. */ part?: number; /** How light and warm its walls are. */ tone: Tone | null }[]; /** It came with the app: painted by it beforehand, not on this computer. */ ahead?: true };
type Offer = { ready: false } | { ready: true; here: boolean; px: number; dollars: number };
type Job = { room: string; done: number; of: number; rooms: number; again: boolean; since: number };
type Hands = { /** `bare`: without any paint. */ take: (all: From[], px: number, bare?: boolean) => Promise<Plate[]>; /** Whether a room wears all that is painted of it so far, or never will. */ laid: (stamp: string) => boolean; /** Whether it wears any, or never will. */ wears: (stamp: string) => boolean };

const PX = 768; // points across, of a picture that is painted and measured
const TRIES = 3, KEEP = 200; // pictures asked for of one side, and rooms that a browser keeps
const HALFWAY = 0.5, NEARLY = [0, 0.9, 0.75]; // how much of a picture has to be right for that much of it to be used, and how much for no second and no third try: the other pictures of the room show most of the rest
const base64 = (c: HTMLCanvasElement) => c.toDataURL('image/png').split(',')[1];
const drawn = (rgba: Uint8ClampedArray<ArrayBuffer>, px: number) => { const c = document.createElement('canvas'); c.width = c.height = px; c.getContext('2d', { willReadFrequently: true })!.putImageData(new ImageData(rgba, px, px), 0, 0); return c; };
const small = (c: HTMLCanvasElement, px: number) => { const s = document.createElement('canvas'); s.width = s.height = px; const g = s.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, px, px); return s; };
const fileOf = (c: HTMLCanvasElement) => new Promise<ArrayBuffer>((ok, no) => c.toBlob((b) => (b ? ok(b.arrayBuffer()) : no(new Error('This browser could not keep the picture.'))), 'image/webp', 0.9)); // Safari makes it a PNG
const pictureOf = async (from: string | ArrayBuffer) => { const im = new Image(), url = typeof from === 'string' ? from : URL.createObjectURL(new Blob([from], { type: new Uint8Array(from)[0] === 0x89 ? 'image/png' : 'image/webp' })); try { im.src = url; await im.decode(); return im; } finally { if (typeof from !== 'string') URL.revokeObjectURL(url); } };

// Rooms of the demo clinic that were painted by this same code beforehand, so that one can see what it does where there is no painter. Asked for once, by who wants to see them.
let ahead: Promise<Painted[]> | null = null;
const AHEAD = `${BASE}/samples/clinic-look`;
const bringAhead = () => (ahead ??= fetch(`${AHEAD}/index.json`).then((r) => (r.ok ? (r.json() as Promise<{ rooms: Pick<Painted, 'stamp' | 'room' | 'style' | 'plain' | 'sheets'>[] }>) : Promise.reject())).then(({ rooms }) => rooms.map((p): Painted => ({ ...p, words: '', at: 0, ahead: true, sheets: p.sheets.map((x) => ({ ...x, picture: `${AHEAD}/${x.picture}` })) }))).catch(() => { ahead = null; return []; }));

export type Looks = ReturnType<typeof useLook>;
const NONE: Stand[] = [];
/** The painted rooms of a building, and what is needed to paint more. `all`: its rooms, while somebody walks in it; `stays`: its drawing must not leave this computer, so only a painter on it will do. */
export function useLook(b: Building, all: Stand[] = NONE, stays = false) {
  const walk = all.length > 0;
  const [offer, setOffer] = useState<Offer | null>(null), [painted, setPainted] = useState<ReadonlyMap<string, Painted>>(new Map()), [shown, setShown] = useState(true);
  const [style, setStyle] = useState<Style>('plain'), [words, setWords] = useState(''), [job, setJob] = useState<Job | null>(null), [wrong, setWrong] = useState('');
  const [came, setCame] = useState<ReadonlyMap<string, Painted>>(new Map()), barred = stays && !!offer?.ready && !offer.here;
  const hands = useRef<Hands | null>(null), heard = useRef(new Set<() => void>()), stopper = useRef<AbortController | null>(null), now = useRef(b);
  useEffect(() => { now.current = b; }, [b]);
  useEffect(() => { // what this browser kept
    if (!walk) return;
    let gone = false;
    kept<Painted>('looks').then((all) => { if (!gone && all.length) setPainted((was) => new Map([...all.map((p) => [p.stamp, p] as const), ...was])); });
    return () => { gone = true; };
  }, [walk]);
  useEffect(() => { // and who there is to paint more
    if (!walk || offer) return;
    let gone = false;
    (STATIC ? Promise.resolve({ ready: false } as Offer) : fetch('/api/look').then((r) => r.json() as Promise<Offer>).catch((): Offer => ({ ready: false }))).then((o) => { if (!gone) setOffer(o); });
    return () => { gone = true; };
  }, [walk, offer]);
  useEffect(() => () => stopper.current?.abort(), []);

  /** Have the rooms that came with the app, if this building has any. */
  const bring = useCallback(() => bringAhead().then((all) => { setCame((was) => (was.size || !all.length ? was : new Map(all.map((p) => [p.stamp, p] as const)))); return all; }), []);
  const put = useCallback((p: Painted) => setPainted((was) => new Map(was).set(p.stamp, p)), []);
  /** Paint one room, picture by picture. Each new picture is taken with the ones before it already on the walls, so that the painter carries on with what it began. */
  const one = async (s: Stand, rooms: number, stop: AbortSignal) => {
    const building = now.current, stamp = stampOf(building, s.level, s.room), { views } = viewsOf(building, s.level, s.room), name = called(s.room), px = offer?.ready ? offer.px : 512;
    const before = painted.get(stamp);
    let whole = false, done: Painted = { stamp, room: name, style, words, at: Date.now(), plain: 0, sheets: [] };
    put(done); // plain walls to begin with, also where a painted room came with the app
    try {
      for (const [i, from] of views.entries()) {
        for (let k = 0; !k || (hands.current ? !hands.current.laid(stamp) && k < 500 : k < 100); k++) await new Promise((ok) => setTimeout(ok, 60)); // until the picture before this one is on the walls, or a building that is still going up stands
        const [plate] = await hands.current?.take([from], PX) ?? [], [bare] = await hands.current?.take([from], PX, true) ?? [];
        if (!plate || !bare) throw new Error('The view was closed.');
        const picture = drawn(plate.rgba, PX), g = picture.getContext('2d', { willReadFrequently: true })!, own = plate.rgba, ours = lightOf(own), lines = linesOf(roomOnly(plate.shape, PX, building, s.level, s.room, from, ROUND), PX, HALF, ours), image = base64(small(picture, px));
        let best: Verdict | null = null;
        const seen = inView(building, from), boards = STYLES[style].wood !== 'white' && !words.trim() ? seen.boards : [];
        for (let n = 0; n < TRIES && !(best && best.right >= NEARLY[n]); n++) {
          setJob({ room: name, done: i, of: views.length, rooms, again: n > 0, since: Date.now() });
          const prompt = `${promptFor(building, s.level, s.room, from, style, words, seen)}${n ? ' Follow the lines of the render to the point: walls, corners and frames are not to move, and nothing is to be added.' : ''}`;
          const res = await fetch('/api/look', { method: 'POST', signal: stop, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image, prompt, seed: 7 + n * 1000 + i }) }), said = await res.json().catch(() => null);
          if (!res.ok || !said?.image) throw new Error(said?.error ?? `The painter answered ${res.status}.`);
          g.clearRect(0, 0, PX, PX); g.drawImage(await pictureOf(`data:image/png;base64,${said.image}`), 0, 0, PX, PX);
          const verdict = judge(plate.shape, lines, ours, g.getImageData(0, 0, PX, PX).data, PX, HALF, own, boards);
          if (verdict.right >= HALFWAY && verdict.right > (best?.right ?? 0)) best = verdict;
        }
        if (best) {
          // every picture in the same daylight: that of the style, or, asked for in somebody's own words, that of the first one
          const { rgba, bad, right } = best, tone = toneOf(plate.shape, rgba, bare.rgba), like = words.trim() ? [...done.sheets, ...[...painted.values()].flatMap((p) => (p.style === style && p.words === words ? p.sheets : []))].find((x) => x.tone)?.tone : STYLES[style].tone;
          const lit = tone && like ? retone(rgba, tone, like) : tone?.tone ?? null;
          bad?.forEach((b, i) => { if (b) rgba[i * 4 + 3] = 0; });
          g.putImageData(new ImageData(rgba, PX, PX), 0, 0);
          done = { ...done, sheets: [...done.sheets, { from, picture: await fileOf(picture), kept: bad ? 1 : best.kept, ...(bad ? { part: Math.round(right * 100) / 100 } : {}), tone: lit }] };
        } else done = { ...done, plain: done.plain + 1 };
        if (stampOf(now.current, s.level, s.room) !== stamp) throw new Error(`${name} was changed while it was being painted.`);
        put(done);
      }
      whole = done.sheets.length > 0;
    } finally { // stopped half way, a room that was painted before is as it was, and in one that was not, what is done stays
      if (before && !whole) put(before); else if (done.sheets.length) await keep('looks', stamp, done); else setPainted((was) => { const next = new Map(was); next.delete(stamp); return next; });
    }
    if (!whole) setWrong((was) => `${was} None of the pictures of ${name} kept to the building, so it stays as it was. Try again, or in other words.`.trim());
    const old = await kept<Painted>('looks');
    for (const p of old.sort((x, y) => y.at - x.at).slice(KEEP)) await drop('looks', p.stamp);
  };
  /** Paint these rooms, one after another. */
  const paint = async (some: Stand[]) => {
    if (stopper.current || barred) return;
    const stop = stopper.current = new AbortController();
    setWrong(''); setShown(true);
    try { for (const [i, s] of some.entries()) await one(s, some.length - i, stop.signal); } catch (e) { if (!stop.signal.aborted) setWrong(e instanceof Error ? e.message : 'It could not be painted.'); }
    stopper.current = null; setJob(null);
  };
  const stamps = useMemo(() => new Map(all.map((s) => [s, stampOf(b, s.level, s.room)] as const)), [all, b]);
  const of = useCallback((s: Stand) => { const stamp = stamps.get(s) ?? '', p = painted.get(stamp) ?? came.get(stamp); return p?.sheets.length ? p : undefined; }, [painted, came, stamps]);
  /** Where the pictures of a room were taken: good places to see all of it from. */
  const seats = (s: Stand): Stand[] => (shown ? of(s)?.sheets ?? [] : []).map(({ from }) => ({ ...s, at: from.at, look: from.look }));
  const flip = useCallback(() => setShown((was) => !was), []), any = all.some(of);
  const laid = (s: Stand) => { const p = shown && of(s); return !p || !hands.current || hands.current.laid(p.stamp); };
  /** For the assistant: show the rooms so or plain, and say which of these are painted. */
  const show = async (on: boolean, rooms: Stand[]) => {
    setShown(on);
    const have = new Set([...painted.values(), ...await kept<Painted>('looks'), ...await bring()].flatMap((p) => (p.sheets.length ? [p.stamp] : [])));
    return rooms.filter((s) => have.has(stampOf(b, s.level, s.room)));
  };
  return { of, laid, seats, bring, show, flip: any ? flip : undefined, offer, barred, shown, setShown, style, setStyle, words, setWords, job, wrong, paint, stop: () => stopper.current?.abort(), hands, heard };
}

const NEAR = 20; // rooms that have their paint on at once, at most
const HOLDS = [400e6, 160e6]; // bytes of paint, and on a phone: a small room takes six million, a hall three times as much and more
const POINTS = [FINE, 70]; // for a metre of wall. A phone's picture is small, so it hardly shows there, and all the rooms of the clinic have their paint on at once
const onPhone = () => window.matchMedia('(pointer: coarse)').matches;

/** In the 3D view, once the whole building stands: takes the pictures, and puts the painted ones on the walls of the rooms round about. `parts` is what the walls are made of, so that they are laid anew when that changes. */
export function Coats({ b, look, all, wayRef, parts }: { b: Building; look: Looks; all: Stand[]; wayRef: RefObject<Way>; parts: unknown }) {
  const get = useThree((s) => s.get), { hands, heard, of, shown } = look, here = useHere(wayRef, (s: Spot) => roomBy(all, s)); // in a doorway too, or all the paint would come off there and be laid on anew
  const on = useRef(new Map<string, { of: Painted; parts: unknown } & Coat>());
  const near = useMemo(() => {
    if (!here) return [];
    return around(b, all, here).flatMap(({ s, seen }) => { const p = of(s); return p ? [{ s, p, seen }] : []; }).slice(0, NEAR);
  }, [b, all, of, here]);
  // What is wanted now, and whether it is seen: who looks at the plain rooms for a moment has the paint back at once. One room is done at a time, the nearest first, then those of the next floors, which are not seen before one is on the stairs; and one that is half done is finished when somebody walks on, as long as it is still near.
  const want = useRef({ near, parts, b, shown }), busy = useRef(false), said = useRef(0), wrong = useRef(new WeakSet<Painted>());
  useImperativeHandle(hands, () => ({
    take: (from, px, bare) => takePlates(get().gl, get().scene, from, px, !bare ? [] : [...on.current.values()].map((c) => c.coat)),
    laid: (stamp) => { const p = want.current.shown && want.current.near.find((r) => r.p.stamp === stamp)?.p; return !p || on.current.get(stamp)?.of === p || wrong.current.has(p); },
    wears: (stamp) => on.current.has(stamp) || want.current.near.some((r) => r.p.stamp === stamp && wrong.current.has(r.p)),
  }), [get]);
  useEffect(() => {
    const { scene, gl, invalidate } = get(), had = on.current;
    want.current = { near, parts, b, shown };
    const off = (k: string) => { const c = had.get(k); if (c) { scene.remove(c.coat); c.dispose(); had.delete(k); } };
    for (const [k, c] of had) { const r = near.find((r) => r.p.stamp === k); if (c.parts !== parts || !r) off(k); else c.show(shown && r.seen); }
    const say = async () => { // how many rooms have their paint on, once the view was drawn with it: without a graphics card that takes a while
      for (const f of heard.current) f();
      const mine = ++said.current, { near, shown } = want.current, n = String(shown ? near.filter((r) => had.get(r.p.stamp)?.of === r.p).length : 0);
      delete gl.domElement.dataset.painted; invalidate();
      await turn(); await through(gl).catch(() => {});
      if (mine === said.current) gl.domElement.dataset.painted = n;
    };
    say();
    if (busy.current || !shown || near.every((r) => had.get(r.p.stamp)?.of === r.p)) return;
    busy.current = true;
    const most = Math.min(gl.capabilities.maxTextureSize, onPhone() ? 2048 : 3072); // points across the sheet of a room: a phone has less room for them
    (async () => {
      let help: Helper | null = null;
      const holds = HOLDS[+onPhone()], choose = () => {
        const { next, off: far } = nextOf(want.current.near.filter((r) => !wrong.current.has(r.p)), (r) => { const c = had.get(r.p.stamp); return c && { bytes: c.bytes, done: c.of === r.p }; }, holds);
        for (const r of far) off(r.p.stamp);
        return next;
      };
      for (let next; want.current.shown && (next = choose());) {
        const { s, p } = next, { parts, b } = want.current, go = () => want.current.parts === parts && want.current.b === b && want.current.near.some((r) => r.p === p);
        try {
          const pictures = await Promise.all(p.sheets.map((x) => pictureOf(x.picture)));
          await turn();
          help ??= helper();
          const made = go() ? await coatOf({ gl, scene, help, b, level: s.level, room: s.room, sheets: p.sheets.map((x, i) => ({ from: x.from, picture: pictures[i] })), px: PX, points: POINTS[+onPhone()], most, without: () => [...had.values()].map((c) => c.coat), go }) : null;
          if (!made) continue;
          off(p.stamp);
          made.show(want.current.shown && want.current.near.some((r) => r.p === p && r.seen)); scene.add(made.coat); had.set(p.stamp, { of: p, parts, ...made });
          say();
        } catch { wrong.current.add(p); say(); } // its pictures are gone, or could not be worked out: it stays plain, and the others go on
      }
      help?.close(); busy.current = false;
    })();
  }, [near, parts, b, shown, get, heard]);
  useEffect(() => { const had = on.current, last = said, { scene, gl } = get(); return () => { want.current.near = []; last.current++; for (const c of had.values()) { scene.remove(c.coat); c.dispose(); } had.clear(); delete gl.domElement.dataset.painted; }; }, [get]);
  return null;
}

/** What is said on the view while a painted room is seen, so that nobody takes it for a photograph of the building. */
export function Imagined({ look, all, wayRef }: { look: Looks; all: Stand[]; wayRef: RefObject<Way> }) {
  const here = useHere(wayRef, (s: Spot) => roomBy(all, s)), p = here && look.shown && look.of(here), { hands, heard } = look;
  const ready = useSyncExternalStore((on) => { const all = heard.current; all.add(on); return () => { all.delete(on); }; }, () => !p || !!hands.current?.wears(p.stamp));
  if (!p) return null;
  return <p className="imagined">{ready ? <><b>Imagined look.</b> <span>Walls, doors, windows and the places of the furniture are from the drawing. The rest is made up.</span></> : <><b>The imagined look is coming.</b> <span>Until then this room is seen plain.</span></>}</p>;
}

/** Plain or imagined, once there is something to choose between. */
export function LookSwitch({ look: { flip, shown, setShown }, onNext }: { look: Looks; onNext?: () => void }) {
  return flip ? <>
    <span className="pair" role="group" aria-label="How the rooms look">
      <button type="button" aria-pressed={!shown} onClick={() => setShown(false)}>Plain</button>
      <button type="button" aria-pressed={shown} onClick={() => setShown(true)}>Imagined</button>
    </span>
    {onNext && <button type="button" title="Stand where the next picture of this room was taken. The P key does the same." onClick={onNext}>Next picture</button>}
  </> : null;
}

const minutes = (s: number) => (s < 90 ? 'about a minute' : `about ${Math.round(s / 60)} minutes`);
/** The panel: choose a style, have the room or the floor painted, and see it plain again. */
export function LookPanel({ b, look, all, wayRef, onNext }: { b: Building; look: Looks; all: Stand[]; wayRef: RefObject<Way>; onNext: () => void }) {
  const { offer, barred, of, bring, style, setStyle, words, setWords, job, wrong, paint, stop } = look, here = useHere(wayRef, (s: Spot) => roomAt(all, s));
  const p = here ? of(here) : undefined, same = (s: Stand) => { const q = of(s); return q?.style === style && q.words === words; }, floor = here ? all.filter((s) => s.level === here.level && !same(s)) : [];
  const pictures = useMemo(() => (here ? viewsOf(b, here.level, here.room).views.length : 0), [b, here]);
  const [more, setMore] = useState(false), go = (rooms: Stand[]) => { setMore(true); paint(rooms); }; // in a room that is painted one looks round first
  useEffect(() => { bring(); }, [bring]);
  if (!offer) return <p className="viewbar">Looking for a painter…</p>;
  const some = p?.sheets.filter((x) => x.part).length;
  const how = p && `${Math.round((p.sheets.reduce((s, x) => s + x.kept, 0) / p.sheets.length) * 100)}% of the building's lines are where the drawing has them.${some ? ` Of ${some === 1 ? 'one picture' : `${some} pictures`} only the part that kept to the building is used.` : ''}`, next = p?.plain ? `${p.plain === 1 ? 'One picture' : `${p.plain} pictures`} of this room did not keep to the building and ${p.plain === 1 ? 'was' : 'were'} left out. Next picture takes you to where the others were taken.` : 'Next picture takes you to where each one was taken.';
  const each = offer.ready && offer.here ? 50 * (offer.px / 512) ** 2 : 6;
  return (
    <div className="viewbar look" role="group" aria-label="Imagined look">
      <LookSwitch look={look} onNext={p && look.shown ? onNext : undefined} />
      {p && !job && !barred && <button type="button" className="linkish" aria-expanded={more} onClick={() => setMore(!more)}>{offer.ready ? 'Paint more' : 'How it was painted'}</button>}
      {p && !job && !barred && !more ? null : offer.ready && !barred ? <>
        <label className="field">Style<select value={style} disabled={!!job} onChange={(e) => setStyle(e.target.value as Style)}>{Object.entries(STYLES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></label>
        <label className="field words">In your words<input type="text" value={words} maxLength={200} disabled={!!job} placeholder="for example: children's ward, soft colours" onChange={(e) => setWords(e.target.value)} /></label>
        {job ? <button type="button" onClick={stop}>Stop</button> : <>
          <button type="button" disabled={!here} onClick={() => go([here!])}>{p ? 'Paint this room again' : 'Paint this room'}</button>
          {floor.some((s) => s !== here) && <button type="button" title="One room after another, those that are painted in this style already left out. Stop it whenever you like: what is done stays." onClick={() => go(floor.sort((x, y) => +(y === here) - +(x === here)))}>Paint the whole floor</button>}
        </>}
        <p role="status">{job ? `Painting ${job.room}: picture ${job.done + 1} of ${job.of}${job.again ? ', again, because something in it was not as in the drawing' : ''}${job.rooms > 1 ? `, and ${job.rooms - 1} more ${job.rooms === 2 ? 'room' : 'rooms'}` : ''}. You can walk on meanwhile.`
          : !here ? 'Go into a room to have it painted.'
            : p ? p.ahead ? `This room came painted: the app did it beforehand, on an ordinary computer. ${how} ${next}` : p.plain ? next : `${called(here.room)} is painted: ${how} ${next}`
                : `${pictures} pictures, ${minutes(pictures * each)}${offer.here ? ', on this computer. Nothing is sent anywhere.' : `, up to $${(pictures * offer.dollars).toFixed(2)} on the rented graphics card.`}`}</p>
      </> : barred ? <p>This drawing must not leave this computer, and the painter that is set up is a rented graphics card. One on this computer may do it: the README says how to start it, under &quot;A realistic look&quot;.</p>
        : <p>{p && `${p.ahead ? 'The app painted this room beforehand, on an ordinary computer. ' : ''}${how} ${next} `}{STATIC ? 'New rooms are painted by the app on your own computer; this public copy has nothing to paint with.' : 'No painter is set up yet. The README says how to start one on this computer, under "A realistic look".'}</p>}
      {wrong && <p role="alert">{wrong}</p>}
    </div>
  );
}
