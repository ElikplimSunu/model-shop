// Asking the organization's identity provider who someone is. The checking of signatures and tokens is left to openid-client and node-saml.
import { randomBytes } from 'node:crypto';
import { SAML } from '@node-saml/node-saml';
import * as oidc from 'openid-client';
import { setUp } from './people.ts';

export type Vouched = { email: string; name: string; sub: string };
/** A sign-in on its way: made when someone leaves for the provider, used once when they return, by the same browser. */
type Pending = { until: number; next: string; verifier?: string; nonce?: string };
const pending = new Map<string, Pending>(); // ponytail: in this process's memory; a restart in the middle of a sign-in means pressing the button again
const env = (name: string) => process.env[name]!.trim();
const text = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');

let found: Promise<oidc.Configuration> | null = null;
function provider() {
  const issuer = new URL(env('OIDC_ISSUER')), near = issuer.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(issuer.hostname); // plain http only on this computer, for tests
  found ??= oidc.discovery(issuer, env('OIDC_CLIENT_ID'), env('OIDC_CLIENT_SECRET'), undefined, { execute: near ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] : [oidc.enableNonRepudiationChecks] })
    .catch((e) => { found = null; throw e; });
  return found;
}

let made: SAML | null = null;
function saml() {
  const { url } = setUp();
  return made ??= new SAML({
    callbackUrl: `${url}/api/auth/saml`, issuer: process.env.SAML_ISSUER?.trim() || url, audience: process.env.SAML_ISSUER?.trim() || url,
    entryPoint: env('SAML_ENTRY_POINT'), idpCert: env('SAML_CERT').replace(/\\n/g, '\n'),
    wantAssertionsSigned: true, wantAuthnResponseSigned: false, // the assertion is what is believed, so that is what must be signed; many providers sign only it
    validateInResponseTo: 'always' as never, requestIdExpirationPeriodMs: 600_000, acceptedClockSkewMs: 5000, identifierFormat: null, disableRequestedAuthnContext: true,
  });
}
export const samlMetadata = () => saml().generateServiceProviderMetadata(null);

/** A place on this site to go back to, and nowhere else. */
export const inside = (next: string | null) => (next && /^\/(?![/\\])[\w\-/?=&.%]*$/.test(next) ? next : '/');

/** Where to send the browser, and the word it must bring back with it. */
export async function begin(way: 'oidc' | 'saml', next: string): Promise<{ to: string; state: string }> {
  for (const [k, p] of pending) if (p.until < Date.now()) pending.delete(k);
  if (pending.size > 10_000) throw new Error('Too many people are signing in at once. Try again in a few minutes.');
  const state = randomBytes(24).toString('base64url'), p: Pending = { until: Date.now() + 600_000, next: inside(next) };
  let to: string;
  if (way === 'saml') to = await saml().getAuthorizeUrlAsync(state, undefined, {});
  else {
    p.verifier = oidc.randomPKCECodeVerifier(); p.nonce = oidc.randomNonce();
    to = oidc.buildAuthorizationUrl(await provider(), { redirect_uri: `${setUp().url}/api/auth/callback`, scope: 'openid email profile', code_challenge: await oidc.calculatePKCECodeChallenge(p.verifier), code_challenge_method: 'S256', state, nonce: p.nonce }).href;
  }
  pending.set(state, p);
  return { to, state };
}
function returned(state: string, own: string): Pending {
  const p = state && state === own ? pending.get(state) : undefined;
  if (!p || p.until < Date.now()) throw new Error('This sign-in was not started in this browser, or took too long.');
  pending.delete(state);
  return p;
}

export async function fromOidc(url: URL, own: string): Promise<Vouched & { next: string }> {
  const state = url.searchParams.get('state') ?? '', p = returned(state, own), config = await provider();
  const tokens = await oidc.authorizationCodeGrant(config, new URL(`${setUp().url}/api/auth/callback${url.search}`), { pkceCodeVerifier: p.verifier, expectedNonce: p.nonce, expectedState: state, idTokenExpected: true });
  const id = tokens.claims()!, more = id.email ? id : { ...id, ...await oidc.fetchUserInfo(config, tokens.access_token, id.sub) };
  if (more.email_verified === false) throw new Error('Your organization has not confirmed your email address yet.');
  return { email: text(more.email), name: text(more.name), sub: `oidc ${id.iss} ${id.sub}`, next: p.next };
}

const CLAIMS = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/';
export async function fromSaml(form: URLSearchParams, own: string): Promise<Vouched & { next: string }> {
  const p = returned(form.get('RelayState') ?? '', own), { profile } = await saml().validatePostResponseAsync({ SAMLResponse: form.get('SAMLResponse') ?? '' });
  if (!profile?.nameID) throw new Error('The answer from your organization names nobody.');
  const email = text(profile.email) || text(profile.mail) || text(profile[`${CLAIMS}emailaddress`]) || profile.nameID;
  const name = text(profile.displayName) || text(profile.name) || [text(profile[`${CLAIMS}givenname`]), text(profile[`${CLAIMS}surname`])].filter(Boolean).join(' ');
  // a transient name is a new one each time, so it cannot tie the address to an account
  return { email, name, sub: `saml ${profile.issuer} ${/transient$/.test(profile.nameIDFormat ?? '') ? idOfEmail(email) : profile.nameID}`, next: p.next };
}
const idOfEmail = (email: string) => email.trim().toLowerCase();
