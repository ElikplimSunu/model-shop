'use client';

import { useEffect, useEffectEvent, useState } from 'react';
import type { Building } from '@/lib/building';
import { BASE } from '@/lib/site';

// The demo clinic's drawing set, read ahead of time from its own lines (tools/read_drawing.py --lines). Saved as plain
// files, so it works with no key, no server and in the static copy; tools/test_drawings.py checks it against a fresh reading.
const FILES = `${BASE}/samples/clinic-drawing`;
const READ_ON = '26 December 2026';
const TOUR = '#clinic'; // /buildings/#clinic is a link straight into the walk

export default function SampleDrawing({ shown, onBuilding, onSecond, onTour }: { /** The same clinic with its furniture, to walk through. */ onTour: (b: Building) => void; shown: 1 | 2 | null; onBuilding: (b: Building, id: string) => void; onSecond: (first: Building, second: Building) => void }) {
  const [err, setErr] = useState('');
  const load = (file: string) => fetch(file).then((r) => (r.ok ? r.json() as Promise<Building> : null)).catch(() => null);
  const open = async (second: boolean) => {
    setErr('');
    const [b, later] = await Promise.all([load(`${FILES}/building.json`), second ? load(`${FILES}-2/building.json`) : null]);
    if (b && later) onSecond(b, later); else if (b && !second) onBuilding(b, 'sample'); else setErr('The sample did not load. Check the connection and try again.');
  };
  const tour = () => load(`${BASE}/samples/clinic.json`).then((b) => { setErr(b ? '' : 'The clinic did not load. Check the connection and try again.'); if (b) onTour(b); });
  const arrive = useEffectEvent(() => { if (location.hash === TOUR) tour(); });
  useEffect(() => { arrive(); }, []);
  return (
    <div className="block">
      <h2>No drawing at hand?</h2>
      <button type="button" className="second" aria-pressed={shown === 1} onClick={() => open(false)}>Try the sample drawing</button>
      {shown === 1 && (
        <p className="hint" aria-live="polite">
          A two-storey clinic, read from <a className="linkish" href={`${FILES}/input.pdf`} target="_blank" rel="noreferrer">its drawing set (PDF)</a> on {READ_ON} with no AI.
          Press <b>Drawing</b> under the view to see the reading over the plan. We made this drawing ourselves and it is a clean one; real ones are harder.
        </p>
      )}
      {shown === 2 && (
        <p className="hint" aria-live="polite">A second issue of <a className="linkish" href={`${FILES}-2/input.pdf`} target="_blank" rel="noreferrer">the clinic&apos;s drawings (PDF)</a>, in which we moved two walls and took out a door. <b>Changes</b> lists what differs from <a className="linkish" href={`${FILES}/input.pdf`} target="_blank" rel="noreferrer">the first issue (PDF)</a>.</p>
      )}
      {shown && <p className="hint"><button type="button" className="linkish" onClick={() => open(shown === 1)}>{shown === 1 ? 'See what a second issue of this drawing changed' : 'Back to the first issue'}</button></p>}
      <button type="button" className="second" title="The same clinic with its furniture, from inside, with its rooms painted the way they could look." onClick={tour}>Walk through the finished clinic</button>
      {err && <div className="err" role="alert" style={{ marginTop: 12 }}><p>{err}</p></div>}
    </div>
  );
}
