'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Engine, GenerationInput, GenerateModelResponse } from '@/types/3d-model';
import { AccountMenu, Gate, useAccount } from './account';
import type { Quality } from './components/InputHandler';
import { all, drop, keep } from './components/shelf';
import type { Fixture } from '@/lib/building';
import { BASE, OFFLINE, STATIC, OBJECTS } from '@/lib/site';
import { toView } from '@/lib/to-view';

export type Kind = 'photo' | 'text' | 'file';
export type Run = { id: number; kind: Kind; label: string; url: string; bytes: number; ref?: string; seconds?: number; high?: boolean; engine?: Engine; photos?: number; metres?: number; sample?: true };
/** A run as this browser keeps it. A picture that it was made from is kept as a file too: its address is good for one visit only. */
type Kept = Omit<Run, 'url' | 'ref'> & { of: string; file: ArrayBuffer; picture?: ArrayBuffer }; // of: who made it, where people sign in: two may share a browser
const GLB = 'model/gltf-binary';
let line: Promise<unknown> = Promise.resolve(); // one after another, so that an older one never lands on a newer one
const keepRun = (of: string, { url, ref, ...run }: Run) => {
  const read = (at: string) => fetch(at).then((r) => r.arrayBuffer());
  line = line.then(async () => keep('objects', run.id, { ...run, of, file: await read(url), ...(ref && { picture: await read(ref) }) } satisfies Kept)).catch(() => {}); // else it stays until the page is left
};
// engine is the GPU that runs the job: descriptions become a picture first, so they run on a photo engine too
export type Job = { engine: Engine; started: number; warm: boolean; high: boolean };
type Problem = { message: string; detail?: string } | null;

// Modal keeps a GPU for 60 s after its last request (scaledown_window in trellis_modal.py / trellis1_modal.py).
const WARM_MS = 55_000;
// Expected windows in seconds, from runs logged on 16 Nov 2026. Cold Draft took 4:09 and 5:38 through the
// app (cold starts vary). High: chair 161 s and tower 241 s of GPU work; warm High through the app 2:58.
export const WINDOW = { draft: { cold: [150, 360], warm: [30, 140] }, high: { cold: [300, 540], warm: [150, 300] } } as const;
export const halves = (s: number) => { const h = Math.round(s / 30) / 2; return `${Math.floor(h)}${h % 1 ? '½' : ''}`; };
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

type Shop = {
  runs: Run[]; active: Run | null; setActiveId: (id: number) => void; setMetres: (id: number, metres: number) => void; remove: (id: number) => void;
  /** An object on its way into the building: the Buildings page puts it into the hands of whoever walks there. */
  handed: Fixture | null; hand: (f: Fixture | null) => void;
  job: Job | null; error: Problem; setError: (p: Problem) => void;
  submit: (input: GenerationInput, quality: Quality, engine: Engine) => Promise<void>;
  openFile: (f: File | undefined) => void; openSample: () => Promise<void>;
};
const ShopContext = createContext<Shop | null>(null);
export function useShop() {
  const shop = useContext(ShopContext);
  if (!shop) throw new Error('useShop must be used inside <Workshop>');
  return shop;
}
/** The same for a page that can do without: it is null where there is no workshop round it. */
export const useObjects = () => useContext(ShopContext);

const PAGES = ([['/', 'Buildings'], ['/projects', 'Projects'], ['/objects', 'Objects'], ['/how-it-works', 'How it works']] as const).filter(([href]) => (OBJECTS || href !== '/objects') && !(STATIC && href === '/projects'));

/**
 * Sits in the root layout, which Next keeps mounted across page changes. So the run log and a job on
 * the GPU live here, not in a page: leaving the Objects page mid-job must never drop a paid result.
 */
