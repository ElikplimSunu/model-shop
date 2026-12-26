// Every /api route goes through this. Unless sign-in is set up (lib/people.ts) the app trusts whoever sits at this computer. But a web page
// open in the same browser can send requests to 127.0.0.1 too, and could spend the keys or, by pointing its own name at 127.0.0.1, read the drawings.
import { HERE, meOf, setUp, type Me } from './people.ts';
import { atLeast, type Role } from './roles.ts';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const nameOf = (host: string) => host.replace(/:\d+$/, '').toLowerCase();
/** Other names this app may be reached by, for example behind a sign-in proxy: MODEL_SHOP_HOSTS="models.example.com,…". */
const also = () => [...(process.env.MODEL_SHOP_HOSTS ?? '').split(','), setUp().url.replace(/^https?:\/\//, '').replace(/[:/].*$/, '')].map((h) => h.trim().toLowerCase()).filter(Boolean);

/** Why a request is refused, or null. A script on this computer sends no Origin and is let in. */
export function refusal(request: Request): string | null {
  const host = request.headers.get('host') ?? new URL(request.url).host, name = nameOf(host), origin = request.headers.get('origin');
  if (!LOCAL.test(name) && !also().includes(name)) return `This app does not answer to the name ${name.slice(0, 80)}. If it should, add it to MODEL_SHOP_HOSTS.`;
  if (origin !== null) {
    let from = '';
    try { from = new URL(origin).host; } catch { /* "null": a page with no address of its own */ }
    if (from.toLowerCase() !== host.toLowerCase()) return 'Another web page sent this request, so it was refused.';
  }
  const site = request.headers.get('sec-fetch-site'); // sent by every current browser, also for pictures and links, which carry no Origin
  return site && site !== 'same-origin' && site !== 'none' ? 'Another web page sent this request, so it was refused.' : null;
}

/**
 * A route that only this app's own pages, and this computer's own programs, can call. It is told who asks.
 * Where people sign in, it is refused without a session, and to anyone whose role here is less than `need`. What someone may do
 * in one project is for the route itself to ask (lib/projects.ts). `key` is for the routes that take an access key in place of a session.
 */
export const own = <R extends Request>(route: (request: R, me: Me) => Promise<Response>, need: Role | 'key' = 'view') => async (request: R): Promise<Response> => {
  const why = refusal(request), me = why ? null : need === 'key' ? HERE : meOf(request);
  if (!why && me && (need === 'key' || atLeast(me.role, need))) return route(request, me);
  const wrong = why || need === 'key' ? null : setUp().wrong;
  const [status, message] = why ? [403, why] : wrong ? [503, `Sign-in is not set up fully: ${wrong}.`] : !me ? [401, 'You are signed out. Sign in again, in another tab if you have work open here, and try once more.'] : [403, me.role === 'none' ? 'You are signed in, but nobody has given you a role here yet.' : 'Your role here does not allow that.'];
  const objects = new URL(request.url).pathname.startsWith('/api/generate-'); // the Objects routes give an error a code
  return Response.json({ success: false, error: objects ? { code: 'REFUSED', message } : message }, { status, headers: { 'Cache-Control': 'no-store' } });
};
