// The API of lib/api.ts for agents, over the Model Context Protocol's Streamable HTTP: one POST, one answer, nothing remembered in between.
// It speaks the 2026-07-28 version, and the older ones that begin with a handshake (2025-11-25 and before).
import pkg from '../package.json';
import * as api from './api';
import { KINDS } from './ifc';
import type { Key } from './keys';

const NOW = '2026-07-28', BEFORE = ['2025-11-25', '2025-06-18', '2025-03-26'], ALL = [NOW, ...BEFORE];
const META = 'io.modelcontextprotocol/';
const MOST_FILE = 20 * 1024 * 1024;
export const MOST_BODY = 28 * 1024 * 1024; // a file of 20 MB in base64

type Args = Record<string, unknown>;
type Tool = { name: string; title: string; description: string; inputSchema: object; annotations: object; run: (key: Key, a: Args) => unknown };
const id = { type: 'string', description: "The drawing's id, from send_drawing or list_drawings" };
const shape = (properties: Record<string, object>, required: string[] = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const reads = { readOnlyHint: true, openWorldHint: false }, text = (v: unknown) => (typeof v === 'string' ? v : '');

const TOOLS: Tool[] = [
  { name: 'send_drawing', title: 'Send a drawing',
    description: 'Send an architectural drawing set (a CAD PDF or a DXF, up to 20 MB) to be read into a building. Its floors are found first; then call read_floors. The drawing is kept until delete_drawing. A larger file, up to 200 MB, or one on disk goes by HTTP: POST it as the form field "file" to /api/v1/drawings on this server with the same key, then use its id here.',
    inputSchema: shape({ name: { type: 'string', description: 'The file name' }, content_base64: { type: 'string', description: 'The file, in base64' }, ai: { type: 'number', minimum: 0, description: 'The most, in dollars, that an AI model may be paid to read it. The pictures of its pages then go to that model. Leave it out to read the drawing on this server alone, free, without furniture.' } }, ['name', 'content_base64']),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    run: (key, a) => {
      const bytes = Buffer.from(text(a.content_base64), 'base64');
      if (bytes.length > MOST_FILE) throw new api.No(413, 'That file is over 20 MB. Send it by HTTP: see the description of this tool.');
      if (a.ai !== undefined && typeof a.ai !== 'number') throw new api.No(400, 'ai is a number of dollars.');
      return api.send(key, bytes, text(a.name), a.ai as number | undefined);
    } },
  { name: 'drawing_progress', title: 'Progress of a drawing',
    description: 'How far a drawing is: waiting, reading, choose_floors (call read_floors next), read, or failed. A reading takes from seconds to some minutes, so ask every few seconds.',
    inputSchema: shape({ id }), annotations: reads, run: (key, a) => api.progress(key, text(a.id)) },
  { name: 'read_floors', title: 'Read floors',
    description: 'Read the floors of a drawing that is at choose_floors, all of them or those numbered. On a drawing that failed, it reads again what is missing. With AI this spends money: cost_to_read_all_usd in its progress says about how much.',
    inputSchema: shape({ id, floors: { type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 1, description: 'Floor numbers from its progress. Leave out for all.' } }, ['id']),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, run: (key, a) => api.read(key, text(a.id), a.floors) },
  { name: 'get_building', title: 'The building',
    description: 'The building read from a drawing, as numbers in metres: levels with their outline, walls, doors, windows, rooms and furniture. Look at get_doubts too before relying on it.',
    inputSchema: shape({ id }), annotations: reads, run: (key, a) => api.building(key, text(a.id)) },
  { name: 'get_doubts', title: 'What to check',
    description: 'Everything in a reading that a person should check against the drawing: pages left out, floors with a doubt, single walls, doors and windows with where they are and why, and rooms.',
    inputSchema: shape({ id }), annotations: reads, run: (key, a) => api.doubts(key, text(a.id)) },
  { name: 'get_ifc', title: 'The .ifc file',
    description: 'The building as an .ifc file, as text: IFC2X3 for Revit, or with schema IFC4 the Reference View for viewers and checking programs. It is long: to save it to disk instead, GET /api/v1/drawings/{id}/ifc on this server with the same key.',
    inputSchema: shape({ id, schema: { type: 'string', enum: Object.keys(KINDS), description: 'IFC2X3 if left out.' } }, ['id']), annotations: reads,
    run: async (key, a) => { const f = await api.ifc(key, text(a.id), [], text(a.schema) || undefined); return { content: [{ type: 'resource', resource: { uri: `model-shop://drawings/${text(a.id)}/${f.name}`, mimeType: 'application/x-step', text: f.text } }] }; } },
  { name: 'list_drawings', title: 'Drawings sent', description: 'The drawings sent with this key that are still kept, newest first, and what the key has left today.', inputSchema: shape({}), annotations: reads, run: (key) => api.list(key) },
  { name: 'delete_drawing', title: 'Delete a drawing', description: 'Delete a drawing with everything made from it, for good. It stops a reading that is under way.', inputSchema: shape({ id }), annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }, run: (key, a) => api.drop(key, text(a.id)) },
];

