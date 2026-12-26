import { own, refusal } from '@/lib/guard';
import { note } from '@/lib/log';
import { cookieOf, enter, everyone, idOf, leave, meOf, removePerson, setCookie, setLimit, setPerson, setUp, signIn } from '@/lib/people';
import { atLeast, isRole } from '@/lib/roles';
import { dropPerson } from '@/lib/projects';
import { leftOf, spentBy } from '@/lib/spending';
import { begin, fromOidc, fromSaml, inside, samlMetadata, type Vouched } from '@/lib/sign-in';

// Signing in through the organization's own accounts: lib/sign-in.ts, and what people may do: lib/people.ts.
// GET  /api/auth                        { signIn, ways, me }: whether people sign in here, how, and who is asking
// GET  /api/auth/start?with=oidc&next=  off to the identity provider, or with=saml
// GET  /api/auth/callback               back from OpenID Connect
// POST /api/auth/saml                   back from SAML; GET /api/auth/metadata is what its administrator needs of this app
// POST /api/auth/out                    sign out here
// GET  /api/auth/people                 for administrators: everyone; POST { person, role } gives a role, with role "removed" takes them out;
//                                       POST { person, dollars } sets the most they may spend in 30 days, null for no limit
export const dynamic = 'force-dynamic';

const json = (what: object, status = 200, headers = {}) => Response.json(what, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const pathOf = (request: Request) => new URL(request.url).pathname.replace(/\/$/, '').split('/').slice(3).join('/');
const GOING = 'model-shop-sign-in'; // the cookie that says which browser began a sign-in
/** These answers come by way of another site, so a page of its own says what went wrong. */
const back = (to: string, cookies: string[] = []) => { const h = new Headers({ Location: `${setUp().url}${to}`, 'Cache-Control': 'no-store' }); for (const c of cookies) h.append('Set-Cookie', c); return new Response(null, { status: 303, headers: h }); };
const failed = (why: string) => back(`/buildings?refused=${encodeURIComponent(why.slice(0, 300))}`, [setCookie(GOING, '', 0)]);

function arrive(v: Vouched & { next: string }) {
  const r = enter(v.email, v.name, v.sub);
  if ('wrong' in r) return failed(r.wrong);
  note(r.me, 'signed in');
  return back(v.next, [r.cookie, setCookie(GOING, '', 0)]);
}
const plain = (e: unknown) => { console.error('A sign-in failed:', e); const m = (e as Error).message; return /^(This sign-in|Your organization|The answer from)/.test(m) ? m : 'Your organization\'s answer could not be confirmed. Try again, and if it keeps failing, show an administrator the app\'s own log.'; };

const inHouse = own(async (request: Request, me) => {
  const path = pathOf(request), get = request.method === 'GET';
  if (path === 'people') {
    if (!atLeast(me.role, 'admin')) return json({ error: 'Only an administrator can do that.' }, 403);
    const all = () => json({ people: everyone().map((p) => ({ ...p, spent: +spentBy(p.id).toFixed(2) })) });
    if (get) return all();
    const d = await request.json().catch(() => null) as { person?: unknown; role?: unknown; dollars?: unknown } | null, id = typeof d?.person === 'string' ? idOf(d.person) : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(id) || id.length > 200) return json({ error: 'Give the person\'s email address.' }, 400);
    if (d!.dollars !== undefined) {
      const dollars = d!.dollars as number | null;
      if (dollars !== null && !(typeof dollars === 'number' && dollars >= 0 && dollars <= 100_000)) return json({ error: 'A limit is a number of dollars from 0 to 100,000, or nothing for no limit.' }, 400);
      if (!everyone().some((p) => p.id === id)) return json({ error: 'Give that person a role first.' }, 404);
      setLimit(id, dollars);
      note(me, 'set a limit', { person: id, dollars });
      return all();
    }
    if (!(isRole(d!.role) || d!.role === 'none' || d!.role === 'removed')) return json({ error: 'A role is none, view, edit or admin.' }, 400);
    if (everyone().find((p) => p.id === id)?.fixed) return json({ error: 'That person is an administrator by the app\'s own settings (MODEL_SHOP_ADMINS).' }, 409);
    if (d!.role === 'removed') { removePerson(id); dropPerson(id); } else setPerson(id, d!.role);
    note(me, 'gave a role', { person: id, role: String(d!.role) });
    return all();
  }
  return json({ error: 'There is nothing at this address.' }, 404);
}, 'admin');

/** What someone may ask before they have signed in, from this site's own pages. */
const open = async (request: Request) => {
  const why = refusal(request), path = pathOf(request), q = new URL(request.url).searchParams, s = setUp(), get = request.method === 'GET';
  if (why) return json({ error: why }, 403);
  if (path === '' && get) { const me = meOf(request); return json({ signIn: signIn(), ways: s.ways, me, ...(me && !me.local && leftOf(me.id) !== null && { left: leftOf(me.id) }), ...(s.wrong && { wrong: `Sign-in is not set up fully: ${s.wrong}.` }) }); }
  if (path === 'out' && !get) { const me = meOf(request); if (me && !me.local) note(me, 'signed out'); return json({ ok: true }, 200, signIn() ? { 'Set-Cookie': leave(request) } : {}); }
  if (s.wrong || !s.ways.length) return json({ error: s.wrong ? `Sign-in is not set up fully: ${s.wrong}.` : 'Nobody has to sign in here.' }, s.wrong ? 503 : 404);
  if (path === 'start' && get) {
    const way = q.get('with') === 'saml' ? 'saml' : 'oidc';
    if (!s.ways.includes(way)) return json({ error: 'That way to sign in is not set up here.' }, 404);
    try { const { to, state } = await begin(way, inside(q.get('next'))); return new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store', 'Set-Cookie': setCookie(GOING, state, 600, way === 'saml') } }); }
    catch (e) { console.error('A sign-in could not begin:', e); return failed('Your organization\'s sign-in page could not be reached.'); }
  }
  if (path === 'metadata' && get && s.ways.includes('saml')) return new Response(samlMetadata(), { headers: { 'Content-Type': 'application/samlmetadata+xml' } });
  return json({ error: 'There is nothing at this address.' }, 404);
};

/** The way back from the identity provider: another site sends the browser here, so only the host is checked, then the answer itself. */
const outside = async (request: Request) => {
  const s = setUp(), way = request.method === 'GET' ? 'oidc' : 'saml', bare = new Request(request.url, { headers: { host: request.headers.get('host') ?? new URL(request.url).host } });
  if (refusal(bare)) return json({ error: refusal(bare) }, 403);
  if (s.wrong || !s.ways.includes(way)) return json({ error: 'That way to sign in is not set up here.' }, 404);
  try {
    if (way === 'oidc') return arrive(await fromOidc(new URL(request.url), cookieOf(request, GOING)));
    const body = await request.text();
    return body.length > 1e6 ? failed('That answer is too long.') : arrive(await fromSaml(new URLSearchParams(body), cookieOf(request, GOING)));
  } catch (e) { return failed(plain(e)); }
};

const route = (request: Request) => {
  const path = pathOf(request), m = request.method;
  if ((path === 'callback' && m === 'GET') || (path === 'saml' && m === 'POST')) return outside(request);
  return ['', 'out', 'start', 'metadata'].includes(path) ? open(request) : inHouse(request);
};
export { route as GET, route as POST };
