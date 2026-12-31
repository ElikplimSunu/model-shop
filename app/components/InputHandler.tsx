'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ENGINES, MANY, PICTURE_ENGINES, type Engine, type GenerationInput, type PictureEngine } from '@/types/3d-model';
import { OFFLINE, STATIC } from '@/lib/site';

export type Quality = 'draft' | 'high';

interface InputHandlerProps {
  onSubmit: (input: GenerationInput, quality: Quality, engine: Engine) => Promise<void>;
  isLoading: boolean;
}

const MAX_TEXT = 500;
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const EXAMPLES = [
  'Brutalist concrete observation tower with sharp geometric angles and recessed glass windows',
  'Two-storey timber house with a pitched tin roof and a wraparound veranda',
  'Traditional Japanese pagoda with curved crimson roofs and golden finials',
  'Mid-century lounge chair with curved walnut armrests and brushed steel legs',
];

type Photo = { file: File; url: string };

/** A photo as the GPU should see it, in base64. A phone keeps a photo the way its sensor lay and only notes which way is up, and the models do not read that note: so it is turned here,
 *  made no larger than the models look at, and loses what else the phone wrote in it, such as the place. A PNG or WebP goes as it is, because what is cut out in it has to stay cut out. */
async function forGpu(file: File): Promise<string> {
  let blob: Blob = file;
  if (file.type === 'image/jpeg') {
    const im = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 2048 / Math.max(im.width, im.height));
    const c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
    im.close();
    blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/jpeg', 0.95));
  }
  return new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

