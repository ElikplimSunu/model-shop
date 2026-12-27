// What is said about a reading, in the app (DrawingUpload) and in the public copy (ReadHere) alike.

/** What the reader doubts, one line each. A door type that is drawn five times with one doubt is one line. */
export function Doubts({ of }: { of?: string[] }) {
  if (!of?.length) return null;
  const lines = [...new Set(of)].map((d) => { const n = of.filter((x) => x === d).length; return n > 1 ? d.replace(/^[^:]+/, `$&, ${n} times`) : d; });
  return (
    <details className="hint">
      <summary>{lines.length} {lines.length === 1 ? 'thing' : 'things'} it was not sure of</summary>
      <ul>{lines.map((d) => <li key={d}>{d}</li>)}</ul>
    </details>
  );
}

/** How the reader without AI works and how much of it is right, for before a drawing is chosen. The numbers are from app/how-it-works/measured.ts. */
export function WhatItReads({ shapes = false }: { shapes?: boolean }) {
  return (
    <details className="hint">
      <summary>What it reads, and how well</summary>
      <p>Walls, doors and windows, measured from the drawing&apos;s own lines. Furniture is left out. Each plan needs a title, such as First floor plan, and its dimensions.{shapes && ' Where a file holds its words as shapes they are recognised first, which takes 10 seconds a page, or up to two minutes for a big sheet.'}</p>
      <p>In a real office building it now gets about 19 in 20 right, after we tuned it on that building. On the first try it was 6 in 10, so expect to correct some of yours.</p>
    </details>
  );
}

export const LookOver = () => <p className="hint"><b>Now look it over.</b> <b>Check</b> lists what the reader was least sure of. <b>Drawing</b> lays the reading over your plan, where you can correct it.</p>;
