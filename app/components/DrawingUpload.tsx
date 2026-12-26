'use client';

import { useEffect, useRef, useState } from 'react';
import type { Reading } from '@/lib/agent';
import type { Building } from '@/lib/building';
import type { Kept } from '@/lib/drawings';

// Upload a CAD drawing set (PDF or DXF); Claude reads it into a building, or the drawing's own lines do and nothing is sent anywhere
// (app/api/read-drawing, tools/read_drawing.py). What is sent, and to whom, is said before a file is chosen.
type Floor = NonNullable<Reading['floors']>[number] & { level: number; pick?: boolean };
type Status = Omit<Reading, 'floors'> & { id: string; name?: string; cap?: number; floors?: Floor[]; building?: Building };

const KEY = 'drawing-job'; // the drawing this panel shows
const UNREAD: Kept['state'][] = ['waiting', 'asks', 'reading'];
const API = '/api/read-drawing';
const money = (n = 0) => `$${n.toFixed(2)}`;
const STATE: Record<string, string> = { waiting: 'waiting', walls: 'reading walls', furniture: 'reading furniture', done: 'read', failed: 'failed', skipped: 'not read' };

const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const wasSent = (d: Kept) => (d.lines || (d.sent && !Object.keys(d.sent).length) ? 'Nothing was sent anywhere.'
  : d.sent ? `Sent: ${Object.entries(d.sent).map(([who, n]) => `${n} ${n === 1 ? 'picture' : 'pictures'} to ${who}`).join(', and ')}.`
  : 'Read before this app kept a record of what it sends.');

/** Where a drawing stands in the queue. */
const turn = (place = 1) => (place === 1 ? 'next in line' : `number ${place} in line`);
const DOING: Record<Kept['state'], string> = { waiting: 'waiting', asks: 'choose its floors', reading: 'being read', read: 'read', failed: 'could not be read' };

