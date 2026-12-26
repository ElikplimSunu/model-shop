import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { problems, type Building } from '@/lib/building';
import { again, at, enqueue, ID, JOBS, keepDays, kept, nameOf, remove, statusOf, stop, type Status } from '@/lib/drawings';
import { own } from '@/lib/guard';

// Reads an uploaded drawing set into a building with tools/read_drawing.py (Claude API, or no AI at all). Drawings wait their turn: lib/drawings.ts.
// POST (form field "file")       start a reading, or put it in the queue; returns { id }. With field "here" = 1 no AI is used and nothing is sent anywhere
// GET                            who does the AI reading: { readers: ["Claude (claude-opus-5-5) at Anthropic"] }; none when no AI is set up
// GET  ?kept=1                   the drawings on this computer, where they are, and how long they stay
// GET  ?id=                      its status (stage "queued" with its place, 1 being next), and the building when done
// GET  ?id=&file=check-3.jpg     a check picture, or sheet-3.jpg: the plan alone, for the page to draw on
// GET  ?id=&file=read            the building as it was first read, before any correction
// POST ?id=&action=save          body: the corrected building, kept beside what was read
// POST ?id=&action=go            body { floors: number[] }: read those floors, when it is its turn
// POST ?id=&action=cancel        stop it, or take it out of the queue
// POST ?id=&action=again         read what failed or was cancelled; what was read is kept, and nothing is paid for twice
// DELETE ?id=                    stop it, and delete the drawing with everything made from it
export const dynamic = 'force-dynamic';

const ROOT = process.cwd();
const MAX_BYTES = 200 * 1024 * 1024;
const MAX_SAVE = 20 * 1024 * 1024;

/** Who gets the drawing's pictures, for the page to say before an upload: Claude, unless DRAWING_MODELS gives a job to another server. Nobody when a job would need Claude and there is no key. */
function readers(): string[] {
  const model = /^MODEL\b.*?= '([^']+)'/m.exec(readFileSync(path.join(ROOT, 'tools', 'read_drawing.py'), 'utf8'))?.[1] ?? 'Claude';
  const others = Object.fromEntries((process.env.DRAWING_MODELS ?? '').split(',').filter((p) => p.includes('=')).map((p) => [p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1).trim()]));
  const jobs = ['sort', 'walls', 'furniture'];
  if (!process.env.ANTHROPIC_API_KEY && jobs.some((job) => !others[job])) return [];
  return [...new Set(jobs.map((job) => (others[job] ? `the model server at ${others[job].split('#')[0]}` : `Claude (${model}) at Anthropic`)))];
}

/** What a file is by how it starts, whatever its name says. */
function kindOf(bytes: Buffer): 'pdf' | 'dxf' | 'dwg' | null {
  const start = bytes.subarray(0, 4096).toString('latin1');
  if (start.startsWith('%PDF-')) return 'pdf';
  if (/^AC(10|1\.|2\.)/.test(start)) return 'dwg';
  return start.startsWith('AutoCAD Binary DXF') || /^(?:\xef\xbb\xbf)?\s*(?:999\r?\n.*\r?\n\s*)*0\s*\r?\n\s*SECTION\b/.test(start) ? 'dxf' : null;
}

export const GET = own(async (request: Request) => {
  const url = new URL(request.url);
  if (!url.search) return Response.json({ readers: readers() }, { headers: { 'Cache-Control': 'no-store' } });
  if (url.searchParams.has('kept')) return Response.json({ where: JOBS, days: keepDays(), drawings: kept() }, { headers: { 'Cache-Control': 'no-store' } });
  const id = url.searchParams.get('id') ?? '';
  if (!ID.test(id)) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
  const file = url.searchParams.get('file');
  if (file === 'read') {
    const first = [at(id, 'building-read.json'), at(id, 'building.json')].find((f) => existsSync(f));
    return first ? new Response(readFileSync(first), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : Response.json({ error: 'Nothing has been read yet.' }, { status: 404 });
  }
  if (file) {
    if (!/^(check|sheet)-\d{1,3}\.jpg$/.test(file) || !existsSync(at(id, file))) return new Response('Not found', { status: 404 });
    return new Response(readFileSync(at(id, file)), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } });
  }
  const s = statusOf(id);
  if (!s) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
  const out: Status & { building?: Building; issues?: string[] } = { ...s, id, name: nameOf(id) };
  const bf = at(id, 'building.json');
  if (s.done && !s.error && existsSync(bf)) {
    const b = JSON.parse(readFileSync(bf, 'utf8')) as Building;
    out.building = b;
    out.issues = problems(b);
  }
  return Response.json(out, { headers: { 'Cache-Control': 'no-store' } });
});

