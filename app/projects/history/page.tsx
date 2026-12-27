'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Line } from '@/lib/log';
import { written } from '@/lib/save';
import { STATIC } from '@/lib/site';
import { stamp } from '@/lib/when';

type Shown = Line & { name?: string };

/** What was done, after the person's name. */
function said(l: Shown) {
  const it = !l.drawing ? '' : l.name ?? `drawing ${l.drawing.slice(-8)}${l.what === 'deleted' ? '' : ' (since deleted)'}`;
  switch (l.what) {
    case 'changed': return `changed ${it}, now version ${l.version}`;
    case 'accepted': return `accepted ${it}, version ${l.version}`;
    case 'downloaded': return l.file === 'drawing' ? `downloaded the drawing ${it}` : `downloaded ${it} as .${l.file}${l.version ? `, version ${l.version}` : ''}`;
    case 'moved': return `moved ${it} to another project`;
    case 'renamed': return 'renamed a project';
    case 'read': return `had ${it} read again`;
    case 'gave a role': return l.role === 'removed' ? `removed ${l.person}` : l.role === 'none' ? `took ${l.person}'s role ${l.project ? 'in a project ' : ''}away` : `gave ${l.person} the role ${l.role}${l.project ? ' in a project' : ''}`;
    case 'set a limit': return l.dollars == null ? `took the spending limit of ${l.person} away` : `let ${l.person} spend $${l.dollars} in 30 days`;
    default: return `${l.what} ${it}`.trim();
  }
}

export default function History() {
  const [log, setLog] = useState<{ lines: Shown[]; broken: number | null; total: number } | null>(null), [err, setErr] = useState('');
  useEffect(() => {
    if (STATIC) return;
    written().then(() => fetch('/api/log', { cache: 'no-store' })).then(async (r) => { const d = await r.json(); if (r.ok) setLog(d); else setErr(d.error); }).catch(() => setErr('The app did not answer.'));
  }, []);
  return (
    <main className="kept alone">
      <p className="back"><Link href="/projects">Projects</Link></p>
      <header>
        <h1>History</h1>
        {log && log.total > 0 && <p>{log.total > log.lines.length ? `The newest ${log.lines.length} of ${log.total} entries` : `${log.total} ${log.total === 1 ? 'entry' : 'entries'}`}</p>}
        {log && log.total > 0 && <a className="act" href="/api/log?as=csv">Export as .csv</a>}
      </header>
      {err && <div className="err" role="alert"><p>{err}</p></div>}
      {log?.broken && <div className="err" role="alert"><p>Entry {log.broken} does not follow from the one before it. The log was changed by something other than this app, or the machine stopped while it was being written.</p></div>}
      {log && !log.total && <p className="hint">Nothing yet. Sending in a drawing, changing or accepting a building, downloading a file and deleting are written down here.</p>}
      <ol className="history">
        {log?.lines.map((l, i) => <li key={i}><time dateTime={l.at}>{stamp(Date.parse(l.at))}</time><span><b>{l.who.name}</b> {said(l)}</span></li>)}
      </ol>
      {log && log.total > 0 && <p className="hint">Entries are only ever added. They hold no drawing names and no content: a name shown here is looked up as the drawing is called now.</p>}
    </main>
  );
}
