// Who may do what, once people sign in through their organization's own accounts (OpenID Connect or SAML, app/api/auth).
// Without sign-in set up, whoever sits at this computer may do everything, and the app listens to this computer alone.
// With it, nobody is let in by signing in alone: an administrator gives each person a role here, and a role in each project.
//   here:       none, view (what they are given), edit (may also send in drawings and use the GPU and the AI), admin (everything)
//   a project:  view, edit, admin (may also delete its drawings and say who else is in it)
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { at, JOBS } from './drawings.ts';
import type { Who } from './log.ts';
import type { Role } from './roles.ts';

export type Me = Who & { role: Role | 'none'; local?: true };
export type Person = { name: string; role: Role | 'none'; sub?: string; seen?: number; dollars?: number }; // dollars: the most they may spend in 30 days, lib/spending.ts
type Session = { who: string; until: number };


/** Whoever sits at this computer. */
export const HERE: Me = { id: 'this computer', name: 'This computer', role: 'admin', local: true };

const env = (name: string) => process.env[name]?.trim() || '';
/** How people sign in here: nothing set, everything set, or what is still missing, in which case nobody gets in at all. */
export function setUp(): { ways: ('oidc' | 'saml')[]; url: string; wrong: string | null } {
  const oidc = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'], saml = ['SAML_ENTRY_POINT', 'SAML_CERT'], some = (all: string[]) => all.some(env);
  const ways = [...(some(oidc) ? ['oidc' as const] : []), ...(some(saml) ? ['saml' as const] : [])], url = env('MODEL_SHOP_URL').replace(/\/+$/, '');
  if (!ways.length && !env('MODEL_SHOP_ADMINS')) return { ways, url, wrong: null };
  const missing = [...(some(oidc) ? oidc : []), ...(some(saml) ? saml : []), 'MODEL_SHOP_URL', 'MODEL_SHOP_ADMINS'].filter((n) => !env(n));
  let wrong = !ways.length ? 'neither OIDC_ISSUER nor SAML_ENTRY_POINT is set' : missing.length ? `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set` : null;
  try { const u = new URL(url); if (!wrong && u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) wrong = 'MODEL_SHOP_URL must start with https, or anyone on the way could take a session'; } catch { wrong ??= 'MODEL_SHOP_URL is not an address'; }
  return { ways, url, wrong };
}
/** Whether people sign in, rather than being whoever is at this computer. */
export const signIn = () => { const s = setUp(); return s.ways.length > 0 || !!s.wrong; };

const read = <T,>(file: string, or: T): T => { try { return JSON.parse(readFileSync(at(file), 'utf8')) as T; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return or; throw e; } }; // a damaged file lets nobody in, rather than everybody
const keep = (file: string, what: object) => { mkdirSync(JOBS, { recursive: true }); writeFileSync(at(`${file}.new`), JSON.stringify(what, null, 1), { mode: 0o600 }); renameSync(at(`${file}.new`), at(file)); };

export const idOf = (email: string) => email.trim().toLowerCase();
const admins = () => env('MODEL_SHOP_ADMINS').split(',').map(idOf).filter(Boolean);
export const people = () => read<Record<string, Person>>('people.json', {});
const withRole = (id: string, p: Person | undefined): Me => ({ id, name: p?.name || id, role: admins().includes(id) ? 'admin' : p?.role ?? 'none' });
/** Everyone who has signed in or been given a role, for administrators. */
export const everyone = () => Object.entries(people()).map(([id, p]) => ({ ...withRole(id, p), seen: p.seen, dollars: p.dollars ?? null, fixed: admins().includes(id) })).sort((a, b) => a.name.localeCompare(b.name));

/** Give someone a role here, also before they first sign in. Those named in MODEL_SHOP_ADMINS stay administrators. */
export function setPerson(id: string, role: Role | 'none') {
  const all = people();
  keep('people.json', { ...all, [id]: { ...(all[id] ?? { name: id }), role } });
}

/** The most someone may spend in 30 days, or null for no limit. */
export function setLimit(id: string, dollars: number | null) {
  const { [id]: p, ...rest } = people();
  if (p) keep('people.json', { ...rest, [id]: { ...p, dollars: dollars ?? undefined } });
}

const HOURS = 12, print = (token: string) => createHash('sha256').update(token).digest('hex');
const sessions = () => Object.fromEntries(Object.entries(read<Record<string, Session>>('sessions.json', {})).filter(([, s]) => s.until > Date.now()));
const secure = () => setUp().url.startsWith('https:');
const cookie = () => (secure() ? '__Host-model-shop' : 'model-shop');
export const setCookie = (name: string, value: string, seconds: number, cross = false) => `${name}=${value}; Path=/; HttpOnly; Max-Age=${seconds}; SameSite=${cross ? 'None' : 'Lax'}${cross || secure() ? '; Secure' : ''}`;
export const cookieOf = (request: Request, name: string) => (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';

/** Let someone in whom the identity provider has just vouched for. Returns the cookie, or why not. `sub` is the provider's own name for the account. */
export function enter(email: string, name: string, sub: string): { cookie: string; me: Me } | { wrong: string } {
  const id = idOf(email), all = people(), was = all[id];
  if (!/^[^\s@]+@[^\s@]+$/.test(id) || id.length > 200) return { wrong: 'Your account came without an email address, so it cannot be matched to a role here.' };
  if (was?.sub && was.sub !== sub) return { wrong: 'This email address belonged to another account before. An administrator has to remove that person here first.' };
  const p: Person = { ...was, role: was?.role ?? 'none', name: name.trim().slice(0, 120) || was?.name || id, sub, seen: Date.now() }, token = randomBytes(32).toString('base64url');
  keep('people.json', { ...all, [id]: p });
  keep('sessions.json', { ...sessions(), [print(token)]: { who: id, until: Date.now() + HOURS * 3_600_000 } }); // only its fingerprint, so the file lets nobody in
  return { cookie: setCookie(cookie(), token, HOURS * 3600), me: withRole(id, p) };
}

/** Who is asking, or null. Roles are looked up each time, so taking one away works at once. */
export function meOf(request: Request): Me | null {
  if (!signIn()) return HERE;
  const token = cookieOf(request, cookie()), s = token && !setUp().wrong ? sessions()[print(token)] : undefined, p = s && people()[s.who];
  return s && p ? withRole(s.who, p) : null;
}

export function leave(request: Request): string {
  const all = sessions();
  delete all[print(cookieOf(request, cookie()))];
  keep('sessions.json', all);
  return setCookie(cookie(), '', 0);
}

/** Take someone out: their role, their sessions, and what ties their address to an account. */
export function removePerson(id: string) {
  const { [id]: _, ...rest } = people(); // eslint-disable-line @typescript-eslint/no-unused-vars
  keep('people.json', rest);
  keep('sessions.json', Object.fromEntries(Object.entries(sessions()).filter(([, s]) => s.who !== id)));
}
