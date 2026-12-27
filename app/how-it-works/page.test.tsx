import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { SCORES, TIMES } from './measured';
import HowItWorks from './page';

afterEach(cleanup);
const readme = readFileSync('README.md', 'utf8');
/** The cells of the README table row that starts with `first`. */
const row = (first: string) => readme.split('\n').find((l) => l.startsWith(`| ${first}`))!.split('|').slice(2, -1).map((c) => c.trim());

test('the scores and times on the page are the README\'s', () => {
  const rows = ['The demo clinic', 'A real office set', 'The same set'].map(row);
  expect(SCORES.map((s) => [s.lines.toFixed(2), s.claude?.toFixed(2) ?? 'not run'])).toEqual(rows);
  for (const t of TIMES) expect(t.s.map((s) => `${s} s`)).toEqual(row(`${t.name} |`));
});

test('every number in the page\'s text is backed by the README', () => {
  const { container } = render(<HowItWorks />);
  container.querySelectorAll('table').forEach((t) => t.remove());
  const names = /TRELLIS\.2|3D/g;
  const text = container.textContent!.replace(names, '');
  // what each number on the page claims, as the README says it; a new number needs a line here
  const said: Record<string, RegExp> = {
    '1': /1 is perfect/, '0': /from 0 \(nothing matches\)/,
    '1.00': /0\.97 on 36 benchmark drawings of floors it had never been given, against 1\.00/, '200': /200 dots per inch/,
    '$0.50': /About \$0\.50 a floor/, '12': /A whole 12-floor drawing set \| 11 minutes, \$5\.91/, '11': /11 minutes, \$5\.91/, '0.94': /today those ten score 0\.94/, '0.97': /0\.97 on 36 benchmark drawings/,
    '0.87': /\| No floor plan found \| 0\.87 and 0\.90 \|/, '0.90': /0\.87 and 0\.90/, '0.29': /\| No floor plan found \| 0\.29 and 0\.59 \|/, '0.59': /0\.29 and 0\.59 on the two floors of the only real drawing we have that is nothing but a picture/,
    '96': /were right \(96%\)/, '73': /marked in doubt \(73%\)/, '$5.91': /11 minutes, \$5\.91/,
  };
  const found = text.match(/\$?\d+(\.\d+)?/g)!;
  expect(found.length).toBeGreaterThan(5);
  for (const n of found) { expect(said[n], `"${n}" is on the page and has no source`).toBeDefined(); expect(readme).toMatch(said[n]); }
  expect(readme).toMatch(/about two seconds a floor/);
});

test('it can all be read at once: plain text, with nothing that waits for a script', () => {
  const { container } = render(<HowItWorks />);
  expect(container.querySelectorAll('[hidden], [aria-hidden="true"]:not(i), script')).toHaveLength(0);
  expect(screen.getAllByRole('heading').map((h) => h.textContent)).toContain('How good it is');
  expect(readFileSync('app/how-it-works/page.tsx', 'utf8')).not.toMatch(/use client|useEffect/);
});
