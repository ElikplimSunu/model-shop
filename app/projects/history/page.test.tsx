import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { download } from '@/lib/save';
import History from './page';

test('a file downloaded just before the history is opened stands in it, also when the first try to write it down fails', async () => {
  URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
  const log: string[] = [], tries: (() => void)[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_: string, o?: RequestInit) => {
    if (o?.method !== 'POST') return Response.json({ lines: log.map((file) => ({ at: '2026-12-27T08:00:00Z', who: { id: 'a', name: 'Ama' }, what: 'downloaded', drawing: 'd1', name: 'house.pdf', file })), broken: null, total: log.length });
    await new Promise<void>((ok) => tries.push(ok));
    if (tries.length === 1) throw new TypeError('the connection was shut');
    log.push(JSON.parse(String(o.body)).file);
    return Response.json({ ok: true });
  }));
  download('{}', 'house', 'json', 'd1');
  render(<History />);
  tries[0]();
  await vi.waitFor(() => expect(tries).toHaveLength(2));
  tries[1]();
  expect((await screen.findByRole('listitem')).textContent).toMatch(/Ama downloaded house\.pdf as \.json/);
});
