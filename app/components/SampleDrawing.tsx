'use client';

import { useState } from 'react';
import type { Building } from '@/lib/building';
import { BASE, STATIC } from '@/lib/site';

// The demo clinic's drawing set, read ahead of time from its own lines (tools/read_drawing.py --lines). Saved as plain
// files, so it works with no key, no server and in the static copy; tools/test_drawings.py checks it against a fresh reading.
const FILES = `${BASE}/samples/clinic-drawing`;
const READ_ON = '26 December 2026';

export default function SampleDrawing({ shown, onBuilding, onSecond }: { shown: 1 | 2 | null; onBuilding: (b: Building, id: string) => void; onSecond: (first: Building, second: Building) => void }) {
  const [err, setErr] = useState('');
  const load = (folder: string) => fetch(`${folder}/building.json`).then((r) => (r.ok ? r.json() as Promise<Building> : null)).catch(() => null);
  const open = async (second: boolean) => {
    setErr('');
    const [b, later] = await Promise.all([load(FILES), second ? load(`${FILES}-2`) : null]);
    if (b && later) onSecond(b, later); else if (b && !second) onBuilding(b, 'sample'); else setErr('The sample did not load. Check the connection and try again.');
  };
  return (
    <div className="block">
      <h2>No drawing at hand?</h2>
      <button type="button" className={STATIC ? 'go' : 'second'} aria-pressed={shown === 1} onClick={() => open(false)}>Try the sample drawing</button>
      {shown === 1 && (
        <p className="hint" aria-live="polite">
          In the viewer now: a two-storey clinic, read from <a className="linkish" href={`${FILES}/input.pdf`} target="_blank" rel="noreferrer">its drawing set (PDF)</a> on {READ_ON}.
          No AI took part: walls, doors and windows were measured from the drawing&apos;s own lines, and furniture was left out.
          Press <b>Drawing</b> under the view to see what was read lying over the plan, and to correct it.
          We made this drawing ourselves and it is a clean one; real drawing sets are harder.
        </p>
      )}
      {shown === 2 && (
        <p className="hint" aria-live="polite">In the viewer now: a second issue of <a className="linkish" href={`${FILES}-2/input.pdf`} target="_blank" rel="noreferrer">the clinic&apos;s drawings (PDF)</a>, in which we moved two walls and took out a door. <b>Changes</b> lists what differs from <a className="linkish" href={`${FILES}/input.pdf`} target="_blank" rel="noreferrer">the first issue (PDF)</a>.</p>
      )}
      {shown && <p className="hint"><button type="button" className="linkish" onClick={() => open(shown === 1)}>{shown === 1 ? 'See what a second issue of this drawing changed' : 'Back to the first issue'}</button></p>}
      {err && <div className="err" role="alert" style={{ marginTop: 12 }}><p>{err}</p></div>}
    </div>
  );
}
