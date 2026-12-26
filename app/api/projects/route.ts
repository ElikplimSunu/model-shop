import { existsSync } from 'node:fs';
import { at, ID, keepDays } from '@/lib/drawings';
import { own } from '@/lib/guard';
import { note } from '@/lib/log';
import { idOf } from '@/lib/people';
import { atLeast, isRole, type Role } from '@/lib/roles';
import { may, move, projectOf, projects, rename, roleIn, setRole, versionsOf, versionText } from '@/lib/projects';

// The buildings on this computer, for app/projects: lib/projects.ts.
// GET                            { projects: [{ id, name, drawings }], days }
// GET  ?id=                      { versions } of one drawing's building, oldest first
// GET  ?id=&version=3            that version's building
// POST { project, name }         give a project another name
// POST { project, person, role }  give someone view, edit or admin in it, or with null take that away
// POST { drawing, project }      put a drawing in that project, or with null in one of its own
export const dynamic = 'force-dynamic';

const json = (what: object, status = 200) => Response.json(what, { status, headers: { 'Cache-Control': 'no-store' } });

export const GET = own(async (request: Request, me) => {
  const q = new URL(request.url).searchParams, id = q.get('id');
  if (id === null) return json({ projects: projects(me), days: keepDays() });
  if (!ID.test(id) || !existsSync(at(id)) || !may(me, id)) return json({ error: 'Unknown drawing.' }, 404);
  if (!q.has('version')) return json({ versions: versionsOf(id) });
  const n = Number(q.get('version')), text = Number.isInteger(n) && n > 0 ? versionText(id, n) : null;
  return text ? new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : json({ error: 'There is no such version.' }, 404);
});

export const POST = own(async (request: Request, me) => {
  const body = await request.json().catch(() => null) as { project?: unknown; name?: unknown; drawing?: unknown; person?: unknown; role?: unknown } | null, p = body?.project;
  const lacks = (need: Role) => json({ error: need === 'admin' ? 'Only an administrator of this project can do that.' : 'You may look at this project, but not change it.' }, 403);
  if (typeof body?.drawing === 'string') {
    const d = body.drawing;
    if (!ID.test(d) || !existsSync(at(d)) || !may(me, d)) return json({ error: 'Unknown drawing.' }, 404);
    if (!(p === null || (typeof p === 'string' && roleIn(me, p)))) return json({ error: 'Unknown project.' }, 404);
    if (!may(me, d, 'admin') || (p && !atLeast(roleIn(me, p), 'edit'))) return lacks('admin'); // another project's people will see it
    if (!move(d, p)) return json({ error: 'Unknown project.' }, 404);
    note(me, 'moved', { drawing: d, project: projectOf(d) });
    return json({ ok: true });
  }
  if (typeof p !== 'string' || !projects(me).some((x) => x.id === p)) return json({ error: 'Unknown project.' }, 404);
  if (body?.person !== undefined) {
    if (!atLeast(roleIn(me, p), 'admin')) return lacks('admin');
    const id = typeof body.person === 'string' ? idOf(body.person) : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(id) || id.length > 200) return json({ error: 'Give the person\'s email address.' }, 400);
    if (!(body.role === null || isRole(body.role))) return json({ error: 'A role is view, edit or admin.' }, 400);
    setRole(p, id, body.role);
    note(me, 'gave a role', { project: p, person: id, role: body.role ?? 'none' });
    return json({ ok: true });
  }
  if (!atLeast(roleIn(me, p), 'edit')) return lacks('edit');
  if (typeof body?.name !== 'string' || !body.name.trim()) return json({ error: 'A project needs a name.' }, 400);
  rename(p, body.name);
  note(me, 'renamed', { project: p });
  return json({ ok: true });
});