export default function InputHandler({ onSubmit, isLoading }: InputHandlerProps) {
  const [mode, setMode] = useState<'image' | 'text'>('image');
  const [photos, setPhotos] = useState<Photo[]>([]); // the first is the front, the others are more sides of the same object
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [quality, setQuality] = useState<Quality>('draft');
  const [engine, setEngine] = useState<Engine>('trellis2');
  const several = mode === 'image' && photos.length > 1, use = several ? MANY.engine : engine;
  const detail: Quality = use === 'trellis2' ? quality : 'draft'; // Draft / High exists only for TRELLIS.2
  // Words become a picture first (TRELLIS's text model drops style and material words), and the
  // person checks the picture before any GPU time is spent on the 3D step.
  const [picture, setPicture] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [painter, setPainter] = useState<PictureEngine>('zimage');
  const by = PICTURE_ENGINES[painter];
  // seconds spent on the picture so far: a cold GPU can take minutes, and a moving clock shows it is still working
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!drawing) return;
    const t0 = Date.now(), tick = setInterval(() => setSince(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => { clearInterval(tick); setSince(0); };
  }, [drawing]);

  // the page keeps its own copy of a preview for the run log, so these can go when the form does
  const kept = useRef(photos);
  useEffect(() => { kept.current = photos; }, [photos]);
  useEffect(() => () => kept.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  /** Photos chosen or dropped: in place of the ones that are there, or beside them as more sides. */
  const pick = (list: FileList | null, beside = false) => {
    setProblem(null);
    const files = [...(list ?? [])], had = beside ? photos : [];
    if (!files.length) return;
    if (files.some((f) => !TYPES.includes(f.type))) return setProblem('That file type will not work. Use a JPG, PNG or WebP photo.');
    const large = files.find((f) => f.size > (f.type === 'image/jpeg' ? 5 : 1) * MAX_BYTES);
    if (large) return setProblem(`That photo is ${kb(large.size)}. The limit is ${large.type === 'image/jpeg' ? '50 MB' : '10 MB'}.`);
    if (had.length + files.length > MANY.most) setProblem(`${MANY.most} photos at most. The first ${MANY.most} are used.`);
    if (!beside) photos.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([...had, ...files.slice(0, MANY.most - had.length).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };
  const drop = (p: Photo) => { URL.revokeObjectURL(p.url); setPhotos(photos.filter((x) => x !== p)); setProblem(null); };

  const makePicture = async () => {
    if (!text.trim()) return setProblem('Describe the object first.');
    if (STATIC) return setProblem(OFFLINE);
    setDrawing(true); setProblem(null); setPicture(null);
    const r = await fetch('/api/generate-image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: text.trim(), engine: painter }),
    }).then((res) => res.json()).catch(() => null);
    setDrawing(false);
    if (!r?.success) return setProblem(r?.error?.message ?? 'Lost the connection to the server.');
    setPicture(r.image);
  };

  const editText = (t: string) => { setText(t); setProblem(null); setPicture(null); }; // an old picture no longer matches

  const submit = async () => {
    if (isLoading || drawing) return;
    if (mode === 'text') {
      if (!picture) return makePicture();
      return onSubmit({ type: 'image', data: picture, preview: `data:image/jpeg;base64,${picture}`, name: text.trim(), fromText: true }, detail, engine);
    }
    if (!photos.length) return setProblem('Add a photo first.');
    const [data, ...more] = await Promise.all(photos.map((p) => forGpu(p.file))).catch(() => []);
    if (!data) return setProblem(`Could not read ${several ? 'one of those photos' : 'that photo'}. Try another one.`);
    const { file } = photos[0];
    // a fresh URL for the log, because this component revokes its own when the photo changes
    await onSubmit({ type: 'image', data, more, preview: URL.createObjectURL(file), name: file.name }, detail, use);
  };

  const ready = mode === 'text' ? text.trim().length > 0 : photos.length > 0;
  const label = isLoading ? 'Generating…' : mode === 'text' && !picture ? (drawing ? 'Drawing the picture…' : 'Make picture') : 'Generate model';

  return (
    <div className="block">
      <h2 data-no="01">Make an object</h2>

      {STATIC && <p className="hint" style={{ margin: '0 0 16px', color: 'var(--ink-2)' }}><b>In this public copy</b>, making objects is off: it needs the Model Shop server on your own computer. You can open the sample mug, or go to <Link href="/buildings" style={{ textDecoration: 'underline' }}>Buildings</Link> and make a building from numbers right here.</p>}

      <div className="tabs" role="tablist">
        {(['image', 'text'] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} disabled={isLoading || drawing}
            onClick={() => { setMode(m); setProblem(null); }}>
            {m === 'image' ? 'From a photo' : 'From a description'}
          </button>
        ))}
      </div>

      {mode === 'image' ? (
        <>
          <label className="drop" data-over={over}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); if (!isLoading) pick(e.dataTransfer.files); }}>
            <input type="file" multiple accept={TYPES.join(',')} disabled={isLoading} className="sr-only"
              onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
            {photos.length ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                <img src={photos[0].url} alt="The photo you picked" />
                <span className="caption">{photos[0].file.name}, {kb(photos[0].file.size)}</span>
              </>
            ) : (
              <>
                <strong>Drop a photo here, or click to choose one</strong>
                <small>JPG, PNG or WebP</small>
              </>
            )}
          </label>
          {photos.length > 0 && (
            <ul className="sides">
              {photos.slice(1).map((p, i) => (
                <li key={p.url}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                  <img src={p.url} alt={`Side ${i + 2}: ${p.file.name}`} />
                  <button type="button" className="linkish" disabled={isLoading} onClick={() => drop(p)}>Remove<span className="sr-only"> side {i + 2}</span></button>
                </li>
              ))}
              {photos.length < MANY.most && (
                <li>
                  <label className="add-side">
                    <input type="file" multiple accept={TYPES.join(',')} disabled={isLoading} className="sr-only"
                      onChange={(e) => { pick(e.target.files, true); e.target.value = ''; }} />
                    Add a side
                  </label>
                </li>
              )}
            </ul>
          )}
          <p className="hint">{!photos.length ? 'Best results: one object, the whole thing in frame, a plain background.'
            : several ? 'Keep the object still and walk round it: front, one side, back, other side.'
              : 'From one photo the back is a guess. If you can, add up to three more sides of the same object.'}</p>
        </>
      ) : (
        <>
          <textarea className="prompt" value={text} maxLength={MAX_TEXT} disabled={isLoading || drawing}
            placeholder="A small stone chapel with a slate roof and one arched wooden door"
            onChange={(e) => editText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }} />
          <div className="count num"><span>Describe one object</span><span>{text.length} / {MAX_TEXT}</span></div>
          <label className="field">Picture by
            <select value={painter} disabled={isLoading || drawing} onChange={(e) => setPainter(e.target.value as PictureEngine)}>
              {(Object.keys(PICTURE_ENGINES) as PictureEngine[]).map((k) => <option key={k} value={k}>{PICTURE_ENGINES[k].name}</option>)}
            </select>
          </label>
          <p className="hint">{by.where}</p>
          {picture || drawing ? (
            <>
              <div className="drop still" aria-live="polite">
                {drawing ? (
                  <>
                    {/* a framed picture sketched line by line, like the 3D view's cube while a model is made */}
                    <svg className="sketch" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
                      <rect x="6" y="8" width="52" height="48" pathLength={100} />
                      <path d="M6 46 L22 30 L34 42 L42 34 L58 48" pathLength={100} />
                      <circle cx="43" cy="21" r="5" pathLength={100} />
                    </svg>
                    <strong>Drawing the picture…</strong>
                    {/* the clock ticks every second: hidden from screen readers, or the live region would read it out each time */}
                    <small className="num">{by.name}<span aria-hidden="true"> · {Math.floor(since / 60)}:{String(since % 60).padStart(2, '0')}</span></small>
                    <small>Usually {by.wait}</small>
                  </>
                ) : (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element -- base64 from our own API */}
                    <img src={`data:image/jpeg;base64,${picture}`} alt="The picture made from your description" />
                    <span className="caption">Does it match your words? Then make it 3D.</span>
                  </>
                )}
              </div>
              {picture && !drawing && (
                <p className="hint"><button type="button" className="linkish" disabled={isLoading} onClick={makePicture}>Try another picture</button> · {by.name}, {by.wait}</p>
              )}
            </>
          ) : (
            <>
              <p className="hint">Your words become a picture first. You check it, then it becomes 3D.</p>
              <ul className="examples">
                {EXAMPLES.map((ex) => <li key={ex}><button type="button" disabled={isLoading} onClick={() => editText(ex)}>{ex}</button></li>)}
              </ul>
            </>
          )}
        </>
      )}

      {problem && <div className="err" role="alert" style={{ marginTop: 14 }}><p>{problem}</p></div>}

      <label className="field">3D model by
        <select value={use} disabled={isLoading || several} onChange={(e) => setEngine(e.target.value as Engine)}>
          {(Object.keys(ENGINES) as Engine[]).map((k) => <option key={k} value={k}>{ENGINES[k].name}</option>)}
        </select>
      </label>

      <p className="hint">{several ? `Only ${ENGINES[use].name} reads several photos. It does so` : 'Reads the picture'} with {ENGINES[use].reads}, on an NVIDIA L40S rented from Modal.</p>

      {use === 'trellis2' ? (
        <div className="quality" role="radiogroup" aria-label="Detail">
          {(['draft', 'high'] as const).map((q) => (
            <button key={q} type="button" role="radio" aria-checked={quality === q} disabled={isLoading} onClick={() => setQuality(q)}>
              {q === 'draft' ? 'Draft' : 'High'}
            </button>
          ))}
          <span>{quality === 'high' ? 'Finer detail, about 3 times the time and file size' : 'The usual detail'}</span>
        </div>
      ) : (
        <p className="hint">Its own GPU: the first run starts cold. One detail setting, the model&rsquo;s defaults.</p>
      )}

      <button type="button" className="go" disabled={!ready || isLoading || drawing} onClick={submit}>
        {label}{mode === 'text' && <kbd>⌘ ↵</kbd>}
      </button>
    </div>
  );
}