export const POST = own(async (request: Request) => {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const action = url.searchParams.get('action');

  if (id || action) {
    if (!id || !ID.test(id) || !statusOf(id)) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
    if (action === 'go') {
      const body = await request.json().catch(() => null) as { floors?: unknown } | null;
      const floors = Array.isArray(body?.floors) ? body.floors.filter((n): n is number => Number.isInteger(n) && n >= 0) : [];
      if (!floors.length) return Response.json({ error: 'Choose at least one floor.' }, { status: 400 });
      const s = statusOf(id)!;
      if (s.stage !== 'confirm' || s.done || existsSync(at(id, 'go.json'))) return Response.json({ error: 'This drawing is not waiting for a choice of floors.' }, { status: 409 });
      enqueue(id, !!s.lines, floors);
      return Response.json({ ok: true });
    }
    if (action === 'save') {
      if (!statusOf(id)?.done || !existsSync(at(id, 'building.json'))) return Response.json({ error: 'Not saved: this drawing has not been read yet.' }, { status: 409 });
      const text = await request.text();
      if (text.length > MAX_SAVE) return Response.json({ error: 'Not saved: that building is too large.' }, { status: 413 });
      let wrong: string[];
      try { wrong = problems(JSON.parse(text) as Building); } catch { wrong = ['It is not a building.']; }
      if (wrong.length) return Response.json({ error: `Not saved. ${wrong[0]}` }, { status: 400 });
      if (!existsSync(at(id, 'building-read.json'))) copyFileSync(at(id, 'building.json'), at(id, 'building-read.json'));
      writeFileSync(at(id, 'building.tmp'), text); // then swapped in whole, so a cut can never leave half a building
      renameSync(at(id, 'building.tmp'), at(id, 'building.json'));
      return Response.json({ ok: true });
    }
    if (action === 'again') {
      const s = statusOf(id)! as Status & { floors?: { state?: string }[] };
      if (!s.done || (!s.error && !s.floors?.some((f) => f.state === 'failed'))) return Response.json({ error: 'There is nothing left to read again here.' }, { status: 409 });
      again(id);
      return Response.json({ ok: true });
    }
    if (action === 'cancel') {
      await stop(id);
      return Response.json({ ok: true });
    }
    return Response.json({ error: 'Unknown action.' }, { status: 400 });
  }

  if (Number(request.headers.get('content-length')) > MAX_BYTES + 1e5) return Response.json({ error: 'That file is over 200 MB.' }, { status: 413 }); // before taking any of it in
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return Response.json({ error: 'Choose a drawing set, a PDF or a DXF.' }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: 'That file is over 200 MB.' }, { status: 413 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const kind = kindOf(bytes);
  if (kind === 'dwg') return Response.json({ error: 'That is a DWG, a closed format this app cannot open. Save it as a DXF and upload that: in AutoCAD, Save As and choose DXF, or type DXFOUT. Without AutoCAD, the free ODA File Converter does the same.' }, { status: 400 });
  if (!kind) return Response.json({ error: 'That is not a PDF or a DXF. Upload the drawing set as one of those.' }, { status: 400 });

  const newId = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const dir = at(newId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(at(newId, `input.${kind}`), bytes);
  writeFileSync(at(newId, 'name.txt'), file.name.slice(0, 200));
  enqueue(newId, form?.get('here') === '1');
  return Response.json({ id: newId });
});

export const DELETE = own(async (request: Request) => {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!ID.test(id) || !existsSync(at(id))) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
  try { await remove(id); } catch (e) { return Response.json({ error: `Not everything could be deleted: ${(e as Error).message}` }, { status: 500 }); }
  return Response.json({ ok: true });
});
