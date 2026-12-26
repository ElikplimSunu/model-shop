import { existsSync } from 'node:fs';
import { at, ID, keepDays } from '@/lib/drawings';
import { own } from '@/lib/guard';
import { note } from '@/lib/log';
import { move, projectOf, projects, rename, versionsOf, versionText } from '@/lib/projects';

// The buildings on this computer, for app/projects: lib/projects.ts.
// GET                            { projects: [{ id, name, drawings }], days }
// GET  ?id=                      { versions } of one drawing's building, oldest first
// GET  ?id=&version=3            that version's building
// POST { project, name }         give a project another name
// POST { drawing, project }      put a drawing in that project, or with null in one of its own
export const dynamic = 'force-dynamic';

const json = (what: object, status = 200) => Response.json(what, { status, headers: { 'Cache-Control': 'no-store' } });

export const GET = own(async (request: Request) => {
  const q = new URL(request.url).searchParams, id = q.get('id');
  if (id === null) return json({ projects: projects(), days: keepDays() });
  if (!ID.test(id) || !existsSync(at(id))) return json({ error: 'Unknown drawing.' }, 404);
  if (!q.has('version')) return json({ versions: versionsOf(id) });
  const n = Number(q.get('version')), text = Number.isInteger(n) && n > 0 ? versionText(id, n) : null;
  return text ? new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : json({ error: 'There is no such version.' }, 404);
});

export const POST = own(async (request: Request, me) => {
  const body = await request.json().catch(() => null) as { project?: unknown; name?: unknown; drawing?: unknown } | null, p = body?.project;
  if (typeof body?.drawing === 'string') {
    if (!ID.test(body.drawing) || !existsSync(at(body.drawing))) return json({ error: 'Unknown drawing.' }, 404);
    if (!(p === null || typeof p === 'string') || !move(body.drawing, p)) return json({ error: 'Unknown project.' }, 404);
    note(me, 'moved', { drawing: body.drawing, project: projectOf(body.drawing) });
    return json({ ok: true });
  }
  if (typeof p !== 'string' || !projects().some((x) => x.id === p)) return json({ error: 'Unknown project.' }, 404);
  if (typeof body?.name !== 'string' || !body.name.trim()) return json({ error: 'A project needs a name.' }, 400);
  rename(p, body.name);
  note(me, 'renamed', { project: p });
  return json({ ok: true });
});