/** The drawings on this computer: those still to be read, then what is kept, where, what was sent to whom, and a way to open each or delete it for good. */
function KeptDrawings({ changed, shown, onOpen, onDeleted }: { changed: string; shown: string | null; onOpen: (id: string) => void; onDeleted: (id: string) => void }) {
  const [kept, setKept] = useState<{ where: string; days: number | null; drawings: Kept[] } | null>(null);
  const [asking, setAsking] = useState(''); // the drawing whose delete waits for a second press
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [again, setAgain] = useState(0);
  const [watched, setWatched] = useState<string[]>([]); // seen here before they were read: they stay in the short list when they are done, until they are opened

  useEffect(() => {
    let gone = false, timer = 0;
    const look = async () => {
      const d = await fetch(`${API}?kept=1`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as typeof kept; // no answer: the list stays as it was
      if (gone) return;
      const open = d?.drawings?.filter((k) => UNREAD.includes(k.state)).map((k) => k.id) ?? [];
      if (d?.drawings) { setKept(d); setWatched((w) => [...new Set([...w, ...open])].filter((id) => id !== shown || open.includes(id))); }
      if (open.length || !d) timer = window.setTimeout(look, 3000);
    };
    look();
    return () => { gone = true; clearTimeout(timer); };
  }, [changed, shown, again]);

  const del = async (id: string) => {
    setBusy(true); setErr('');
    const r = await fetch(`${API}?id=${id}`, { method: 'DELETE' }).catch(() => null);
    const d = await r?.json().catch(() => null) as { error?: string } | null;
    setBusy(false); setAsking(''); setAgain((n) => n + 1);
    if (r?.ok || r?.status === 404) onDeleted(id); else setErr(d?.error ?? 'The app did not answer, so nothing is known to be deleted.');
  };

  if (!kept?.drawings.length) return null;
  const others = kept.drawings.filter((d) => watched.includes(d.id) && d.id !== shown).reverse(); // in the order they came
  return (<>
    {others.length > 0 && (
      <div className="line">
        <h3>{shown ? 'Other drawings' : 'Drawings on their way'}</h3>
        <ul className="floors" aria-live="polite">
          {others.map((d) => (
            <li key={d.id} data-state={d.state === 'read' ? 'done' : d.state === 'reading' ? 'walls' : d.state}>
              <button type="button" className="linkish" onClick={() => { setWatched((w) => (UNREAD.includes(d.state) ? w : w.filter((id) => id !== d.id))); onOpen(d.id); }}>{d.name}</button>
              <span className="num">{d.state === 'waiting' ? turn(d.place) : DOING[d.state]}</span>
            </li>
          ))}
        </ul>
      </div>
    )}
    <details className="hint" style={{ marginTop: 14 }}>
      <summary>Kept on this computer: {kept.drawings.length} {kept.drawings.length === 1 ? 'drawing' : 'drawings'}, {size(kept.drawings.reduce((n, d) => n + d.bytes, 0))}</summary>
      <p>Each one is its drawing file, its check pictures and its building, in <span className="mono" style={{ overflowWrap: 'anywhere' }}>{kept.where}</span>. {kept.days ? `They are deleted ${kept.days} ${kept.days === 1 ? 'day' : 'days'} after the upload.` : 'They stay until you delete them.'}</p>
      <ul className="floors">
        {kept.drawings.map((d) => (
          <li key={d.id}>
            <span style={{ overflowWrap: 'anywhere' }}>{d.name}</span>
            <span className="num">{new Date(d.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · {size(d.bytes)}</span>
            <small>{d.by && `Sent in by ${d.by}. `}{UNREAD.includes(d.state) ? `Not read yet: ${d.state === 'waiting' ? turn(d.place) : DOING[d.state]}.` : `${d.state === 'failed' ? 'It could not be read. ' : ''}${wasSent(d)}`}</small>
            {asking === d.id ? (
              <small role="alert" style={{ color: 'var(--ink)' }}>
                This deletes the drawing file, its check pictures and its building from this computer. It cannot be undone.{!d.lines && (!d.sent || Object.keys(d.sent).length > 0) && ' It does not reach what was already sent: Anthropic keeps that for up to 30 days, and another model server by its own rules.'}{' '}
                <button type="button" className="linkish" disabled={busy} onClick={() => del(d.id)}>{busy ? 'Deleting…' : 'Delete for good'}</button>{' · '}
                <button type="button" className="linkish" disabled={busy} onClick={() => setAsking('')}>Keep it</button>
              </small>
            ) : (<>
              {d.id !== shown && <button type="button" className="linkish" disabled={busy} aria-label={`Open ${d.name}`} onClick={() => onOpen(d.id)}>Open</button>}
              <button type="button" className="linkish" disabled={busy} aria-label={`Delete ${d.name}`} onClick={() => { setErr(''); setAsking(d.id); }}>Delete</button>
            </>)}
          </li>
        ))}
      </ul>
      {err && <div className="err" role="alert" style={{ marginTop: 12 }}><p>{err}</p></div>}
    </details>
  </>);
}

export default function DrawingUpload({ onBuilding, onDeleted, onStatus }: { onBuilding: (b: Building, id: string) => void; onDeleted: (id: string) => void; onStatus?: (r: Reading | null, id: string | null) => void }) {
  const [id, setId] = useState<string | null>(null);
  const [s, setS] = useState<Status | null>(null);
  const [pickedRaw, setPicked] = useState<number[] | null>(null);
  const [err, setErr] = useState('');
  const [sending, setSending] = useState('');
  const [round, setRound] = useState(0); // counts up when a drawing is opened, so that opening the same one again works
  const [over, setOver] = useState(false); // a file is being dragged over the box
  const [stays, setStays] = useState(false); // the drawing must not leave this computer
  const [readers, setReaders] = useState<string[] | null>(null);
  const noAi = readers?.length === 0, here = stays || noAi; // with no AI set up, every drawing is read here
  const loaded = useRef('');

  const forget = () => { setId(null); setS(null); setPicked(null); try { localStorage.removeItem(KEY); } catch { /* fine */ } };

  useEffect(() => { // pick up a reading that was running when the page was closed
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is read after hydration; a lazy initial state would not match the server render
    try { const saved = localStorage.getItem(KEY); if (saved) setId(saved); } catch { /* storage blocked: start fresh */ }
  }, []);

  useEffect(() => { // who would get the pictures
    fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => setReaders(d?.readers ?? null)).catch(() => { /* the general wording stays */ });
  }, []);

  useEffect(() => {
    if (!id) return;
    let stop = false, timer = 0;
    const poll = async () => {
      const r = await fetch(`${API}?id=${id}`, { cache: 'no-store' }).catch(() => null);
      if (stop) return;
      if (r?.status === 404) { forget(); return; }
      const next = r?.ok ? await r.json() as Status : null;
      if (next) setS(next);
      if (!next?.done) timer = window.setTimeout(poll, 2000);
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [id, round]);

  useEffect(() => { // a finished building goes into the viewer once
    if (id && s?.building && loaded.current !== id) { loaded.current = id; onBuilding(s.building, s.lines ? `lines-${id}` : id); }
  }, [id, s, onBuilding]);

  useEffect(() => { onStatus?.(s, id); }, [s, id, onStatus]); // what the assistant can tell about it

  const open = (next: string) => {
    loaded.current = ''; setErr(''); setS(null); setPicked(null); setId(next); setRound((n) => n + 1);
    try { localStorage.setItem(KEY, next); } catch { /* the reading still runs; it just will not resume after a reload */ }
  };

  /** Send the files one after the other, so they stand in line in the order they were chosen. The first is shown. */
  const upload = async (files: File[]) => {
    if (!files.length) return;
    setErr('');
    const wrong: string[] = [];
    let first = '';
    for (const [i, file] of files.entries()) {
      setSending(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : 'Uploading…');
      const form = new FormData();
      form.append('file', file);
      if (here) form.append('here', '1');
      const r = await fetch(API, { method: 'POST', body: form }).catch(() => null);
      const d = await r?.json().catch(() => null) as { id?: string; error?: string } | null;
      if (r?.ok && d?.id) first ||= d.id;
      else wrong.push(`${files.length > 1 ? `${file.name}: ` : ''}${d?.error ?? 'The upload did not reach the app.'}`);
    }
    setSending('');
    if (first) open(first);
    setErr(wrong.join(' '));
  };

  const act = async (action: 'go' | 'cancel' | 'again', body?: object) => {
    setErr('');
    const r = await fetch(`${API}?id=${id}&action=${action}`, { method: 'POST', body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }).catch(() => null);
    if (!r?.ok) setErr((await r?.json().catch(() => null))?.error ?? 'The app did not answer.');
    else if (action === 'again') open(id!);
  };

  const floors = s?.floors ?? [];
  const lost = floors.filter((f) => f.state === 'failed').length;
  const picked = pickedRaw ?? floors.flatMap((f, i) => (f.pick === false ? [] : [i])); // the reader unticks floors it doubts
  const each = floors.length ? (s?.estimate ?? 0) / floors.length : 0;
  const toggle = (i: number) => setPicked(picked.includes(i) ? picked.filter((j) => j !== i) : [...picked, i].sort((a, b) => a - b));
  const last = s?.log?.at(-1)?.replace(/^\d\d:\d\d:\d\d /, '');

  return (
    <div className="block">
      <h2>Open a drawing<span>{(id ? s?.lines : here) ? 'no AI' : 'read by AI'}</span></h2>

      {!id && (
        <>
          {!noAi && <label className="check"><input type="checkbox" checked={stays} onChange={(e) => setStays(e.target.checked)} />This drawing must not leave this computer</label>}
          <label className="drop" data-over={over}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); if (!sending) upload([...e.dataTransfer.files]); }}>
            <input type="file" multiple accept="application/pdf,.pdf,.dxf,.dwg" className="sr-only" disabled={!!sending}
              onChange={(e) => { upload([...e.target.files ?? []]); e.target.value = ''; }} />
            <strong>{sending || 'Choose a drawing set (PDF or DXF)'}</strong>
            <small>CAD drawings with their text, not scans. Several can wait in line.</small>
          </label>
          {here ? (
            <p className="hint">{noAi && 'No AI is set up in this copy of the app. '}Nothing is sent anywhere, and it is free. Walls, doors and windows are measured from the drawing&apos;s own lines, with no AI. It works only on drawings whose floor plan titles, grid bubbles (A, B, C and 1, 2, 3) and dimensions are stored as text; most of the sets we tried are not, and it then stops and says so. Expect more to correct: on real plans it misses about half the doors, takes some desks and stairs for walls, and reads no furniture.</p>
          ) : (
            <>
              <p className="hint"><b>What is sent:</b> a picture of every page, then a larger one of each floor you choose, with words from the drawing. <b>To:</b> {readers?.join(', and ') ?? 'the AI model this app is set up with'}.{(!readers || readers.some((r) => r.includes('Anthropic'))) && ' Anthropic keeps what it is sent for up to 30 days.'} <b>What stays here:</b> the drawing file itself and the finished building.</p>
              <p className="hint">The pages are sorted first (a few cents with Claude). You then choose which floors to read, at about {money(0.5)} each.</p>
            </>
          )}
        </>
      )}

      {id && s && (
        <div className="reader" aria-live="polite">
          {s.name && <p className="hint" style={{ overflowWrap: 'anywhere' }}>{s.name}</p>}
          {!s.done && s.stage !== 'confirm' && <p className="lede-s">{s.stage === 'queued' ? `Waiting: ${turn(s.place)}. It starts by itself when there is room.` : last ?? 'Starting…'}</p>}

          {s.stage === 'confirm' && !s.done && (
            <>
              <p className="lede-s">Found {floors.length} {floors.length === 1 ? 'floor' : 'floors'}. Choose which to read:</p>
              {s.warning && <div className="err" role="alert" style={{ marginTop: 10 }}><p>{s.warning}</p></div>}
              <ul className="floors">
                {floors.map((f, i) => (
                  <li key={f.name}>
                    <label><input type="checkbox" checked={picked.includes(i)} onChange={() => toggle(i)} />{f.name}<span className="num">{f.level >= 0 ? '+' : ''}{f.level.toFixed(2)} m</span></label>
                    {f.note && <small>{f.note}</small>}
                  </li>
                ))}
              </ul>
              {s.left_out && s.left_out.length > 0 && (
                <details className="hint"><summary>{s.left_out.length} more {s.left_out.length === 1 ? 'plan' : 'plans'} could not be measured</summary>
                  <ul>{s.left_out.map((p, i) => <li key={i}>{p.name}: {p.why}</li>)}</ul>
                </details>
              )}
              <button type="button" className="go" disabled={!picked.length} onClick={() => act('go', { floors: picked })}>
                Read {picked.length} {picked.length === 1 ? 'floor' : 'floors'}<kbd>{each ? `about ${money(each * picked.length)}` : 'free'}</kbd>
              </button>
            </>
          )}

          {s.stage !== 'confirm' && floors.length > 0 && (
            <ul className="floors">
              {floors.map((f, i) => (
                <li key={f.name} data-state={f.state}>
                  <span>{f.name}</span><span className="num">{STATE[f.state] ?? f.state}</span>
                  {f.state === 'done' && <a href={`${API}?id=${id}&file=check-${i}.jpg`} target="_blank" rel="noreferrer">check</a>}
                  {f.state === 'failed' && f.note && <small>{f.note}</small>}
                  {f.doubts && f.doubts.length > 0 && <small>Not sure of: {f.doubts.join('; ')}.</small>}
                </li>
              ))}
            </ul>
          )}

          <p className="hint">{s.lines ? 'No AI, nothing sent, nothing spent' : `Spent ${money(s.cost)}${s.cap ? ` of a ${money(s.cap)} cap` : ''}`}</p>

          {s.error && <div className="err" role="alert"><p>{s.error}</p></div>}
          {s.done && (s.error || lost > 0) && (
            <><button type="button" className="second" onClick={() => act('again')}>{lost && !s.error ? `Read the failed ${lost === 1 ? 'floor' : `${lost} floors`} again` : 'Carry on reading'}</button>
              <p className="hint" style={{ marginTop: 10 }}>What was read is kept{s.lines ? '.' : ', and is not paid for twice.'}</p></>
          )}
          {s.done && s.issues && s.issues.length > 0 && <div className="err" role="alert"><p>The reading came back with problems; it is in Numbers to fix.</p></div>}
          {s.done && s.building && !s.issues?.length && (
            <p className="hint">In the viewer now. Read from the drawing, so check it: <b>Check</b> on the right lists what the reader was least sure of, and <b>Drawing</b> under the view shows everything over the plan, where you can move, delete and draw. The check links above also show the furniture. Plainer than the hand-built examples: no site, colours or facade. A floor that failed keeps its place with the outline of its neighbour and no walls inside.</p>
          )}

          <p className="hint">
            {!s.done && <><button type="button" className="linkish" onClick={() => act('cancel')}>Cancel</button>{' · '}</>}
            <button type="button" className="linkish" onClick={forget}>Read another drawing</button>
          </p>
        </div>
      )}

      {err && <div className="err" role="alert" style={{ marginTop: 12 }}><p>{err}</p></div>}
      <KeptDrawings changed={`${id} ${s?.done} ${sending}`} shown={id} onOpen={open} onDeleted={(gone) => { if (gone === id) forget(); onDeleted(gone); }} />
    </div>
  );
}
