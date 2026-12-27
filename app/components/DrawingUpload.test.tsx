import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { GET } from '@/app/api/read-drawing/route';
import DrawingUpload from './DrawingUpload';
import { WhatItReads, Doubts } from './Reading';
import { SCORES } from '../how-it-works/measured';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const pdf = () => new File(['%PDF-1.7'], 'plans.pdf', { type: 'application/pdf' });

test('before a file is chosen the page says what is sent and to whom, and a ticked drawing goes nowhere', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'a-key');
  const sent: FormData[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { sent.push(init.body as FormData); return Response.json({ error: 'stop here' }, { status: 400 }); }
    return GET(new Request('http://127.0.0.1/api/read-drawing')); // the real answer of the real route
  }));
  render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  await waitFor(() => expect(document.body.textContent).toMatch(/To: Claude \(claude-[a-z0-9-]+\) at Anthropic\. Anthropic keeps what it is sent for up to 30 days/));
  const file = document.querySelector('input[type=file]')!;
  fireEvent.change(file, { target: { files: [pdf()] } });
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].get('here')).toBeNull();

  fireEvent.click(screen.getByLabelText('This drawing must not leave this computer'));
  expect(document.body.textContent).toMatch(/Nothing is sent anywhere/);
  expect(document.body.textContent).not.toMatch(/Anthropic/);
  await waitFor(() => expect((file as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(file, { target: { files: [pdf()] } });
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1].get('here')).toBe('1');
});

test('a job given to another model server is named as such', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'a-key');
  vi.stubEnv('DRAWING_MODELS', 'sort=http://10.0.0.5:8080/v1#small,walls=http://10.0.0.5:8080/v1#small');
  const d = await (await GET(new Request('http://127.0.0.1/api/read-drawing'))).json();
  expect(d.readers).toEqual(['the model server at http://10.0.0.5:8080/v1', expect.stringMatching(/^Claude \(.+\) at Anthropic$/)]);
});

test('with no AI set up, every drawing is read here and the page offers nothing else', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', ''); vi.stubEnv('DRAWING_MODELS', '');
  const sent: FormData[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { sent.push(init.body as FormData); return Response.json({ error: 'stop here' }, { status: 400 }); }
    return GET(new Request('http://127.0.0.1/api/read-drawing'));
  }));
  render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  await waitFor(() => expect(document.body.textContent).toMatch(/No AI is set up in this copy of the app\. Nothing is sent anywhere/));
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [pdf()] } });
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].get('here')).toBe('1');
});

test('a kept drawing says what was sent, and is deleted only after a second press', async () => {
  let drawings = [
    { id: 'mabc1234-00000001', name: 'tower.pdf', state: 'read', at: 0, bytes: 2_400_000, lines: false, sent: { 'Claude (x) at Anthropic': 14 } },
    { id: 'mabc1234-00000002', name: 'clinic.pdf', state: 'read', at: 0, bytes: 100_000, lines: true, sent: {} },
  ];
  const deleted: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') { const id = url.split('id=')[1]; drawings = drawings.filter((d) => d.id !== id); return Response.json({ ok: true }); }
    return Response.json(url.includes('kept') ? { where: '/x/.drawings', days: null, drawings } : { readers: [] });
  }));
  render(<DrawingUpload onBuilding={() => {}} onDeleted={(id) => deleted.push(id)} />);
  await screen.findByText('Kept on this computer: 2 drawings, 2.5 MB');
  expect(document.body.textContent).toMatch(/in \/x\/\.drawings\. They stay until you delete them/);
  expect(document.body.textContent).toMatch(/tower\.pdf.*Sent: 14 pictures to Claude \(x\) at Anthropic\..*clinic\.pdf.*Nothing was sent anywhere\./);

  fireEvent.click(screen.getByLabelText('Delete clinic.pdf'));
  expect(screen.getByRole('alert').textContent).toMatch(/cannot be undone/);
  expect(screen.getByRole('alert').textContent).not.toMatch(/Anthropic/);
  fireEvent.click(screen.getByText('Keep it'));
  fireEvent.click(screen.getByLabelText('Delete tower.pdf'));
  expect(screen.getByRole('alert').textContent).toMatch(/does not reach what was already sent: Anthropic keeps that for up to 30 days/);
  expect(deleted).toEqual([]);
  fireEvent.click(screen.getByText('Delete for good'));
  await waitFor(() => expect(deleted).toEqual(['mabc1234-00000001']));
  await screen.findByText('Kept on this computer: 1 drawing, 100 KB');
});