export default function Workshop({ children }: { children: React.ReactNode }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<Problem>(null);
  const [handed, hand] = useState<Fixture | null>(null);
  const lastDone = useRef<Partial<Record<Engine, number>>>({}); // per engine: each model has its own GPU
  const path = usePathname().replace(/(.)\/$/, '$1').replace(/^\/projects\/.*/, '/projects'); // the static copy's paths end in a slash (trailingSlash)
  const home = path === '/buildings' ? path : '/'; // two addresses of one page: going from one to the other would put away the drawing that is open
  const router = useRouter();
  useEffect(() => { // the assistant was asked about the building on another page (public/site-actions.js): it opens this one and goes on
    const open = (e: Event) => { e.preventDefault(); router.push(home); };
    window.addEventListener('modelshop:open', open);
    return () => window.removeEventListener('modelshop:open', open);
  }, [router, home]);

  const account = useAccount(), who = STATIC || account?.signIn === false ? '' : account?.me?.id ?? null; // null: not known yet
  useEffect(() => { // what was made on an earlier visit
    if (who !== null) void all<Kept>('objects').then((kept) => {
      const back = kept.filter((k) => k.of === who).map(({ file, picture, ...run }): Run => ({ ...run, url: URL.createObjectURL(new Blob([file], { type: GLB })), ...(picture && { ref: URL.createObjectURL(new Blob([picture])) }) })).sort((a, b) => b.id - a.id);
      if (!back.length) return;
      setRuns((now) => [...now, ...back.filter((r) => !now.some((n) => n.id === r.id))]);
      setActiveId((now) => now ?? back[0].id);
    });
  }, [who]);

  const addRun = (run: Omit<Run, 'id'>) => {
    const id = Date.now(), made = { ...run, id };
    setRuns((rs) => [made, ...rs]);
    if (!run.sample) keepRun(who ?? '', made); // the sample is always at hand
    setActiveId(id);
    setError(null);
    // On a phone the view sits below the form. Wait for the job panel to close first, or the scroll overshoots.
    toView(1023);
  };

  const submit = async (input: GenerationInput, quality: Quality, engine: Engine) => {
    if (STATIC) return setError({ message: OFFLINE });
    const kind = input.type === 'image' ? 'photo' : 'text';
    const started = Date.now();
    const high = quality === 'high';
    setJob({ engine, started, warm: started - (lastDone.current[engine] ?? 0) < WARM_MS, high });
    setError(null);
    try {
      const res = await fetch('/api/generate-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: input.type, data: input.data, more: input.type === 'image' ? input.more : undefined, quality, engine }),
      });
      const result: GenerateModelResponse = await res.json().catch(() => ({ success: false, error: { code: `HTTP_${res.status}`, message: res.statusText } }));
      lastDone.current[engine] = Date.now();
      if (!result.success || !result.model) {
        setError({ message: 'The GPU could not make this one.', detail: result.error ? `${result.error.code}: ${result.error.message}` : undefined });
        return;
      }
      const blob = await (await fetch(`data:model/gltf-binary;base64,${result.model.data}`)).blob();
      addRun({
        kind: input.type === 'image' && input.fromText ? 'text' : kind,
        high,
        engine,
        label: input.type === 'image' ? input.name ?? 'photo' : input.data,
        url: URL.createObjectURL(blob),
        bytes: blob.size,
        ref: input.type === 'image' ? input.preview : undefined,
        photos: input.type === 'image' ? 1 + (input.more?.length ?? 0) : undefined,
        seconds: (Date.now() - started) / 1000,
      });
    } catch (e) {
      setError({ message: 'Lost the connection to the server before the model came back.', detail: e instanceof Error ? e.message : undefined });
    } finally {
      setJob(null);
    }
  };

  const openFile = (f: File | undefined) => {
    if (!f) return;
    if (!/\.glb$/i.test(f.name)) return setError({ message: 'Only .glb files open here.' });
    addRun({ kind: 'file', label: f.name, url: URL.createObjectURL(f), bytes: f.size });
  };

  const openSample = async () => {
    const blob = await fetch(`${BASE}/samples/mug.glb`).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
    if (!blob) return setError({ message: 'The sample is missing from public/samples.' });
    addRun({ kind: 'file', label: 'Sample: mug (TRELLIS.2)', url: URL.createObjectURL(blob), bytes: blob.size, ref: `${BASE}/samples/mug.jpg`, sample: true });
  };

  const setMetres = (id: number, metres: number) => {
    setRuns((rs) => rs.map((r) => (r.id === id ? { ...r, metres } : r)));
    const run = runs.find((r) => r.id === id);
    if (run && !run.sample) keepRun(who ?? '', { ...run, metres });
  };
  const remove = (id: number) => {
    const gone = runs.find((r) => r.id === id), left = runs.filter((r) => r.id !== id);
    if (gone) line = line.then(() => { URL.revokeObjectURL(gone.url); return drop('objects', id); });
    setRuns(left);
    if (id === activeId) setActiveId(left[0]?.id ?? null);
  };

  const shop: Shop = { runs, active: runs.find((r) => r.id === activeId) ?? null, setActiveId, setMetres, remove, handed, hand, job, error, setError, submit, openFile, openSample };

  return (
    <ShopContext.Provider value={shop}>
      <div className="frame">
        <header className="bar">
          <Link href={home} className="brand">Model <i>Shop</i></Link>
          <nav>
            {PAGES.map(([page, name]) => [page === '/' ? home : page, name]).map(([href, name]) => (
              <Link key={name} href={href} aria-current={path === href ? 'page' : undefined}><span>{name}</span></Link>
            ))}
          </nav>
          {job && path !== '/objects' && <Link href="/objects" className="gpu-pill" title="A model is being made. Open Objects to watch it.">Making a model</Link>}
          <AccountMenu />
        </header>
        <Gate>{children}</Gate>
      </div>
    </ShopContext.Provider>
  );
}
