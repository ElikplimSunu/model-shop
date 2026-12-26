// Every /api route goes through this. The app has no sign-in: it trusts whoever sits at this computer. But a web page open in
// the same browser can send requests to 127.0.0.1 too, and could spend the keys or, by pointing its own name at 127.0.0.1, read the drawings.
import type { Who } from './log.ts';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const nameOf = (host: string) => host.replace(/:\d+$/, '').toLowerCase();
/** Other names this app may be reached by, for example behind a sign-in proxy: MODEL_SHOP_HOSTS="models.example.com,…". */
const also = () => (process.env.MODEL_SHOP_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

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

/** Whoever sits at this computer. */
export const HERE: Who = { id: 'this computer', name: 'This computer' };

/** A route that only this app's own pages, and this computer's own programs, can call. It is told who asks. */
export const own = <R extends Request>(route: (request: R, me: Who) => Promise<Response>) => async (request: R): Promise<Response> => {
  const why = refusal(request);
  if (!why) return route(request, HERE);
  const objects = new URL(request.url).pathname.startsWith('/api/generate-'); // the Objects routes give an error a code
  return Response.json({ success: false, error: objects ? { code: 'REFUSED', message: why } : why }, { status: 403 });
};