test('a reading that failed or lost a floor can be carried on with, and one that is whole cannot', async () => {
  const asked: string[] = [];
  let s: object = { id: 'a', done: true, error: 'Cancelled.', floors: [], cost: 0.4, stage: 'read' };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { asked.push(url); s = { ...s, done: false, error: null, stage: 'queued', place: 1 }; return Response.json({ ok: true }); }
    return Response.json(url.includes('kept') ? { where: '/x', days: null, drawings: [] } : url.includes('id=') ? s : { readers: ['Claude'] });
  }));
  vi.stubGlobal('localStorage', { getItem: () => 'a', setItem: () => {}, removeItem: () => {} }); // newer versions of Node have an empty one of their own, which hides jsdom's
  const { unmount } = render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Carry on reading' }));
  await screen.findByText(/^Waiting: next in line/);
  expect(asked).toEqual(['/api/read-drawing?id=a&action=again']);
  unmount();

  const floor = (state: string) => ({ name: state, level: 0, state, note: '' });
  s = { id: 'a', done: true, error: null, floors: [floor('done'), floor('failed')], stage: 'done' };
  const second = render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  await screen.findByRole('button', { name: 'Read the failed floor again' });
  second.unmount();
  s = { id: 'a', done: true, error: null, floors: [floor('done'), floor('skipped')], stage: 'done' };
  render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  await screen.findByText('not read');
  expect(screen.queryByRole('button', { name: /again|Carry on/ })).toBeNull();
});

test('one doubt about five doors is one line, and what is said of the reader is what was measured', () => {
  const d3 = 'door D3: the plan shows it 0.90 m wide and the schedule says 1.50 m, which was used';
  const { container, unmount } = render(<Doubts of={[d3, d3, 'the heights of 8 of 33 doors and windows: the usual ones stand in', d3]} />);
  expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual([d3.replace('D3', 'D3, 3 times'), 'the heights of 8 of 33 doors and windows: the usual ones stand in']);
  expect(container.querySelector('summary')?.textContent).toBe('2 things it was not sure of');
  unmount();
  render(<WhatItReads />);
  expect(document.body.textContent).toMatch(/about 19 in 20 right.*On the first try it was 6 in 10/);
  expect([SCORES[1].lines, SCORES[2].lines].map((x) => Math.round(x * 20) / 20)).toEqual([0.95, 0.6]);
});

test('once the floors are chosen the question is gone, and it comes back when the app refuses', async () => {
  const asked: string[] = [];
  let ok = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { asked.push(url); return ok ? Response.json({}) : Response.json({ error: 'There is no money left.' }, { status: 409 }); }
    return Response.json({ id: 'mabc1234-00000001', name: 'tower.pdf', stage: 'confirm', floors: [{ name: 'Ground', level: 0, state: 'waiting' }], drawings: [] }); // still what it said before the press
  }));
  history.replaceState(null, '', '/?drawing=mabc1234-00000001');
  render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Read 1 floor/ }));
  expect(screen.queryByRole('button', { name: /^Read 1 floor/ })).toBeNull();
  expect(screen.getByText('Starting…')).toBeTruthy();
  await waitFor(() => expect(asked).toHaveLength(1));
  document.body.innerHTML = '';

  ok = false;
  history.replaceState(null, '', '/?drawing=mabc1234-00000001');
  render(<DrawingUpload onBuilding={() => {}} onDeleted={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Read 1 floor/ }));
  expect(await screen.findByText('There is no money left.')).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Read 1 floor/ })).toBeTruthy();
});
