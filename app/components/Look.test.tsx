import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import type { Building } from '@/lib/building';
import { called } from '@/lib/find';
import { placeOf, stands } from '@/lib/walk';
import { LookPanel, useLook } from './Look';
import type { Way } from './Walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building, all = stands(clinic, placeOf(clinic)), at = all.find((s) => called(s.room) === '204 Meeting room')!;
const wayRef = { current: { spot: at, look: 0, tilt: 0, held: new Set(), brief: new Set(), heard: new Set() } satisfies Way };
function Page({ stays }: { stays?: boolean }) { return <LookPanel b={clinic} look={useLook(clinic, all, stays)} all={all} wayRef={wayRef} onNext={() => {}} />; }
/** What the app says about its painter, and what was sent to it. */
function painter(offer: object, answer?: object) {
  const sent: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_: string, init?: RequestInit) => { if (init?.method === 'POST') sent.push(String(init.body)); return new Response(JSON.stringify(init ? answer : offer)); }));
  return sent;
}
afterEach(() => vi.unstubAllGlobals());

test('a painter on this computer costs nothing, and the page says so', async () => {
  painter({ ready: true, here: true, px: 512, dollars: 0 });
  render(<Page stays />);
  expect((await screen.findByRole('status')).textContent).toMatch(/^\d pictures, about \d minutes, on this computer\. Nothing is sent anywhere\.$/);
  expect(screen.getByRole('button', { name: 'Paint this room' })).toBeTruthy();
});
test('a rented one names the most that it can cost before the button is pressed', async () => {
  painter({ ready: true, here: false, px: 1024, dollars: 0.03 });
  render(<Page />);
  const said = (await screen.findByRole('status')).textContent!, [, n, dollars] = said.match(/^(\d) pictures, .+, up to \$(\d\.\d\d) on the rented graphics card\.$/)!;
  expect(Number(dollars)).toBeCloseTo(Number(n) * 0.03, 5);
});
test('a drawing that must not leave this computer never goes to a rented one', async () => {
  const sent = painter({ ready: true, here: false, px: 1024, dollars: 0.03 });
  render(<Page stays />);
  await screen.findByText(/^This drawing must not leave this computer, and the painter that is set up is a rented graphics card\./);
  expect(screen.queryByRole('button', { name: /Paint/ })).toBeNull();
  expect(sent).toEqual([]);
});
test('with nobody to paint, it says what is missing', async () => {
  painter({ ready: false });
  render(<Page />);
  await screen.findByText(/^No painter is set up yet\. The README says how to start one on this computer, under "A realistic look"\.$/);
});
test('a view that has closed is said to be, and nothing is sent', async () => {
  const sent = painter({ ready: true, here: true, px: 512, dollars: 0 });
  render(<Page />);
  fireEvent.click(await screen.findByRole('button', { name: 'Paint this room' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The view was closed.'), { timeout: 9000 });
  expect(sent).toEqual([]);
}, 12000);
