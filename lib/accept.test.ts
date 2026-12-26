import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { accept, report, standing, tally, versionOf } from './accept.ts';
import { pretty, wallsOf, type Building } from './building.ts';
import { accept as keep, moveWall, remove } from './edit.ts';

const read = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8')) as Building;

test('one changed wall withdraws the acceptance, and undoing the change restores it', () => {
  const ok = accept(read, ' Ama Mensah ', '0.1.0', new Date(2026, 11, 26));
  expect(standing(ok)).toMatchObject({ by: 'Ama Mensah', on: '2026-12-26' });
  expect(standing(JSON.parse(pretty(ok)))).toBeTruthy(); // through the numbers box, a file, the server
  const i = ok.levels[0].outline.length, w = wallsOf(ok.levels[0])[i];
  const moved = moveWall(ok, { level: 0, kind: 'wall', i }, [w.from[0] + 0.01, w.from[1]], [w.to[0] + 0.01, w.to[1]]);
  for (const later of [moved, remove(ok, { level: 0, kind: 'opening', i: 0 }), keep(ok, { level: 1, kind: 'wall', i }), { ...ok, name: 'Another' }]) {
    expect(standing(later)).toBeNull();
    expect(report(later)).toContain('Not accepted as it is now');
  }
  expect(standing({ ...moved, levels: ok.levels })).toBeTruthy();
  expect(standing(accept(moved, 'Ama Mensah', '0.1.0'))).toBeTruthy();
  expect(versionOf(ok)).toBe(versionOf(read));
});

test('the report counts every part once, names who accepted it, and gives no accuracy', () => {
  const b = accept(keep(read, { level: 0, kind: 'opening', i: 0 }), '<b>Ama</b> & co', '0.1.0');
  b.levels.forEach((lv) => {
    const rows = tally(lv);
    expect(rows.reduce((n, r) => n + r.all, 0)).toBe(wallsOf(lv).length + lv.openings!.length);
    rows.forEach((r) => expect(r.checked + r.you + r.sure + r.open + r.tag).toBe(r.all));
  });
  const page = report(b);
  expect(page).toContain('Accepted by &#60;b&#62;Ama&#60;/b&#62; &#38; co');
  expect(page).toContain(read.source!.file);
  expect(page).toContain('not measured for this drawing');
  expect(page.replace(/<style>[^]*<\/style>/, '')).not.toMatch(/\d\s?%|accuracy of|\d+ (?:per cent|percent)/i);
  expect(report(read)).toContain('Not accepted by anyone yet');
  const unsure = structuredClone(read);
  unsure.levels[0].openings![0].sure = false;
  expect(report(unsure)).toContain('1 is still in doubt.</p><ul><li>GROUND FLOOR PLAN: ');
});
