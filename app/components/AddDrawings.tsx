'use client';

import { useEffect, useState } from 'react';

const API = '/api/read-drawing';
export type Wrong = { name: string; why: string };

/** Sending drawings in, for Buildings and for Projects. With `all`, the ones read without AI do not stop to ask which floors: that is free. */
export function useAdding(onAdded: (ids: string[], wrong: Wrong[]) => void, all = false) {
  const [sending, setSending] = useState('');
  const [stays, setStays] = useState(false); // the drawing must not leave this computer
  const [readers, setReaders] = useState<string[] | null>(null);
  const noAi = readers?.length === 0, here = stays || noAi; // with no AI set up, every drawing is read here

  useEffect(() => { // who would get the pictures
    fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => setReaders(d?.readers ?? null)).catch(() => { /* the general wording stays */ });
  }, []);

  /** Send the files one after the other, so they stand in line in the order they were chosen. */
  const upload = async (files: File[]) => {
    if (!files.length) return;
    const ids: string[] = [], wrong: Wrong[] = [];
    for (const [i, file] of files.entries()) {
      setSending(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : 'Uploading…');
      const form = new FormData();
      form.append('file', file);
      if (here) form.append('here', '1');
      if (here && all) form.append('all', '1');
      const r = await fetch(API, { method: 'POST', body: form }).catch(() => null);
      const d = await r?.json().catch(() => null) as { id?: string; error?: string } | null;
      if (r?.ok && d?.id) ids.push(d.id);
      else wrong.push({ name: file.name, why: d?.error ?? 'The upload did not reach the app.' });
    }
    setSending('');
    onAdded(ids, wrong);
  };
  return { all, sending, stays, setStays, readers, noAi, here, upload };
}

export default function AddDrawings({ all, sending, stays, setStays, readers, noAi, here, upload }: ReturnType<typeof useAdding>) {
  const [over, setOver] = useState(false); // a file is being dragged over the box
  return (
    <>
      {!noAi && <label className="check"><input type="checkbox" checked={stays} onChange={(e) => setStays(e.target.checked)} />This drawing must not leave this computer</label>}
      <label className="drop" data-over={over}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!sending) upload([...e.dataTransfer.files]); }}>
        <input type="file" multiple accept="application/pdf,.pdf,.dxf,.dwg" className="sr-only" disabled={!!sending}
          onChange={(e) => { upload([...e.target.files ?? []]); e.target.value = ''; }} />
        <strong>{sending || (all ? 'Choose drawing sets (PDF or DXF)' : 'Choose a drawing set (PDF or DXF)')}</strong>
        <small>{here ? 'A scan works too, with more to check.' : 'CAD drawings, not scans.'} {all ? 'Choose as many as you like.' : 'Several can wait in line.'}</small>
      </label>
      {here ? (
        <p className="hint">{noAi && 'No AI is set up in this copy of the app. '}Nothing is sent anywhere, and it is free. Walls, doors and windows are measured from the drawing&apos;s own lines, with no AI. Each plan needs a title, such as First floor plan, and its dimensions. Where the file holds its words as shapes they are recognised first, which takes some 10 seconds a page. Expect more to correct: on real plans it misses about half the doors, takes some desks and stairs for walls, and reads no furniture.</p>
      ) : (
        <>
          <p className="hint"><b>What is sent:</b> a picture of each page whose own titles do not say what it is, then a larger one of each floor you choose, with words from the drawing. <b>To:</b> {readers?.join(', and ') ?? 'the AI model this app is set up with'}.{(!readers || readers.some((r) => r.includes('Anthropic'))) && ' Anthropic keeps what it is sent for up to 30 days.'} <b>What stays here:</b> the drawing file itself and the finished building.</p>
          <p className="hint">The pages are sorted first (at most a few cents with Claude). You then choose which floors to read, at about $0.50 each.</p>
        </>
      )}
    </>
  );
}
