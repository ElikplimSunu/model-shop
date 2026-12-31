'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { Building } from '@/lib/building';
import { called } from '@/lib/find';
import { clock, RATE, shotsOf, twoOf, type Shot, type Stop } from '@/lib/film';
import { mp4, type Format, type Pressed } from '@/lib/mp4';
import { download, slug } from '@/lib/save';
import { roomAt, type Place, type Stand } from '@/lib/walk';
import type { Looks } from './Look';
import { useHere, type Way } from './Walk';

// A film of the walk, for somebody who will not open a 3D view. The browser itself writes it while the view goes through the building, so nothing
// is sent anywhere. Each picture of the walk is drawn, pressed and given its own time, however long that takes: a slow computer makes the same smooth
// film, only later. What a film shows is out of the hands of whoever made it, so it says in the picture itself which room it is and what is imagined.

/** What is being filmed: a walk that was written down beforehand, or whatever the person does until they stop. */
type Take = { shots: Shot[] | null; name: string };
export type Films = ReturnType<typeof useFilm>;
const LONG = 1920, BITS = 12_000_000; // points along the longer side at most, and bits a second: carpet and wood grain need them
const WAIT = 6; // pictures that may wait for the encoder: each takes about 10 MB until it is pressed
const CODECS = ['avc1.640033', 'avc1.4d0033', 'avc1.420033', 'vp09.00.51.08']; // H.264 plays everywhere; VP9 is for browsers that cannot write that
const NOT = 'This browser cannot write a film. Chrome, Edge, Firefox and Safari of the last few years can, on an address that begins with https or is this computer itself.';
const setupOf = async (width: number, height: number) => {
  for (const codec of CODECS) {
    const setup: VideoEncoderConfig = { codec, width, height, bitrate: BITS, framerate: RATE, latencyMode: 'quality', ...(codec.startsWith('avc1') && { avc: { format: 'avc' } }) };
    if ((await VideoEncoder.isConfigSupported(setup).catch(() => null))?.supported) return setup;
  }
};
const same = (a: Shot, b: Shot | undefined) => !!b && a.at[0] === b.at[0] && a.at[1] === b.at[1] && a.feet === b.feet && a.look === b.look && a.tilt === b.tilt;

export function useFilm() {
  const [take, setTake] = useState<Take | null>(null), [gone, setGone] = useState(0), [said, setSaid] = useState('');
  const start = (t: Take) => { setSaid(''); setGone(0); setTake(t); };
  const done = useCallback((said: string) => { setTake(null); setSaid(said); }, []);
  return { take, gone, said, start, stop: () => setTake(null), setGone, done };
}

/** Text over several lines, none longer than `wide`. */
function lined(g: CanvasRenderingContext2D, text: string, wide: number): string[] {
  const out: string[] = [];
  for (const word of text.split(' ')) { const last = out.at(-1); if (last !== undefined && g.measureText(`${last} ${word}`).width <= wide) out[out.length - 1] = `${last} ${word}`; else out.push(word); }
  return out;
}

/** A film while it is made. `next`: how many of its pictures are written down; `at`: how long it is by now, in seconds. */
type Reel = { take: Take; g: CanvasRenderingContext2D; press: VideoEncoder; next: number; at: number; last: number; told: number; font: string; finish: () => void };

