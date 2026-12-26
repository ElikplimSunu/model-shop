import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { GET } from '@/app/api/read-drawing/route';
import DrawingUpload from './DrawingUpload';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const pdf = () => new File(['%PDF-1.7'], 'plans.pdf', { type: 'application/pdf' });

test('before a file is chosen the page says what is sent and to whom, and a ticked drawing goes nowhere', async () => {
  const sent: FormData[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { sent.push(init.body as FormData); return Response.json({ error: 'stop here' }, { status: 400 }); }
    return GET(new Request('http://127.0.0.1/api/read-drawing')); // the real answer of the real route
  }));
  render(<DrawingUpload onBuilding={() => {}} />);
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
  vi.stubEnv('DRAWING_MODELS', 'sort=http://10.0.0.5:8080/v1#small,walls=http://10.0.0.5:8080/v1#small');
  const d = await (await GET(new Request('http://127.0.0.1/api/read-drawing'))).json();
  expect(d.readers).toEqual(['the model server at http://10.0.0.5:8080/v1', expect.stringMatching(/^Claude \(.+\) at Anthropic$/)]);
});
