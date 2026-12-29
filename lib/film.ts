// A walk written down beforehand, picture by picture, so that it can be filmed: at a visitor's pace, turning slowly, with a look round in each
// room. Plain arithmetic, tried in lib/film.test.ts; app/components/Film.tsx plays it and writes the film.
import { longOf, wayTo } from './find.ts';
import { sight, type Place, type Spot } from './walk.ts';

export const RATE = 30; // pictures a second
const PACE = 1.25; // metres a second: slower than one walks, or a film makes people seasick
const TURN = 1.1; // radians a second, at most
const HOLD = 2.4, ROUND = 5.5; // seconds: how long a view stays, and a look round takes
export type Shot = Spot & { look: number; tilt: number };
type View = Spot & { look: number };
/** Somewhere to go: with places in it to stand and look from, the best first. `round`: from there one looks round, and not only straight on. */
export type Stop = { views: View[]; round: boolean };

const near = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)); // an angle, the short way round
/**
 * The walk from here through these stops. `any`: in which order does not matter, so the nearest comes next each time. A stop that cannot be walked
 * to is cut to, as films do. `still`: for who asked for less motion: no walking and no turning, one view after another.
 */
export function shotsOf(place: Place, from: View, stops: Stop[], any = false, still = false): Shot[] {
  const out: Shot[] = [], left = [...stops];
  let now: Shot = { at: from.at, feet: from.feet, look: from.look, tilt: 0 }, spin = 0;
  const put = () => out.push({ ...now });
  /** One picture's worth of turning towards a look: it starts softly and ends softly. */
  const turn = (look: number) => { const dt = 1 / RATE, off = near(look - now.look); spin = Math.max(-TURN, Math.min(TURN, spin + (off * 7 - spin * 5.3) * dt)); now = { ...now, look: now.look + spin * dt }; return Math.abs(off) + Math.abs(spin) < 0.02; };
  const stay = (s: number) => { for (let i = 0; i < s * RATE; i++) put(); };
  const face = (look: number) => { for (let i = 0; i < 6 * RATE && !turn(look); i++) put(); };
  const along = (way: Spot[], end: number) => {
    const long = longOf(way), at = (d: number): Spot => { for (let i = 1; i < way.length; i++) { const [a, z] = [way[i - 1], way[i]], part = longOf([a, z]); if (d <= part || i === way.length - 1) { const t = part ? Math.min(1, d / part) : 1; return { at: [a.at[0] + (z.at[0] - a.at[0]) * t, a.at[1] + (z.at[1] - a.at[1]) * t], feet: a.feet + (z.feet - a.feet) * t }; } d -= part; } return way[0]; };
    for (let gone = 0, pace = 0, i = 0; gone < long - 0.005 && i < 600 * RATE; i++) {
      const on = at(Math.min(long, gone + 0.9)), ahead = Math.hypot(on.at[0] - now.at[0], on.at[1] - now.at[1]) > 0.05 && long - gone > 0.9 ? Math.atan2(on.at[1] - now.at[1], on.at[0] - now.at[0]) : end;
      turn(ahead);
      const facing = Math.max(0, Math.min(1, Math.cos(near(ahead - now.look)) * 1.6 - 0.5)), most = PACE * (long - gone < 0.9 ? 1 : facing) * Math.min(1, 0.12 + (long - gone) * 1.2); // first turn, then go, and slow down before the end
      pace += Math.max(-3 / RATE, Math.min(1.8 / RATE, most - pace)); gone = Math.min(long, gone + Math.max(0, pace) / RATE);
      now = { ...now, ...at(gone) };
      put();
    }
  };
  /** Which of these views is walked to first, and how; or null. */
  const go = (views: View[]) => { const way = still ? null : wayTo(place, now, views); if (!way) return null; const end = way.at(-1)!; return { way, view: views.find((v) => v.at === end.at) ?? views[0] }; };
  const see = (v: View, round: boolean) => {
    if (still) { for (const k of round ? [0, 1, 2, 3] : [0]) { now = { ...now, at: v.at, feet: v.feet, look: v.look + (k * Math.PI) / 2 }; stay(HOLD); } return; }
    face(v.look); stay(round ? 0.4 : HOLD);
    if (!round) return;
    const side = sight(place, v, v.look + 1) > sight(place, v, v.look - 1) ? 1 : -1; // first to where there is more to see
    for (let i = 0; i < ROUND * RATE; i++) { turn(v.look + Math.sin((i / (ROUND * RATE)) * Math.PI * 2) * 0.75 * side); put(); }
    face(v.look);
  };
  if (!still) stay(0.6);
  while (left.length) {
    const next = go((any ? left : left.slice(0, 1)).map((s) => s.views[0])), k = next && any ? left.findIndex((s) => s.views[0] === next.view) : 0, [stop] = left.splice(Math.max(0, k), 1);
    for (const [i, view] of stop.views.entries()) {
      const to = i ? go([view]) : next;
      if (to) along(to.way, view.look); else { now = { ...view, tilt: 0 }; spin = 0; }
      see(view, stop.round);
    }
  }
  return out;
}

/** Of the places where the pictures of a room were taken, the one it is entered at and the one that looks the other way: more would be the same again. */
export function twoOf<T extends View>(views: T[]): T[] {
  if (views.length < 2) return views;
  const other = views.slice(1).reduce((a, z) => (Math.cos(z.look - views[0].look) < Math.cos(a.look - views[0].look) ? z : a));
  return [views[0], other];
}

/** 95 seconds: "1:35". */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
