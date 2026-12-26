'use client';

import { useState } from 'react';
import type { Building } from '@/lib/building';
import { BASE } from '@/lib/site';

// The demo clinic's drawing set, read ahead of time from its own lines (tools/read_drawing.py --lines). Saved as plain
// files, so it works with no key, no server and in the static copy; tools/test_drawings.py checks it against a fresh reading.
const FILES = `${BASE}/samples/clinic-drawing`;
const READ_ON = '26 December 2026';

export default function SampleDrawing({ shown, onBuilding }: { shown: boolean; onBuilding: (b: Building, id: string) => void }) {
  const [err, setErr] = useState('');
  const open = async () => {
    setErr('');
    const b = await fetch(`${FILES}/building.json`).then((r) => (r.ok ? r.json() as Promise<Building> : null)).catch(() => null);
    if (b) onBuilding(b, 'sample'); else setErr('The sample did not load. Check the connection and try again.');
  };
  return (
    <div className="block">
      <h2 className="label"><b>·</b>Sample drawing<span className="aside">no AI, no key</span></h2>
      <button type="button" className="go" aria-pressed={shown} onClick={open}>Try the sample drawing<kbd>free</kbd></button>
      {shown && (
        <p className="hint" aria-live="polite">
          In the viewer now: a two-storey clinic, read from <a className="linkish" href={`${FILES}/input.pdf`} target="_blank" rel="noreferrer">its drawing set (PDF)</a> on {READ_ON}.
          No AI took part: walls, doors and windows were measured from the drawing&apos;s own lines, and furniture was left out.
          Check it against the plan: <a className="linkish" href={`${FILES}/check-0.jpg`} target="_blank" rel="noreferrer">ground floor</a>, <a className="linkish" href={`${FILES}/check-1.jpg`} target="_blank" rel="noreferrer">first floor</a> (blue walls, orange doors, purple windows).
          We made this drawing ourselves and it is a clean one; real drawing sets are harder.
        </p>
      )}
      {err && <div className="err" role="alert" style={{ marginTop: 12 }}><p>{err}</p></div>}
    </div>
  );
}
