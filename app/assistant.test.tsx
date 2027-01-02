import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToString } from 'react-dom/server';
import { expect, it } from 'vitest';
import Assistant, { PARTS } from './assistant';

/** The files a module brings in when it is loaded, and the files those bring in. */
const follow = (file: string, all = new Set<string>()): Set<string> => {
  if (all.has(file)) return all;
  all.add(file);
  for (const [, from] of readFileSync(path.join('public', file), 'utf8').matchAll(/^(?:import|export)\b[^;'"]*?["'](\.{1,2}\/[^"']+)["']/gm)) follow(path.join(path.dirname(file), from), all);
  return all;
};

it('asks for every file of the assistant at once', () => {
  expect([...PARTS].sort()).toEqual([...follow('runtime/index.js'), 'site-actions.js'].sort());
  expect(PARTS.every((file) => existsSync(path.join('public', file)))).toBe(true);
});

it('is in the page itself, with a place for each part that the runtime fills', () => {
  const html = renderToString(<Assistant />);
  expect(html).toContain('<summary>Ask Model Shop</summary>');
  for (const slot of ['header', 'chat', 'agents', 'settings']) expect(html).toContain(`<div data-ns-slot="${slot}"></div>`);
  expect(html).toMatch(/<script type="module"[^>]* src="\/site\.js">/); // and not put there by React later, after the 3D view
});
