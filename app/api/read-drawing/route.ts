import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { problems, type Building } from '@/lib/building';
import { again, asked, at, enqueue, ID, JOBS, keepDays, kept, lookAgain, nameOf, remove, statusOf, stop, type Status } from '@/lib/drawings';
import { own } from '@/lib/guard';
import { note } from '@/lib/log';
import { atLeast, type Role } from '@/lib/roles';
import { keepBuilding, may, projectOf, roleIn, setRole } from '@/lib/projects';
import { begin, begun, close, more } from '@/lib/spending';
import { MAX_BYTES, readers, take, TOO_BIG } from '@/lib/intake';

// Reads an uploaded drawing set into a building with tools/read_drawing.py (Claude API, or no AI at all). Drawings wait their turn: lib/drawings.ts.
// POST (form field "file")       start a reading, or put it in the queue; returns { id }. With field "here" = 1 no AI is used and nothing is sent anywhere;
//                                with "all" = 1 too, it reads every floor it is sure of without asking, which is free
// GET                            who does the AI reading: { readers: ["Claude (claude-opus-5-5) at Anthropic"] }; none when no AI is set up
// GET  ?kept=1                   the drawings on this computer, where they are, and how long they stay
// GET  ?id=                      its status (stage "queued" with its place, 1 being next), and the building when done
// GET  ?id=&file=check-3.jpg     a check picture, or sheet-3.jpg: the plan alone, for the page to draw on
// GET  ?id=&file=drawing         the drawing itself, as it was sent in; with &look=1 the browser shows it instead of saving it
// GET  ?id=&file=read            the building as it was first read, before any correction
// POST ?id=&action=save          body: the corrected building, kept beside what was read
// POST ?id=&action=go            body { floors: number[] }: read those floors, when it is its turn
// POST ?id=&action=pages        body { pages: number[] }: these pages hold a floor plan too, so sort the set again before any is chosen
// POST ?id=&action=cancel        stop it, or take it out of the queue
// POST ?id=&action=again         read what failed or was cancelled; what was read is kept, and nothing is paid for twice
// DELETE ?id=                    stop it, and delete the drawing with everything made from it
export const dynamic = 'force-dynamic';

const MAX_SAVE = 20 * 1024 * 1024;

