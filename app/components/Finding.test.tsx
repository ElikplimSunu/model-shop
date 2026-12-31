import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Building } from '@/lib/building';
import { placeOf, stands } from '@/lib/walk';
import { Find } from './Finding';
import type { Way } from './Walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building, place = placeOf(clinic), all = stands(clinic, place);
const wayRef = { current: { spot: all[0], look: 0, tilt: 0, held: new Set(), brief: new Set(), heard: new Set() } satisfies Way };
const asked = vi.fn();
beforeEach(() => { vi.useFakeTimers(); asked.mockClear(); });
afterEach(() => vi.useRealTimers());

/** The field with these words in it, after Enter was pressed. In Safari the list of suggestions may keep the key, and the form hears nothing. */
function enter(words: string, kept = false) {
  render(<Find b={clinic} place={place} all={all} wayRef={wayRef} trip={null} onAsk={asked} onGo={() => {}} />);
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: 'Find' });
  field.focus(); fireEvent.change(field, { target: { value: words } });
  fireEvent.keyDown(field, { key: 'Enter' });
  if (!kept) fireEvent.submit(field.form!);
  return field;
}
test('Enter is answered once, so who goes on typing at once keeps the cursor', () => {
  const field = enter('swimming pool');
  expect(screen.getByRole('alert').textContent).toBe('Nothing here is called swimming pool.');
  field.focus(); act(() => { vi.runAllTimers(); });
  expect(document.activeElement).toBe(field);
});
test('a room is asked for once', () => {
  enter('consulting 1'); act(() => { vi.runAllTimers(); });
  expect(asked.mock.calls.map(([g]) => g.name)).toEqual(['G02 Consulting 1']);
});
test('Enter works when the list of suggestions keeps it', () => {
  enter('consulting 1', true); act(() => { vi.runAllTimers(); });
  expect(asked.mock.calls.map(([g]) => g.name)).toEqual(['G02 Consulting 1']);
});
