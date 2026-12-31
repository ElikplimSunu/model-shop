'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import InputHandler from '../components/InputHandler';
import { TitleBlock } from '../components/Sheet';
import ModelViewer from '../components/ModelViewer';
import { ENGINES } from '@/types/3d-model';
import { bringRun } from '../components/objects';
import { clock, halves, mb, useShop, WINDOW, type Job } from '../workshop';

/** How long this has taken and what is usual, in the middle of the page while there is no model to look at, and else under the button. Its own component, so the one-second tick never re-renders the 3D view. */
function JobPanel({ job }: { job: Job }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, (now - job.started) / 1000);
  const { name, reads } = ENGINES[job.engine];
  // Usual windows are measured for TRELLIS.2 only; the other models show elapsed time until they have runs to go on.
  // ponytail: add their windows to WINDOW once real runs through the app have been timed
  const w = job.engine === 'trellis2' ? (job.high ? WINDOW.high : WINDOW.draft) : null;
  const [lo, hi] = w ? (job.warm ? w.warm : w.cold) : [0, 0];
  const span = w ? (Math.floor(hi / 60) + 1) * 60 : Math.max(5, Math.ceil((s + 1) / 60)) * 60;
  const pct = (x: number) => `${Math.min(100, (x / span) * 100)}%`;
  const minutes = Array.from({ length: span / 60 + 1 }, (_, i) => i);

  return (
    <div className="block job" aria-live="polite">
      <h2>On the GPU<span>{name}, {reads}{job.high ? ', High' : ''}</span></h2>
      <p className="clock num">{clock(s)}</p>
      <p>
        {!w
          ? job.warm
            ? `${name}'s GPU was used less than a minute ago, so it should still be warm.`
            : `${name} runs on its own GPU, which starts from cold. There is no usual time for it yet; a cold start alone takes a few minutes.`
          : s > hi
            ? 'Taking longer than usual. It is still waiting for the GPU to answer.'
            : job.warm
              ? `The GPU was used less than a minute ago, so it should still be warm: usually under ${halves(hi)} minutes.`
              : `The GPU starts from cold, so this usually takes ${halves(lo)} to ${halves(hi)} minutes. The next one will be quicker.`}
      </p>
      <div className="scale" aria-hidden="true">
        {minutes.slice(0, -1).map((m) => <span key={m} className="bar-seg" style={{ left: pct(m * 60), width: pct(60) }} />)}
        {w && <span className="band" style={{ left: pct(lo), width: `calc(${pct(hi)} - ${pct(lo)})` }} />}
        {minutes.map((m) => <span key={m} className="tick num" style={{ left: pct(m * 60) }}>{m}</span>)}
        <span className="now" style={{ left: pct(s) }} />
      </div>
      <p className="hint">{w ? 'Minutes. The hatched part is the usual time.' : 'Minutes'}</p>
    </div>
  );
}

export default function Objects() {
  const { runs, active, setActiveId, setMetres, remove, hand, job, error, setError, submit, openFile, openSample } = useShop();
  const activeId = active?.id ?? null;
  const fileRef = useRef<HTMLInputElement>(null), router = useRouter();
  const [going, setGoing] = useState(false), [asking, setAsking] = useState<number | null>(null); // going: a model is made ready for the building; asking: the one whose removal waits for a second press
  const place = async () => {
    if (!active) return;
    setGoing(true);
    try { hand(await bringRun(active, active.metres)); router.push('/'); } catch (e) { setError({ message: e instanceof Error ? e.message : 'This model could not be put into the building.' }); setGoing(false); }
  };

  return (
    <div className="shop">
        <main className="bench">
          <h1 className="sr-only">Objects</h1>
          <aside className="rail left" aria-label="Make an object">
            <InputHandler onSubmit={submit} isLoading={!!job} />
            {job && active && <JobPanel job={job} />}
            {error && !job && (
              <div className="block">
                <div className="err" role="alert">
                  <p>{error.message}</p>
                  {error.detail && <code>{error.detail}</code>}
                </div>
              </div>
            )}
          </aside>

          <ModelViewer
            url={active?.url ?? null}
            name={active?.label ?? 'model'}
            bytes={active?.bytes}
            reference={active?.ref}
            busy={!!job}
            waiting={job && !active && <JobPanel job={job} />}
            metres={active?.metres}
            onMetres={(m) => { if (active) setMetres(active.id, m); }}
            onPlace={place}
            going={going}
            onOpenSample={openSample}
            onError={(message) => setError({ message })}
          />

          <aside className="rail right" aria-label="Your models">
            <div className="block" style={{ borderBottom: 0, paddingBottom: 8 }}>
              <h2 data-no="03">Your models<button type="button" className="linkish" onClick={() => fileRef.current?.click()}>Open a .glb</button></h2>
              <input ref={fileRef} type="file" accept=".glb,model/gltf-binary" hidden
                onChange={(e) => { openFile(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {runs.length === 0 ? (
              <p className="log-empty">Each model you make is listed here, newest first.</p>
            ) : (
              <ul className="log">
                {runs.map((r) => (
                  <li key={r.id}>
                    <button type="button" aria-current={r.id === activeId} onClick={() => setActiveId(r.id)}>
                      {r.ref
                        ? /* eslint-disable-next-line @next/next/no-img-element -- local object URL */
                          <img className="thumb" src={r.ref} alt="" />
                        : <span className="thumb" aria-hidden="true">{r.kind === 'text' ? 'T' : '3D'}</span>}
                      <span style={{ minWidth: 0 }}>
                        <span className="name" title={r.label}>{r.label}</span>
                        <span className="meta num">
                          {r.kind === 'photo' ? ((r.photos ?? 1) > 1 ? `${r.photos} photos` : 'Photo') : r.kind === 'text' ? 'Description' : 'File'}
                          {r.engine ? ` · ${ENGINES[r.engine].name}` : ''}{r.high ? ' · High' : ''}{r.seconds ? ` · ${clock(r.seconds)}` : ''} · {mb(r.bytes)}
                        </span>
                      </span>
                    </button>
                    {asking === r.id
                      ? <p className="ask">Remove it for good? What stands in a building stays there. <button type="button" className="linkish" onClick={() => { setAsking(null); remove(r.id); }}>Remove</button> <button type="button" className="linkish" onClick={() => setAsking(null)}>Keep</button></p>
                      : <button type="button" className="linkish" aria-label={`Remove ${r.label}`} onClick={() => setAsking(r.id)}>Remove</button>}
                  </li>
                ))}
              </ul>
            )}
            {runs.length > 0 && <p className="log-empty">They are kept in this browser. Clearing its data removes them, so download what you want to keep for good.</p>}
          </aside>
        </main>
        <TitleBlock sheet="A-02" of={[['Object', active?.label ?? 'None yet'], ['Method', 'Shaped by an AI model · the sides no photo shows are guessed'], ['Units', active?.metres ? 'Metres' : 'None yet'], ['Scale', active?.metres ? 'True size' : 'Not to scale']]} />
    </div>
  );
}