export const GET = own(async (request: Request, me) => {
  const url = new URL(request.url);
  if (!url.search) return Response.json({ readers: readers() }, { headers: { 'Cache-Control': 'no-store' } });
  if (url.searchParams.has('kept')) return Response.json({ where: JOBS, days: keepDays(), drawings: kept().filter((d) => may(me, d.id)) }, { headers: { 'Cache-Control': 'no-store' } });
  const id = url.searchParams.get('id') ?? '';
  if (!ID.test(id) || !may(me, id)) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
  const file = url.searchParams.get('file');
  if (file === 'read') {
    const first = [at(id, 'building-read.json'), at(id, 'building.json')].find((f) => existsSync(f));
    return first ? new Response(readFileSync(first), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : Response.json({ error: 'Nothing has been read yet.' }, { status: 404 });
  }
  if (file === 'drawing') {
    const kind = (['pdf', 'dxf'] as const).find((k) => existsSync(at(id, `input.${k}`)));
    if (!kind) return new Response('Not found', { status: 404 });
    const look = kind === 'pdf' && url.searchParams.has('look'); // opened in the browser beside the list of its pages, not kept
    if (!look) note(me, 'downloaded', { drawing: id, project: projectOf(id), file: 'drawing' });
    return new Response(Readable.toWeb(createReadStream(at(id, `input.${kind}`))) as ReadableStream, { headers: {
      'Content-Type': kind === 'pdf' ? 'application/pdf' : 'application/dxf', 'Content-Disposition': `${look ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nameOf(id))}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  if (file) {
    if (!/^(check|sheet)-\d{1,3}\.jpg$/.test(file) || !existsSync(at(id, file))) return new Response('Not found', { status: 404 });
    return new Response(readFileSync(at(id, file)), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } });
  }
  const s = statusOf(id);
  if (!s) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
  const out: Status & { role: Role | null; building?: Building; issues?: string[] } = { ...s, id, name: nameOf(id), role: roleIn(me, projectOf(id)) };
  const bf = at(id, 'building.json');
  if (s.done && !s.error && existsSync(bf)) {
    const b = JSON.parse(readFileSync(bf, 'utf8')) as Building;
    out.building = b;
    out.issues = problems(b);
  }
  return Response.json(out, { headers: { 'Cache-Control': 'no-store' } });
});

export const POST = own(async (request: Request, me) => {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const action = url.searchParams.get('action');

  if (id || action) {
    if (!id || !ID.test(id) || !statusOf(id) || !may(me, id)) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
    if (!may(me, id, 'edit')) return Response.json({ error: 'You may look at this project, but not change it.' }, { status: 403 });
    if (action === 'go') {
      const body = await request.json().catch(() => null) as { floors?: unknown } | null;
      const floors = Array.isArray(body?.floors) ? body.floors.filter((n): n is number => Number.isInteger(n) && n >= 0) : [];
      if (!floors.length) return Response.json({ error: 'Choose at least one floor.' }, { status: 400 });
      const s = statusOf(id)!;
      if (s.stage !== 'confirm' || s.done || existsSync(at(id, 'go.json'))) return Response.json({ error: 'This drawing is not waiting for a choice of floors.' }, { status: 409 });
      const wrong = more(me, id, new Set(floors).size);
      if (wrong) return Response.json({ error: wrong }, { status: 402 });
      enqueue(id, !!s.lines, floors);
      return Response.json({ ok: true });
    }
    if (action === 'pages') {
      const body = await request.json().catch(() => null) as { pages?: unknown } | null, s = statusOf(id)! as Status & { pages?: { page: number }[] };
      const pages = Array.isArray(body?.pages) ? body.pages.filter((n): n is number => s.pages?.some((p) => p.page === n) ?? false) : [];
      if (!pages.length) return Response.json({ error: 'Choose at least one page of this drawing.' }, { status: 400 });
      if ((s.stage !== 'confirm' && !(s.done && s.error)) || existsSync(at(id, 'building.json')) || existsSync(at(id, 'go.json'))) return Response.json({ error: 'The floors of this drawing are chosen already.' }, { status: 409 });
      const wrong = more(me, id, null);
      if (wrong) return Response.json({ error: wrong }, { status: 402 });
      lookAgain(id, [...new Set([...asked(id), ...pages])].sort((a, b) => a - b));
      return Response.json({ ok: true });
    }
    if (action === 'save') {
      if (!statusOf(id)?.done || !existsSync(at(id, 'building.json'))) return Response.json({ error: 'Not saved: this drawing has not been read yet.' }, { status: 409 });
      const text = await request.text();
      if (text.length > MAX_SAVE) return Response.json({ error: 'Not saved: that building is too large.' }, { status: 413 });
      const done = keepBuilding(id, text, me);
      if (done && 'wrong' in done) return Response.json({ error: `Not saved. ${done.wrong}` }, { status: 400 });
      if (done) note(me, done.accepted ? 'accepted' : 'changed', { drawing: id, project: projectOf(id), version: done.version });
      return Response.json({ ok: true });
    }
    if (action === 'again') {
      const s = statusOf(id)! as Status & { floors?: { state?: string }[] };
      if (!s.done || (!s.error && !s.floors?.some((f) => f.state === 'failed'))) return Response.json({ error: 'There is nothing left to read again here.' }, { status: 409 });
      const left = s.floors?.filter((f) => f.state !== 'done' && f.state !== 'skipped').length, wrong = more(me, id, left || null);
      if (wrong) return Response.json({ error: wrong }, { status: 402 });
      again(id);
      note(me, 'read', { drawing: id, project: projectOf(id) });
      return Response.json({ ok: true });
    }
    if (action === 'cancel') {
      close(id);
      await stop(id);
      return Response.json({ ok: true });
    }
    return Response.json({ error: 'Unknown action.' }, { status: 400 });
  }

  if (!atLeast(me.role, 'edit')) return Response.json({ error: 'Your role here does not allow sending in drawings.' }, { status: 403 });
  if (Number(request.headers.get('content-length')) > MAX_BYTES + 1e5) return Response.json({ error: TOO_BIG }, { status: 413 }); // before taking any of it in
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return Response.json({ error: 'Choose a drawing set, a PDF or a DXF.' }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: TOO_BIG }, { status: 413 });
  const here = form?.get('here') === '1', by = here ? undefined : begin(me);
  if (by && 'error' in by) return Response.json({ error: by.error }, { status: 402 });
  const got = take(Buffer.from(await file.arrayBuffer()), file.name, here, by, form?.get('all') === '1');
  if ('id' in got && by) begun(by, got.id);
  if ('id' in got && !me.local) setRole(got.id, me.id, 'admin'); // who sends a drawing in says who else sees it
  if ('id' in got) note(me, 'sent in', { drawing: got.id, project: got.id });
  return 'error' in got ? Response.json({ error: got.error }, { status: got.status }) : Response.json(got);
});

export const DELETE = own(async (request: Request, me) => {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!ID.test(id) || !existsSync(at(id)) || !may(me, id)) return Response.json({ error: 'Unknown reading.' }, { status: 404 });
  if (!may(me, id, 'admin')) return Response.json({ error: 'Only an administrator of this project can delete its drawings.' }, { status: 403 });
  const project = projectOf(id);
  close(id);
  try { await remove(id); } catch (e) { return Response.json({ error: `Not everything could be deleted: ${(e as Error).message}` }, { status: 500 }); }
  note(me, 'deleted', { drawing: id, project });
  return Response.json({ ok: true });
});
