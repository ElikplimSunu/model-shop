// @vitest-environment node
import { createHash, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { SignedXml } from 'xml-crypto';

// The real routes, with an identity provider of the test's own that signs what it says, by OpenID Connect and by SAML.
const repo = process.cwd(), sample = readFileSync('public/samples/clinic-drawing/building.json', 'utf8'), root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'model-shop-people-')));
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), PRIVATE = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, OTHER = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const APP = 'http://localhost:3000';
let idp: Server, issuer = '', says: Record<string, unknown> = {}, asked: URLSearchParams | null = null, key = PRIVATE;
const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (claims: object) => { const t = `${b64({ alg: 'RS256', kid: 'k' })}.${b64(claims)}`; return `${t}.${createSign('RSA-SHA256').update(t).sign(key, 'base64url')}`; };

type Handler = (r: Request) => Promise<Response>;
type Route = Record<string, Handler>;
const routes: Record<string, Route> = {};
beforeAll(async () => {
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  vi.spyOn(console, 'error').mockImplementation(() => {}); // failed sign-ins are written to the app's own log
  idp = createServer((q, r) => {
    let body = '';
    q.on('data', (c) => { body += c; }).on('end', () => {
      const send = (o: object) => r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(o)), now = Math.floor(Date.now() / 1000);
      if (q.url === '/.well-known/openid-configuration') return send({ issuer, authorization_endpoint: `${issuer}/go`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] });
      if (q.url === '/keys') return send({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] });
      const f = new URLSearchParams(body); // the code is good only with the verifier of the browser that began it
      if (createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') !== asked?.get('code_challenge')) return r.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":"invalid_grant"}');
      send({ access_token: 'a', token_type: 'Bearer', id_token: jwt({ iss: issuer, aud: 'shop', iat: now, exp: now + 300, nonce: asked.get('nonce'), ...says }) });
    });
  });
  await new Promise<void>((ok) => { idp.listen(0, '127.0.0.1', ok); });
  issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  for (const [k, v] of Object.entries({ OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'shop', OIDC_CLIENT_SECRET: 's', SAML_ENTRY_POINT: 'https://idp.example/sso', SAML_CERT: publicKey.export({ type: 'spki', format: 'pem' }) as string, MODEL_SHOP_URL: APP, MODEL_SHOP_ADMINS: 'boss@office.example', UV_BIN: '/bin/true' })) vi.stubEnv(k, v);
  for (const f of readdirSync(path.join(repo, 'app/api'), { recursive: true }).map(String).filter((x) => x.endsWith('route.ts'))) routes[f.slice(0, -'/route.ts'.length)] = await import(/* @vite-ignore */ path.join(repo, 'app/api', f)) as Route;
});
beforeEach(() => { key = PRIVATE; });
afterAll(() => { idp.close(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

const call = (route: string, url: string, method = 'GET', cookie = '', body?: BodyInit) => routes[route][method](new Request(`${APP}/api/${url}`, { method, headers: { ...(cookie && { cookie }) }, body }));
const AUTH = 'auth/[[...path]]', cookies = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
/** Sign in by OpenID Connect and return the answer that ends it. */
async function arrive(email: string, more: object = {}, next = '/projects', change = (u: URL) => u, own?: string) {
  says = { sub: `id of ${email.toLowerCase()}`, email, name: `Name of ${email.split('@')[0]}`, ...more };
  const go = await call(AUTH, `auth/start?with=oidc&next=${encodeURIComponent(next)}`), to = new URL(go.headers.get('location')!);
  expect(to.origin).toBe(issuer);
  asked = to.searchParams;
  const back = change(new URL(`${APP}/api/auth/callback?code=c&state=${asked.get('state')}`));
  return routes[AUTH].GET(new Request(back, { headers: { cookie: own ?? cookies(go), 'sec-fetch-site': 'cross-site' } }));
}
const enter = async (who: string) => cookies(await arrive(`${who}@office.example`));
const why = (r: Response) => decodeURIComponent(r.headers.get('location')!.split('refused=')[1] ?? '');
const me = async (cookie: string) => (await (await call(AUTH, 'auth', 'GET', cookie)).json()).me;
const role = (boss: string, person: string, r: string) => call(AUTH, 'auth/people', 'POST', boss, JSON.stringify({ person: `${person}@office.example`, role: r }));
const file = (id: string, f: string) => path.join(root, '.drawings', id, f);
function read(id: string) { writeFileSync(file(id, 'status.json'), JSON.stringify({ done: true, lines: true, sent: {} })); writeFileSync(file(id, 'building.json'), sample); }
const send = async (cookie: string) => { const f = new FormData(); f.append('file', new File(['%PDF-1.7'], 'plans.pdf')); f.append('here', '1'); return call('read-drawing', 'read-drawing', 'POST', cookie, f); };

test('signing in by OpenID Connect gives a session and no role, but to the administrators named in the settings', async () => {
  const boss = await arrive('Boss@Office.example');
  expect([boss.status, boss.headers.get('location')]).toEqual([303, `${APP}/projects`]);
  expect(boss.headers.getSetCookie().find((c) => c.startsWith('model-shop='))).toMatch(/HttpOnly.*SameSite=Lax/);
  expect(await me(cookies(boss))).toMatchObject({ id: 'boss@office.example', role: 'admin' });
  expect(await me(await enter('new'))).toMatchObject({ name: 'Name of new', role: 'none' });
  expect(readFileSync(path.join(root, '.drawings', 'sessions.json'), 'utf8')).not.toContain(cookies(boss).match(/model-shop=([^;]+)/)![1]);
  for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example']) expect((await arrive('new@office.example', {}, next)).headers.get('location')).toBe(`${APP}/`);
});

test('a sign-in that was not begun here, or that the provider did not vouch for, is refused', async () => {
  expect(why(await arrive('a@office.example', {}, '/', (u) => u, 'model-shop-sign-in=somebody-else'))).toMatch(/not started in this browser/);
  expect(why(await arrive('a@office.example', {}, '/', (u) => { u.searchParams.set('state', 'x'); return u; }))).toMatch(/not started in this browser/);
  expect(why(await arrive('a@office.example', { nonce: 'other' }))).toMatch(/could not be confirmed/);
  expect(why(await arrive('a@office.example', { aud: 'another app' }))).toMatch(/could not be confirmed/);
  expect(why(await arrive('a@office.example', { email_verified: false }))).toMatch(/not confirmed your email/);
  await enter('taken');
  expect(why(await arrive('taken@office.example', { sub: 'another account' }))).toMatch(/belonged to another account/);
  key = OTHER; // signed by somebody else
  expect(why(await arrive('boss@office.example'))).toMatch(/could not be confirmed/);
});

const samlAnswer = (request: string, email: string, change: (xml: string) => string = (x) => x) => {
  const id = `_${randomUUID()}`, t = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  const xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${randomUUID()}" Version="2.0" IssueInstant="${t(0)}" InResponseTo="${request}" Destination="${APP}/api/auth/saml"><saml:Issuer>https://idp.example</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion ID="${id}" Version="2.0" IssueInstant="${t(0)}"><saml:Issuer>https://idp.example</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">p-${email}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${t(300)}" Recipient="${APP}/api/auth/saml" InResponseTo="${request}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${t(-60)}" NotOnOrAfter="${t(300)}"><saml:AudienceRestriction><saml:Audience>${APP}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${t(0)}"><saml:AuthnContext><saml:AuthnContextClassRef>x</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${email}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="displayName"><saml:AttributeValue>Kofi Mensah</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`;
  const s = new SignedXml({ privateKey: key, signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256', canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#' });
  s.addReference({ xpath: "//*[local-name(.)='Assertion']", digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'] });
  s.computeSignature(xml, { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' } });
  return Buffer.from(change(s.getSignedXml())).toString('base64');
};
async function bySaml(email: string, change?: (xml: string) => string) {
  const go = await call(AUTH, 'auth/start?with=saml&next=/projects'), to = new URL(go.headers.get('location')!), request = /ID="([^"]+)"/.exec(inflateRawSync(Buffer.from(to.searchParams.get('SAMLRequest')!, 'base64')).toString())![1];
  expect(to.origin).toBe('https://idp.example');
  expect(go.headers.getSetCookie()[0]).toMatch(/SameSite=None; Secure/); // it comes back by a POST from another site
  const body = new URLSearchParams({ SAMLResponse: samlAnswer(request, email, change), RelayState: to.searchParams.get('RelayState')! });
  const post = () => routes[AUTH].POST(new Request(`${APP}/api/auth/saml`, { method: 'POST', body, headers: { cookie: cookies(go), origin: 'https://idp.example', 'sec-fetch-site': 'cross-site' } }));
  return { r: await post(), post };
}

test('signing in by SAML works, and an answer that was changed, signed by another, or used twice does not', async () => {
  const { r, post } = await bySaml('kofi@office.example');
  expect(r.headers.get('location')).toBe(`${APP}/projects`);
  expect(await me(cookies(r))).toMatchObject({ id: 'kofi@office.example', name: 'Kofi Mensah', role: 'none' });
  expect(why(await post())).toMatch(/not started in this browser/);
  expect(why((await bySaml('kofi@office.example', (x) => x.replaceAll('kofi@', 'boss@'))).r)).toMatch(/could not be confirmed/);
  key = OTHER;
  expect(why((await bySaml('boss@office.example')).r)).toMatch(/could not be confirmed/);
});

test('every route refuses someone with no session, and someone with the wrong role', async () => {
  const boss = await enter('boss'), id = (await (await send(boss)).json()).id as string, q = `read-drawing?id=${id}`;
  read(id);
  await enter('nobody'); // signed in, with no role
  for (const [who, r] of [['stranger', 'view'], ['viewer', 'view'], ['editor', 'edit']]) { await enter(who); await role(boss, who, r); }
  for (const [who, r] of [['viewer', 'view'], ['editor', 'edit']]) expect((await call('projects', 'projects', 'POST', boss, JSON.stringify({ project: id, person: `${who}@office.example`, role: r }))).status).toBe(200);
  const [nobody, stranger, viewer, editor] = [await enter('nobody'), await enter('stranger'), await enter('viewer'), await enter('editor')];
  const J = JSON.stringify;
  // each thing the routes can do, and who is refused it besides those with no session and no role
  const acts: [string, string, string, BodyInit | undefined, string[]][] = [
    ['read-drawing', `${q}`, 'GET', , [stranger]], ['read-drawing', `${q}&file=read`, 'GET', , [stranger]], ['read-drawing', `${q}&file=drawing`, 'GET', , [stranger]], ['read-drawing', `${q}&file=sheet-0.jpg`, 'GET', , [stranger]],
    ['read-drawing', 'read-drawing', 'GET', , []], ['read-drawing', 'read-drawing?kept=1', 'GET', , []],
    ['read-drawing', 'read-drawing', 'POST', 'x', [stranger, viewer]],
    ...['save', 'go', 'pages', 'again', 'cancel'].map((a) => ['read-drawing', `${q}&action=${a}`, 'POST', sample, [stranger, viewer]] as [string, string, string, string, string[]]),
    ['read-drawing', q, 'DELETE', , [stranger, viewer, editor]],
    ['projects', 'projects', 'GET', , []], ['projects', `projects?id=${id}`, 'GET', , [stranger]], ['projects', `projects?id=${id}&version=1`, 'GET', , [stranger]],
    ['projects', 'projects', 'POST', J({ project: id, name: 'x' }), [stranger, viewer]], ['projects', 'projects', 'POST', J({ drawing: id, project: null }), [stranger, viewer, editor]],
    ['projects', 'projects', 'POST', J({ project: id, person: 'viewer@office.example', role: 'admin' }), [stranger, viewer, editor]],
    ['log', 'log', 'GET', , [stranger, viewer, editor]], ['log', 'log?as=csv', 'GET', , [stranger, viewer, editor]], ['log', 'log', 'POST', J({ drawing: id, file: 'ifc' }), [stranger]],
    ['generate-image', 'generate-image', 'POST', '{}', [stranger, viewer]], ['generate-model', 'generate-model', 'POST', '{}', [stranger, viewer]],
    ['look', 'look', 'GET', , []], ['look', 'look', 'POST', '{}', [stranger, viewer]],
    ['building-ifc', 'building-ifc', 'POST', '{}', []], ['check-ids', 'check-ids', 'POST', '{}', []],
    [AUTH, 'auth/people', 'GET', , [stranger, viewer, editor]], [AUTH, 'auth/people', 'POST', J({ person: 'viewer@office.example', role: 'admin' }), [stranger, viewer, editor]],
  ];
  const tried = new Set([...acts.map(([r, , m]) => `${r} ${m}`), ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => `v1/[[...path]] ${m}`)]);
  for (const [r, api] of Object.entries(routes)) for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) if (api[m]) expect(tried, `${r} ${m} is not in this test`).toContain(`${r} ${m}`);
  for (const [r, url, m, body, wrong] of acts) {
    expect([url, (await call(r, url, m, '', body)).status]).toEqual([url, 401]);
    expect([url, (await call(r, url, m, 'model-shop=made-up', body)).status]).toEqual([url, 401]);
    expect([url, (await call(r, url, m, nobody, body)).status]).toEqual([url, 403]);
    for (const c of wrong) { const s = (await call(r, url, m, c, body)).status; expect(`${m} ${url} ${await me(c).then((x) => x.id)} ${s}`).toMatch(m === 'POST' && url === 'log' ? / 400$/ : / 40[34]$/); }
  }
  for (const m of ['GET', 'POST', 'DELETE']) expect((await call('v1/[[...path]]', 'v1/drawings', m, boss)).status).toBe(401); // a session is no access key
  // and each of them can do what is theirs
  expect((await call('read-drawing', q, 'GET', viewer)).status).toBe(200);
  expect((await call('read-drawing', `${q}&action=save`, 'POST', editor, sample.replace('"height": 3.0', '"height": 3.1'))).status).toBe(200);
  expect((await (await call('projects', 'projects', 'GET', stranger)).json()).projects).toEqual([]);
  expect((await (await call('read-drawing', 'read-drawing?kept=1', 'GET', stranger)).json()).drawings).toEqual([]);
  expect((await (await call('projects', 'projects', 'GET', viewer)).json()).projects).toMatchObject([{ id, role: 'view' }]);
  const own = (await (await send(editor)).json()).id; // whoever sends one in runs its project
  expect((await call('read-drawing', `read-drawing?id=${own}`, 'DELETE', editor)).status).toBe(200);
});

test('nobody signs for somebody else, a role taken away works at once, and signing out ends the session', async () => {
  const boss = await enter('boss'), editor = await enter('editor'), id = (await (await send(editor)).json()).id as string;
  read(id);
  const { accept } = await import('./accept.ts');
  expect((await call('read-drawing', `read-drawing?id=${id}&action=save`, 'POST', editor, JSON.stringify(accept(JSON.parse(sample), 'Name of boss', '1')))).status).toBe(200);
  expect(JSON.parse(readFileSync(file(id, 'building.json'), 'utf8')).accepted.by).toBe('Name of editor');
  const log = (await (await call('log', 'log', 'GET', boss)).json()).lines;
  expect(log[0]).toMatchObject({ who: { id: 'editor@office.example' }, what: 'accepted', drawing: id });
  await role(boss, 'editor', 'removed');
  expect((await call('read-drawing', `read-drawing?id=${id}`, 'GET', editor)).status).toBe(401);
  expect((await role(boss, 'boss', 'none')).status).toBe(409); // named in the settings
  const again = await enter('editor');
  expect((await me(again)).role).toBe('none');
  await role(boss, 'editor', 'view');
  expect((await call('read-drawing', `read-drawing?id=${id}`, 'GET', again)).status).toBe(404); // the old project role went with them
  await call(AUTH, 'auth/out', 'POST', boss);
  expect(await me(boss)).toBeNull();
});

test('someone with a spending limit is refused what would go past it, before anything is paid', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'not a real key');
  vi.stubEnv('UV_BIN', '/usr/bin/true'); // no reader runs: the test writes what it would have said
  vi.stubEnv('MODAL_TRELLIS_URL', 'https://gpu.example');
  const gpu = vi.spyOn(globalThis, 'fetch'), real = gpu.getMockImplementation();
  const boss = await enter('boss'), ama = await enter('ama'), who = 'ama@office.example';
  await role(boss, 'ama', 'edit');
  const limit = (dollars: unknown, by = boss) => call(AUTH, 'auth/people', 'POST', by, JSON.stringify({ person: who, dollars }));
  const spent = async () => (await (await call(AUTH, 'auth/people', 'GET', boss)).json()).people.find((p: { id: string }) => p.id === who).spent;
  const ai = async () => { const f = new FormData(); f.append('file', new File(['%PDF-1.7'], 'plans.pdf')); return call('read-drawing', 'read-drawing', 'POST', ama, f); };
  const act = (id: string, action: string, body?: object) => call('read-drawing', `read-drawing?id=${id}&action=${action}`, 'POST', ama, body && JSON.stringify(body));
  const says = (id: string, s: object) => writeFileSync(file(id, 'status.json'), JSON.stringify({ stage: 'walls', done: false, sent: {}, ...s }));
  const by = (id: string) => JSON.parse(readFileSync(file(id, 'by.json'), 'utf8')).dollars;
  const floors = (state: string) => [...Array(12)].map((_, i) => ({ name: `Floor ${i}`, state }));

  expect((await limit(5, ama)).status).toBe(403);
  for (const wrong of [-1, 'five', 1e9]) expect((await limit(wrong)).status).toBe(400);
  expect((await limit(0)).status).toBe(200);
  const no = await ai();
  expect([no.status, (await no.json()).error]).toEqual([402, expect.stringMatching(/Nothing is left of the \$0\.00 .* no AI is free/)]);
  expect((await send(ama)).status).toBe(200); // with no AI it is free

  await limit(5);
  const { id } = await (await ai()).json();
  expect([by(id), await spent()]).toEqual([4, 4]); // while its pages are sorted it counts for all it may cost
  says(id, { stage: 'confirm', cost: 0.2, estimate: 6, floors: floors('waiting') });
  expect(await spent()).toBe(0.2);
  expect((await (await call(AUTH, 'auth', 'GET', ama)).json()).left).toBe(4.8);
  const all = await act(id, 'go', { floors: [...Array(12).keys()] });
  expect([all.status, (await all.json()).error]).toEqual([402, expect.stringMatching(/\$5\.00 is left of the \$5\.00 .* about \$6\.20.*Fewer floors/)]);
  expect((await act(id, 'go', { floors: [0, 1] })).status).toBe(200);
  expect(by(id)).toBe(5); // never more than the limit, whatever the floors might need
  says(id, { done: true, cost: 1.3, floors: floors('done') });
  expect(await spent()).toBe(1.3);
  expect((await call('read-drawing', `read-drawing?id=${id}`, 'DELETE', ama)).status).toBe(200);
  expect(await spent()).toBe(1.3); // the money stays spent when the drawing is gone

  const second = (await (await ai()).json()).id;
  says(second, { cost: 0.5, floors: floors('failed') });
  await act(second, 'cancel');
  says(second, { done: true, error: 'Cancelled.', cost: 0.5, floors: floors('failed') });
  expect(await spent()).toBe(5); // stopped half way: all it was allowed
  const job = () => call('generate-model', 'generate-model', 'POST', ama, JSON.stringify({ type: 'image', data: 'aGk=' }));
  const refused = await job();
  expect([refused.status, (await refused.json()).error.code]).toEqual([402, 'LIMIT']);
  await limit(5.3);
  gpu.mockImplementation(async (to, how) => (String(to).startsWith('https://gpu.example') ? new Response('glb') : real!(to, how)));
  expect((await job()).status).toBe(200);
  expect(await spent()).toBe(5.2);
  expect((await job()).status).toBe(402);
  expect(gpu.mock.calls.filter(([to]) => String(to).startsWith('https://gpu.example'))).toHaveLength(1);
  // rooms painted on a rented card count, each picture for the most it may cost; on this computer they are free
  const asked: Headers[] = [], room = () => call('look', 'look', 'POST', ama, JSON.stringify({ image: 'aGk=', prompt: 'a room', seed: 7 }));
  gpu.mockImplementation(async (to, how) => (/^https:\/\/painter\.example\/v1\/images\/edits$|^http:\/\/127\.0\.0\.1:4117\//.test(String(to)) ? (asked.push(new Headers(how?.headers)), Response.json({ data: [{ b64_json: 'aGk=' }] })) : real!(to, how)));
  vi.stubEnv('LOOK_URL', 'https://painter.example/'); vi.stubEnv('LOOK_KEY', 'k');
  await limit(5.24);
  expect(await (await call('look', 'look', 'GET', ama)).json()).toEqual({ ready: true, here: false, px: 1024, dollars: 0.03 });
  expect(await (await room()).json()).toEqual({ image: 'aGk=' });
  expect([await spent(), asked[0].get('authorization')]).toEqual([5.23, 'Bearer k']);
  const none = await room();
  expect([none.status, (await none.json()).error]).toEqual([402, expect.stringMatching(/\$0\.01 is left of the \$5\.24/)]);
  expect(asked).toHaveLength(1); // nobody was asked, so nothing was paid
  vi.stubEnv('LOOK_URL', 'http://127.0.0.1:4117');
  expect((await room()).status).toBe(200);
  expect(await spent()).toBe(5.23);
  await limit(null);
  expect((await call(AUTH, 'auth', 'GET', ama)).status).toBe(200);
  expect((await ai()).status).toBe(200);
  gpu.mockRestore();
});

test('settings that are half done let nobody in, and none at all leave it to this computer', async () => {
  mkdirSync(path.join(root, '.drawings'), { recursive: true });
  const boss = await enter('boss');
  for (const [k, v, says_] of [['MODEL_SHOP_ADMINS', '', /MODEL_SHOP_ADMINS is not set/], ['OIDC_CLIENT_SECRET', '', /OIDC_CLIENT_SECRET is not set/], ['MODEL_SHOP_URL', 'http://shop.example', /https/]] as const) {
    const was = process.env[k]!; vi.stubEnv(k, v);
    const r = await call('projects', 'projects', 'GET', boss).then(async (x) => ({ s: x.status, e: (await x.json()).error }));
    expect(r.s).toBe(503); expect(r.e).toMatch(says_);
    vi.stubEnv(k, was);
  }
  writeFileSync(path.join(root, '.drawings', 'sessions.json'), '{ broken');
  await expect(call('projects', 'projects', 'GET', boss)).rejects.toThrow(); // an error, not an open door
  rmSync(path.join(root, '.drawings', 'sessions.json'));
  for (const k of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'SAML_ENTRY_POINT', 'SAML_CERT', 'MODEL_SHOP_ADMINS']) vi.stubEnv(k, '');
  expect((await (await call(AUTH, 'auth')).json())).toMatchObject({ signIn: false, me: { local: true, role: 'admin' } });
  expect((await call('projects', 'projects')).status).toBe(200);
});
