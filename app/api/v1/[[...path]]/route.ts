import * as api from '@/lib/api';
import { own } from '@/lib/guard';
import { MAX_BYTES, TOO_BIG } from '@/lib/intake';
import { keyOf, tooFast, type Key } from '@/lib/keys';
import { answer, MOST_BODY } from '@/lib/mcp';

// The app for other programs, with an access key (tools/keys.mjs). docs/API.md and public/openapi.json describe it.
// GET    /api/v1/drawings                 those sent with this key, and what it has left
// POST   /api/v1/drawings                 form field "file"; "ai" = the most dollars a model may be paid, none when left out
// GET    /api/v1/drawings/{id}            how far it is
// POST   /api/v1/drawings/{id}/read       {"floors": [0, 2]}, or nothing for all
// GET    /api/v1/drawings/{id}/building   …/doubts   …/ifc?without=furniture,site&schema=IFC4
// DELETE /api/v1/drawings/{id}
// POST   /api/v1/mcp                      the same for agents (lib/mcp.ts)
export const dynamic = 'force-dynamic';

const json = (body: object, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const WAYS: Record<string, string> = { drawings: 'GET, POST', drawing: 'GET, DELETE', read: 'POST', building: 'GET', doubts: 'GET', ifc: 'GET', mcp: 'POST' };

async function reply(request: Request, key: Key): Promise<Response> {
  const url = new URL(request.url), [first, id, what, ...more] = url.pathname.split('/').filter(Boolean).slice(2);
  const place = more.length ? '' : first === 'mcp' && !id ? 'mcp' : first !== 'drawings' ? '' : !id ? 'drawings' : what ?? 'drawing';
  if (!Object.hasOwn(WAYS, place) || (what && ['drawings', 'drawing', 'mcp'].includes(what))) return json({ error: 'There is nothing at this address. docs/API.md lists what there is.' }, 404);
  if (!WAYS[place].split(', ').includes(request.method)) return json({ error: `This address takes ${WAYS[place].replace(', ', ' and ')}.` }, 405, { Allow: WAYS[place] });
  const long = Number(request.headers.get('content-length')); // before taking any of it in
  if (long > (place === 'drawings' ? MAX_BYTES + 1e5 : place === 'mcp' ? MOST_BODY : 1e5)) return json({ error: place === 'drawings' ? TOO_BIG : 'That is too much for this address.' }, 413);

  switch (place) {
    case 'mcp': return answer(key, request);
    case 'drawings': {
      if (request.method === 'GET') return json(api.list(key));
      const form = await request.formData().catch(() => null), file = form?.get('file'), ai = form?.get('ai');
      if (!(file instanceof File)) return json({ error: 'Send the drawing set, a PDF or a DXF, as the form field "file".' }, 400);
      return json(api.send(key, Buffer.from(await file.arrayBuffer()), file.name, ai ? Number(ai) : 0), 201);
    }
    case 'drawing': return json(request.method === 'GET' ? api.progress(key, id) : await api.drop(key, id));
    case 'read': {
      const text = await request.text();
      let body: { floors?: unknown } | null = {};
      try { if (text) body = JSON.parse(text); } catch { body = null; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Send {"floors": [0, 1]}, or nothing for all floors.' }, 400);
      return json(api.read(key, id, body.floors), 202);
    }
    case 'building': return json(api.building(key, id));
    case 'doubts': return json(api.doubts(key, id));
    default: {
      const f = await api.ifc(key, id, (url.searchParams.get('without') ?? '').split(',').filter(Boolean), url.searchParams.get('schema') || undefined);
      return new Response(f.text, { headers: { 'Content-Type': 'application/x-step', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'no-store' } });
    }
  }
}

const route = own(async (request: Request) => {
  const key = keyOf(request);
  if (!key) return json({ error: 'Send an access key: Authorization: Bearer ms_… Whoever runs this app makes one with node tools/keys.mjs add "name".' }, 401, { 'WWW-Authenticate': 'Bearer' });
  const wait = tooFast(key);
  if (wait) return json({ error: `This key may make ${key.requests} requests a minute. Wait ${wait} seconds.` }, 429, { 'Retry-After': String(wait) });
  try { return await reply(request, key); } catch (e) {
    if (e instanceof api.No) return json({ error: e.message }, e.status);
    throw e;
  }
}, 'key');
export { route as GET, route as POST, route as DELETE, route as PUT, route as PATCH };
