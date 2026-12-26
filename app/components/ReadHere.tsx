'use client';

import { useEffect, useRef, useState } from 'react';
import type { Reading } from '@/lib/agent';
import { problems, type Building } from '@/lib/building';
import { kindOf } from '@/lib/kind';
import { BASE } from '@/lib/site';

// Open a drawing in the public copy of the site, which has no server: the same reader (tools/read_drawing.py --lines) runs in a
// worker in this tab (tools/in_browser). The file never leaves the browser, and once the reader is here the internet can go off.
export type Here = { building: Building; sheets: Record<number, string> };
type Said = {
  fetched?: number; total?: number; starting?: true; ready?: true; reading?: true; status?: Reading;
  done?: true; building?: Building; sheets?: Record<number, Blob>; failed?: 'start' | 'read'; why?: string;
};
const MOST = 200 * 1024 * 1024;
const STATE: Record<string, string> = { done: 'read', failed: 'failed', skipped: 'not read', walls: 'being read' };
const mb = (n: number) => (n / 1e6).toFixed(0);

export default function ReadHere({ onBuilding }: { onBuilding: (b: Building, id: string, sheets: Here['sheets']) => void }) {
  const worker = useRef<Worker | null>(null), had = useRef<[number, number] | null>(null), count = useRef(0);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(''); // what is being done now
  const [part, setPart] = useState<number | null>(null); // of the reader, how much has come
  const [ready, setReady] = useState(false);
  const [s, setS] = useState<Reading | null>(null);
  const [err, setErr] = useState('');
  const [over, setOver] = useState(false);

  const stop = () => { worker.current?.terminate(); worker.current = null; had.current = null; setBusy(''); setPart(null); setReady(false); };
  useEffect(() => () => worker.current?.terminate(), []);

  const fail = (at: 'start' | 'read', why = '') => {
    const [have, total] = had.current ?? [0, 0];
    stop();
    setErr(at === 'read' ? `This file made the reader stop, so nothing was read from it. It may be damaged, or too big for a web page. (${why})`
      : have < total || !total ? `The reader did not load${total ? `: ${mb(have)} of ${mb(total)} MB came` : ''}. Check the connection and choose the drawing again. Your file has not left this computer.`
      : `The reader loaded, but this browser could not start it. Try a current Chrome or Edge. Your file has not left this computer. (${why})`);
  };

  const ask = (file?: File, kind?: 'pdf' | 'dxf') => {
    if (!worker.current) {
      const w = worker.current = new Worker(`${BASE}/reader/worker.mjs`, { type: 'module' });
      w.onerror = (e) => fail(had.current && had.current[0] >= had.current[1] ? 'read' : 'start', e.message);
    }
    setBusy('Fetching the reader…');
    worker.current.onmessage = ({ data: d }: { data: Said }) => {
      if (d.failed) return fail(d.failed, d.why);
      if (d.total) { had.current = [d.fetched!, d.total]; setPart(d.fetched! / d.total); setBusy(`Fetching the reader: ${mb(d.fetched!)} of ${mb(d.total)} MB`); }
      if (d.starting) { setPart(null); setBusy('Starting the reader, which takes a few seconds…'); }
      if (d.reading) { setPart(null); setReady(true); setBusy('Opening the drawing…'); }
      if (d.status && !d.done) { setS(d.status); setBusy(d.status.log?.at(-1)?.replace(/^\d\d:\d\d:\d\d /, '') ?? 'Reading…'); }
      if (d.ready) { setPart(null); setReady(true); setBusy(''); }
      if (d.done) {
        setBusy(''); setS(d.status ?? null); setErr(d.status?.error ?? '');
        if (d.building && !problems(d.building).length) onBuilding(d.building, `${Date.now().toString(36)}-${++count.current}`, Object.fromEntries(Object.entries(d.sheets ?? {}).map(([n, b]) => [n, URL.createObjectURL(b)])));
        else if (d.building) setErr('The reading came back with problems, so it is not shown. Model Shop on your own computer lets you mend them.');
      }
    };
    worker.current.postMessage({ file, kind });
  };
  const open = async (file?: File) => {
    if (!file) return;
    setErr(''); setS(null); setName(file.name);
    if (file.size > MOST) return setErr('That file is over 200 MB.');
    const { kind, error } = kindOf(new Uint8Array(await file.slice(0, 4096).arrayBuffer()));
    if (kind) ask(file, kind); else setErr(error);
  };

  const floors = s?.floors ?? [];
  return (
    <div className="block">
      <h2>Open a drawing<span>no AI</span></h2>
      {!busy && (
        <label className="drop" data-over={over}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); open(e.dataTransfer.files[0]); }}>
          <input type="file" accept="application/pdf,.pdf,.dxf,.dwg" className="sr-only" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ''; }} />
          <strong>{name ? 'Choose another drawing set' : 'Choose a drawing set (PDF or DXF)'}</strong>
          <small>From a CAD program, not a scan.</small>
        </label>
      )}

      <div className="reader" aria-live="polite">
        {name && <p className="hint" style={{ overflowWrap: 'anywhere' }}>{name}</p>}
        {busy && <p className="lede-s">{busy}</p>}
        {part !== null && <progress value={part} aria-label="How much of the reader has come" />}
        {floors.length > 0 && (
          <ul className="floors">
            {floors.map((f) => (
              <li key={f.name} data-state={f.state}>
                <span>{f.name}</span><span className="num">{STATE[f.state] ?? f.state}</span>
                {f.state !== 'done' && f.note && <small>{f.note}</small>}
                {f.doubts && f.doubts.length > 0 && <small>Not sure of: {f.doubts.join('; ')}.</small>}
              </li>
            ))}
          </ul>
        )}
        {s?.warning && <div className="err" role="alert"><p>{s.warning}</p></div>}
        {!busy && s && !err && <p className="hint">In the viewer now. Check it: <b>Check</b> on the right lists what the reader was least sure of, and <b>Drawing</b> under the view shows it all over the plan, where you can correct it. It is gone when you leave this page, so download what you need.</p>}
        {err && <div className="err" role="alert"><p>{err}</p></div>}
        {busy && <p className="hint"><button type="button" className="linkish" onClick={() => { stop(); setName(''); setS(null); }}>Stop</button></p>}
      </div>

      {ready ? (
        <p className="hint"><b>The reader is in this tab now.</b> To see for yourself that your drawing goes nowhere, turn off your internet and then choose it: it is read all the same.</p>
      ) : !busy && (
        <p className="hint">Your drawing is read in this tab and is not uploaded. The reader itself comes first, about 30 MB, once for this browser. <button type="button" className="linkish" onClick={() => { setErr(''); ask(); }}>Fetch it now</button> and you can turn off your internet before you choose a file.</p>
      )}
      {!s && <p className="hint">Walls, doors and windows are measured from the drawing&apos;s own lines. Each plan needs a title, such as First floor plan, and its dimensions. Expect to correct some: on real plans it misses about half the doors, takes some desks and stairs for walls, and reads no furniture.</p>}
    </div>
  );
}
