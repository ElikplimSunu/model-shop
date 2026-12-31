'use client';

import { type ReactNode, useEffect, useRef } from 'react';

// Drawn with a fine line on a square of 20, like the other sketches on the sheet.
const ICONS = {
  measure: 'M3 5.5v9M17 5.5v9M3 10h14M6 7.5 3 10l3 2.5M14 7.5l3 2.5-3 2.5',
  roof: 'M2.5 8 10 3l7.5 5M4.5 11.5V17h11v-5.5',
  home: 'M10 2.8 16.2 6.4v7.2L10 17.2l-6.2-3.6V6.4zM3.8 6.4 10 10l6.2-3.6M10 10v7.2',
  headset: 'M2.5 6h15v8h-5L11 12H9l-1.5 2h-5z',
  chair: 'M6 2.8V17M6 10.5h8V17M6 6.5h1.8V2.8H6',
  surface: 'M3.5 3.5h13v13h-13zM3.5 10 10 3.5M3.5 16.5l13-13M10 16.5l6.5-6.5',
  picture: 'M2.8 4.2h14.4v11.6H2.8zM2.8 13l4.2-4 3.2 3.2 2.3-2.2 4.7 4.2M13.6 7.6h.01',
  film: 'M2.5 6h10.2v8H2.5zM12.7 9.2 17.5 6.8v6.4l-4.8-2.4',
  full: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4',
  wall: 'M2.5 7.5h15v5h-15zM5 12.5l5-5M10 12.5l5-5',
  door: 'M2.5 16.5H6V7a9.5 9.5 0 0 1 9.5 9.5h2',
  window: 'M2.5 7.5h15v5h-15zM2.5 10h15',
  undo: 'M7 3.5 3.5 7 7 10.5M3.5 7H12a4.7 4.7 0 0 1 0 9.4H8',
  north: 'M10 2.5 14 17l-4-3.2L6 17z',
  more: 'M10 4v12M4 10h12', less: 'M4 10h12',
  turn: 'M17 10.5c0 1.9-3.1 3.5-7 3.5s-7-1.6-7-3.5S6.1 7 10 7c2 0 3.8.4 5.1 1.1M15.6 5v3.4h-3.4',
  wires: 'M10 2.8 16.2 6.4v7.2L10 17.2l-6.2-3.6V6.4zM3.8 6.4 10 10l6.2-3.6M10 10v7.2M3.8 13.6 10 10l6.2 3.6',
};

/** One tool on the shelf beside the view. `on`: whether it is in the hand; without it, it does something at once. */
export function Tool({ icon, name, on, off, title, onClick, children }: { icon: keyof typeof ICONS; name?: string; on?: boolean; off?: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={name} aria-pressed={on} disabled={off} title={title} onClick={onClick}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[icon]} /></svg>
      <span>{children}</span>
    </button>
  );
}

/** A menu that drops down from the bar. It closes when something in it was done, on Escape and on a click beside it. */
export function Menu({ name, children }: { name: string; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const shut = (e: Event) => {
      const el = box.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent) { if (e.key === 'Escape') { el.open = false; el.querySelector('summary')!.focus(); } } else if (!el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('pointerdown', shut); document.addEventListener('keydown', shut);
    return () => { document.removeEventListener('pointerdown', shut); document.removeEventListener('keydown', shut); };
  }, []);
  return (
    <details className="menu" ref={box} onClick={(e) => { if ((e.target as HTMLElement).closest('.menu > div button')) box.current!.open = false; }}>
      <summary>{name}</summary>
      <div>{children}</div>
    </details>
  );
}

/** A file one can have: for which program, what kind of file it is, and what it holds. */
export function File({ of, kind, what, off, onClick }: { of: string; kind: string; what: string; off?: boolean; onClick: () => void }) {
  return <li><button type="button" title={what} disabled={off} onClick={onClick}><b>{of}</b> <small>{kind}</small><span aria-hidden="true">{what}</span></button></li>;
}
