'use client';

import { useEffect, useState } from 'react';

type Swarm = { init(): Swarm; buildAll(): Swarm; destroy(): void };
const COLOURS = ['--red', '#3b82c4', '#3a9a6a', '#d08a1e']; // those of the crew that puts up a building

/**
 * Four cursors put the page together while one reads down it. The page itself is plain text that is there from the start:
 * this only draws it. It leaves the text alone for whoever asks for less motion, and before the page is printed.
 * The cursors split the text into letters, so nothing on the page may ever be drawn again by React: it is all fixed.
 */
export default function Crew({ of }: { of: string }) {
  const [swarm, setSwarm] = useState<Swarm | null>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let made: Swarm | null = null, gone = false;
    const end = () => { gone = true; made?.destroy(); made = null; setSwarm(null); };
    import('@/lib/cursor-swarm.js').then(({ default: CursorSwarm }) => {
      const root = document.querySelector(of);
      if (gone || !root) return;
      const css = getComputedStyle(document.documentElement);
      made = new CursorSwarm({
        root, cursors: 4, colors: COLOURS.map((c) => (c.startsWith('--') ? css.getPropertyValue(c).trim() : c)), startPosition: 'outside',
        labels: false, hud: false, sparks: false, // the drafting tools stay (guides, measuring box); no name tags
        deconstruct: false, exitAfterBuild: 'edge', speed: 2, typeDuration: 1.2,
        adaptiveSpeed: false, // it went up to four times as fast whenever a whole row came into sight, too fast to follow
        onDone: () => setSwarm(null),
      }).init() as Swarm;
      setSwarm(made);
    }).catch(() => {}); // the page is all there without them
    addEventListener('beforeprint', end);
    return () => { removeEventListener('beforeprint', end); end(); };
  }, [of]);
  return swarm && <button type="button" className="linkish hurry" onClick={() => { swarm.buildAll(); setSwarm(null); }}>Show it all at once</button>;
}