const ABOUT = 'Reads architectural drawings into measured buildings. Send a drawing, wait until its progress says choose_floors, read the floors, wait until it says read, then get the building, its .ifc file and the list of what to check.';
const decode = (v: string | null) => { const m = /^=\?base64\?(.*)\?=$/.exec(v ?? ''); return m ? Buffer.from(m[1], 'base64').toString('utf8') : v; };

type Message = { jsonrpc?: string; id?: string | number; method?: string; params?: { name?: string; arguments?: Args; protocolVersion?: string; _meta?: Record<string, unknown> } };

export async function answer(key: Key, request: Request): Promise<Response> {
  let m: Message;
  try { m = JSON.parse(await request.text()); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON.' } }, { status: 400 }); }
  const no = (code: number, message: string, status = 400, data?: object) => Response.json({ jsonrpc: '2.0', id: m?.id ?? null, error: { code, message, ...(data && { data }) } }, { status });
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return no(-32600, 'Send one JSON-RPC 2.0 request at a time.');
  if (m.id === undefined) return new Response(null, { status: 202 }); // a notice, such as notifications/initialized: nothing here waits for one

  const p = m.params ?? {}, said = p._meta?.[`${META}protocolVersion`], header = request.headers.get('mcp-protocol-version');
  const version = said ?? header ?? BEFORE.at(-1)!; // the oldest clients name none
  if (m.method !== 'initialize' && !ALL.includes(version as string)) return no(-32022, 'Unsupported protocol version', 400, { supported: ALL, requested: version });
  const modern = m.method !== 'initialize' && version === NOW;
  if (modern) {
    if (header !== said) return no(-32020, 'Header mismatch: MCP-Protocol-Version and the protocolVersion in _meta must both be there and be the same.');
    if (request.headers.get('mcp-method') !== m.method) return no(-32020, 'Header mismatch: Mcp-Method must name the method in the body.');
    if (m.method === 'tools/call' && decode(request.headers.get('mcp-name')) !== p.name) return no(-32020, 'Header mismatch: Mcp-Name must name the tool in the body.');
    if (typeof p._meta?.[`${META}clientCapabilities`] !== 'object') return no(-32602, `_meta must have ${META}clientCapabilities.`);
  }
  const me = { name: 'model-shop', title: 'Model Shop', version: pkg.version };
  const yes = (result: object, cached = false) => Response.json({ jsonrpc: '2.0', id: m.id, result: { ...(modern && { resultType: 'complete', _meta: { [`${META}serverInfo`]: me }, ...(cached && { ttlMs: 3_600_000, cacheScope: 'private' }) }), ...result } }, { headers: { 'Cache-Control': 'no-store' } });

  if (m.method === 'server/discover' && modern) return yes({ supportedVersions: ALL, capabilities: { tools: {} }, instructions: ABOUT }, true);
  if (m.method === 'initialize') return yes({ protocolVersion: BEFORE.includes(p.protocolVersion ?? '') ? p.protocolVersion : BEFORE[0], capabilities: { tools: {} }, serverInfo: me, instructions: ABOUT });
  if (m.method === 'ping' && !modern) return yes({});
  if (m.method === 'tools/list') return yes({ tools: TOOLS.map(({ run: _, ...tool }) => tool) }, true); // eslint-disable-line @typescript-eslint/no-unused-vars -- a function is not sent
  if (m.method !== 'tools/call') return no(-32601, `There is no method ${m.method.slice(0, 80)}.`, modern ? 404 : 200);

  const tool = TOOLS.find((t) => t.name === p.name);
  if (!tool) return no(-32602, `Unknown tool: ${String(p.name).slice(0, 80)}`, modern ? 400 : 200);
  try {
    const got = await tool.run(key, p.arguments ?? {}) as object;
    return yes('content' in got ? { ...got, isError: false } : { content: [{ type: 'text', text: JSON.stringify(got) }], structuredContent: got, isError: false });
  } catch (e) {
    if (!(e instanceof api.No)) throw e;
    return yes({ content: [{ type: 'text', text: e.message }], isError: true });
  }
}
