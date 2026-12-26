// @vitest-environment node
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';

const URL_ = 'http://127.0.0.1:3000';
const ask = (route: string, method: string, headers: Record<string, string>) => new Request(`${URL_}/api/${route}`, { method, headers, body: method === 'POST' ? '{}' : undefined });
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
afterEach(() => { delete process.env.MODEL_SHOP_HOSTS; });

test('every route refuses another web page, and a name that is not this computer', async () => {
  const routes = readdirSync('app/api', { recursive: true }).map(String).filter((f) => f.endsWith('route.ts')).map((f) => f.slice(0, -'/route.ts'.length));
  let tried = 0;
  for (const route of routes) {
    const api = await import(/* @vite-ignore */ path.resolve('app/api', route, 'route.ts')) as Record<string, (r: Request) => Promise<Response>>;
    for (const method of METHODS.filter((m) => api[m])) {
      for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://127.0.0.1:8080' }, { host: 'evil.example', origin: 'http://evil.example' }, { host: 'evil.example:3000' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }] as Record<string, string>[]) {
        const res = await api[method](ask(route, method, headers));
        expect([route, method, headers, res.status]).toEqual([route, method, headers, 403]);
        tried++;
      }
    }
  }
  expect(routes.length).toBeGreaterThanOrEqual(4);
  expect(tried).toBeGreaterThanOrEqual(6 * 7);
});

test('the app itself, a script on this computer and a name that was allowed are let in', async () => {
  const { refusal } = await import('./guard.ts');
  for (const headers of [{}, { origin: URL_, 'sec-fetch-site': 'same-origin' }, { host: 'localhost:3000', origin: 'http://localhost:3000' }, { host: '[::1]:3000' }, { 'sec-fetch-site': 'none' }] as Record<string, string>[]) expect(refusal(ask('x', 'GET', headers))).toBeNull();
  const there = ask('x', 'GET', { host: 'models.example.com', origin: 'https://models.example.com' });
  expect(refusal(there)).toContain('MODEL_SHOP_HOSTS');
  process.env.MODEL_SHOP_HOSTS = 'other.example, Models.example.com';
  expect(refusal(there)).toBeNull();
});