/** In the 3D view, while a film is made: walks the walk, and writes each picture down as it is drawn. */
export function Filming({ b, films, all, wayRef, look }: { b: Building; films: Films; all: Stand[]; wayRef: RefObject<Way>; look: Looks }) {
  const { take, setGone, done } = films, get = useThree((s) => s.get), on = useRef<Reel | null>(null);
  useEffect(() => {
    if (!take) return;
    const { gl, invalidate } = get(), el = gl.domElement, k = Math.min(1, LONG / Math.max(el.width, el.height)), even = (v: number) => Math.round((v * k) / 2) * 2, c = document.createElement('canvas');
    let over = false;
    c.width = even(el.width); c.height = even(el.height);
    void setupOf(c.width, c.height).then((setup) => {
      if (over) return;
      if (!setup) return done(NOT);
      const pictures: Pressed[] = [];
      let format: Format = { codec: setup.codec }, ended = false;
      const press = new VideoEncoder({
        output: (p, about) => {
          const data = new Uint8Array(p.byteLength), as = about?.decoderConfig;
          p.copyTo(data); pictures.push({ data, at: p.timestamp, key: p.type === 'key' });
          if (as) format = { codec: as.codec, colour: as.colorSpace, description: as.description && new Uint8Array(as.description instanceof ArrayBuffer ? as.description : (as.description as ArrayBufferView).buffer.slice((as.description as ArrayBufferView).byteOffset, (as.description as ArrayBufferView).byteOffset + as.description.byteLength)) };
        },
        error: () => { ended = true; on.current = null; done('This browser stopped writing the film.'); },
      });
      press.configure(setup);
      const reel: Reel = on.current = { take, g: c.getContext('2d', { alpha: false })!, press, next: 0, at: 0, last: -1, told: 0, font: getComputedStyle(document.body).fontFamily, finish: () => {
        if (ended) return;
        ended = true; on.current = null;
        void press.flush().then(() => {
          press.close();
          if (reel.at < 0.5) return done('Nothing was filmed.');
          const film = new Blob(mp4(c.width, c.height, format, pictures, reel.at * 1e6), { type: 'video/mp4' });
          download(film, `${slug(b.name)}-${slug(take.name, 'film')}`, 'mp4');
          done(`The film is saved: ${clock(reel.at)} long, ${(film.size / 1e6).toFixed(1)} MB. It was made in this browser and sent nowhere.`);
        }).catch(() => done('This browser stopped writing the film.'));
      } };
      invalidate();
    });
    return () => { over = true; on.current?.finish(); };
  }, [take, get, b.name, done]);
  useFrame(({ invalidate }, dt) => { // before the walk moves the camera
    const f = on.current;
    if (!f) return;
    const { shots } = f.take;
    if (shots) {
      if (f.next >= shots.length) return f.finish();
      const s = shots[f.next], w = wayRef.current;
      w.held.clear(); w.brief.clear(); w.spot = { at: s.at, feet: s.feet }; w.look = s.look; w.tilt = s.tilt;
    } else f.at += Math.min(dt, 0.5); // one's own walk goes by the clock, and rests in a window that nobody sees
    if (Math.floor(f.at) !== f.told) { f.told = Math.floor(f.at); setGone(f.told); }
    invalidate(); // a picture each time, also while nothing moves
  }, -1);
  useFrame(({ gl }) => { // after the view was drawn, and before it is gone again
    const f = on.current;
    if (!f || f.press.state !== 'configured' || f.press.encodeQueueSize >= WAIT) return; // a written walk waits for the encoder; one's own goes on without this picture
    const { shots } = f.take;
    if (!shots && f.at - f.last < 0.9 / RATE) return;
    const here = roomAt(all, wayRef.current.spot);
    if (shots && here && !look.laid(here)) return; // and for the paint of the room it comes into
    const { g, font } = f, { width: W, height: H } = g.canvas, px = Math.max(15, Math.round(Math.min(W, H) * 0.024)), pad = Math.round(px * 0.6);
    g.drawImage(gl.domElement, 0, 0, W, H);
    g.textBaseline = 'top';
    /** A label in a corner, as on the page. */
    const label = (lines: string[], bold: number, x: number, up: boolean, back: string, ink: string) => {
      const wide = Math.max(...lines.map((l, i) => { g.font = `${i < bold ? 600 : 400} ${px}px ${font}`; return g.measureText(l).width; })) + pad * 2, high = lines.length * px * 1.4 + pad * 1.6, y = up ? pad * 2 : H - high - pad * 2, left = x < 0 ? W - wide - pad * 2 : x;
      g.fillStyle = back; g.beginPath(); g.roundRect(left, y, wide, high, px * 0.3); g.fill();
      g.fillStyle = ink; lines.forEach((l, i) => { g.font = `${i < bold ? 600 : 400} ${px}px ${font}`; g.fillText(l, left + pad, y + pad * 0.9 + i * px * 1.4); });
    };
    if (here) label([called(here.room)], 0, pad * 2, false, 'rgba(20, 24, 24, 0.72)', '#ffffff');
    if (here && look.shown && look.of(here)) { g.font = `400 ${px}px ${font}`; label(['Imagined look', ...lined(g, 'Walls, doors, windows and the places of the furniture are from the drawing. The rest is made up.', Math.min(W * 0.8, px * 24))], 1, -1, true, '#ffe27a', '#2a2200'); }
    const write = (at: number) => { const picture = new VideoFrame(g.canvas, { timestamp: Math.round(at * 1e6), duration: Math.round(1e6 / RATE) }); f.press.encode(picture, { keyFrame: f.last < 0 || Math.floor(at / 2) !== Math.floor(f.last / 2) }); picture.close(); f.last = at; }; // a whole picture every two seconds, to jump to
    if (!shots) return write(f.at);
    do write(f.next++ / RATE); while (same(shots[f.next - 1], shots[f.next]) && f.press.encodeQueueSize < WAIT); // what stays as it is need not be drawn again
    f.at = f.next / RATE;
  }, 2);
  return null;
}

/** The panel: what to film, and how far it is. */
export function FilmPanel({ b, films, place, all, wayRef, look, still }: { b: Building; films: Films; place: Place; all: Stand[]; wayRef: RefObject<Way>; look: Looks; still: boolean }) {
  const [what, setWhat] = useState('floor'), { take, gone, said, start, stop } = films, here = useHere(wayRef, (s) => roomAt(all, s)), level = useHere(wayRef, (s) => all.reduce((a, x) => (Math.abs(x.feet - s.feet) < Math.abs(a.feet - s.feet) ? x : a)).level);
  const can = typeof VideoEncoder === 'function';
  if (!can) return <div className="viewbar film"><p>{NOT}</p></div>;
  /** Where to stand in a room: where its pictures were taken if it is painted, and else in the middle, to look round. */
  const stopOf = (s: Stand): Stop => { const seats = twoOf(look.seats(s)); return seats.length ? { views: seats, round: false } : { views: [s], round: true }; };
  const roll = () => {
    if (what === 'own') return start({ shots: null, name: 'walk' });
    const some = what === 'floor' ? all.filter((s) => s.level === level) : what === 'all' ? all : what === 'room' ? [here!] : [all[Number(what)]], w = wayRef.current;
    // a tour begins in the room one is in, a way to a room where one stands
    const name = what === 'floor' ? b.levels[level].name : what === 'all' ? 'tour' : called(some[0].room), stops = (what === 'all' ? b.levels.map((_, l) => some.filter((s) => s.level === l)).filter((l) => l.length) : [some]);
    let shots: Shot[] = [], from = { at: w.spot.at, feet: w.spot.feet, look: w.look };
    for (const s of stops) { shots = shots.concat(shotsOf(place, from, s.map(stopOf), true, still)); from = shots.at(-1) ?? from; }
    start({ shots, name });
  };
  const long = take?.shots ? take.shots.length / RATE : 0;
  return (
    <div className="viewbar film" role="group" aria-label="Film">
      {take ? <button type="button" onClick={stop}>{take.shots ? 'Stop here and save' : 'Stop and save'}</button> : <>
        <label className="field">Film<select value={what} onChange={(e) => setWhat(e.target.value)}>
          <option value="floor">A tour of {b.levels[level].name}</option>
          {b.levels.length > 1 && <option value="all">A tour of the whole building</option>}
          {here && <option value="room">This room</option>}
          <option value="own">My own walk, until I stop</option>
          <optgroup label="The way from here to">{all.map((s, i) => s !== here && <option key={i} value={i}>{called(s.room)}</option>)}</optgroup>
        </select></label>
        <button type="button" onClick={roll}>Start filming</button>
      </>}
      <p role="status">{take ? take.shots ? `Filming: ${clock(gone)} of ${clock(long)}. The view walks by itself; leave this page open.` : `Filming your walk: ${clock(gone)}. Walk as you like.`
        : said || (still ? 'Your computer asks for less motion, so the film is made of still views, one after another.' : 'The view walks from room to room and looks round, and this browser writes it into a video file. A quick computer needs less time for it than the film lasts, a slow one more.')}</p>
    </div>
  );
}
