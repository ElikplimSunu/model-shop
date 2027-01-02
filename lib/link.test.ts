// @vitest-environment node
// A building goes into an address and comes out of it as it was, and a broken address says so. No browser needed.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SAMPLES, type Building } from './building';
import { drawn, type Plan } from './drawn';
import { fromLink, linkTo, planLink } from './link';

const home = 'https://shop.example/model-shop/', hash = (link = '') => link.slice(link.indexOf('#'));
const clinic = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8')) as Building;

it('carries every sample there and back, number by number', async () => {
  for (const b of SAMPLES) {
    const { link, note } = await linkTo(b, home);
    expect(link).toMatch(/^https:\/\/shop\.example\/model-shop\/#b=[\w-]+$/);
    expect(note).toBeUndefined();
    expect((await fromLink(hash(link)))?.b).toEqual(b);
  }
  const { b } = drawn({ name: 'Flat', floors: [{ rooms: [{ name: 'Living room', x: 0, y: 0, width: 5, depth: 4 }, { name: 'Bedroom', x: 5, y: 0, width: 4, depth: 4 }] }] });
  expect((await linkTo(b!, home)).link!.length).toBeLessThan(1500); // short enough for any message
});

it('takes what one sees of a drawing, and leaves out where it was read, by whom it was accepted, and objects that are on one computer', async () => {
  const own = { ...clinic, accepted: { by: 'Ama Boateng', on: '2027-01-02', app: '1', version: 'x' }, levels: clinic.levels.map((lv) => ({ ...lv, fixtures: [...(lv.fixtures ?? []), { kind: 'model', at: [3, 3] as [number, number], size: [0.1, 0.1] as [number, number], h: 0.1, name: 'My mug', file: 'f'.repeat(64) }] })) };
  const { link, note } = await linkTo(own, home), back = (await fromLink(hash(link)))!.b!, said = JSON.stringify(back);
  expect(note).toBe('The 2 objects of your own stay on this computer.');
  for (const word of ['Ama', 'sheet', 'source', 'accepted', 'maybe', 'My mug', '"sure"']) expect(said).not.toContain(word);
  expect(back.levels.map((lv) => [lv.outline, lv.walls?.length, lv.openings?.length, lv.rooms])).toEqual(clinic.levels.map((lv) => [lv.outline, lv.walls?.length, lv.openings?.length, lv.rooms]));
});

it('says so when a link is cut off, holds no building, unfolds without end, or would be too long', async () => {
  expect(await fromLink('')).toBeNull();
  expect(await fromLink('#rooms')).toBeNull();
  const whole = hash((await linkTo(SAMPLES[1], home)).link);
  for (const bad of [whole.slice(0, -40), '#b=', '#b=hello', '#b=%%%']) expect((await fromLink(bad))!.reason).toMatch(/not whole/);
  const pack = async (text: string) => `#b=${Buffer.from(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()).toString('base64url')}`;
  expect((await fromLink(await pack(JSON.stringify({ ...SAMPLES[0], wallThickness: 0 }))))!.reason).toMatch(/not one that can be built\. .*wallThickness/);
  expect((await fromLink(await pack(' '.repeat(5_000_000))))!.reason).toMatch(/not whole/);
  const lv = SAMPLES[0].levels[0], big = { ...SAMPLES[0], levels: [{ ...lv, rooms: Array.from({ length: 4000 }, (_, i) => ({ name: `Room ${(i * 7919) % 10007}`, at: [1 + Math.sin(i), 2 + Math.cos(i * i)] as [number, number] })) }] };
  expect(await linkTo(big, home)).toEqual({ reason: expect.stringMatching(/too large for a link.*\.json/) });
});

it('holds a plan in words that can be read, and draws the same building from it', async () => {
  const plan: Plan = { name: "Ama's flat (2nd)", roof: 'hip', empty: true, floors: [
    { rooms: [{ name: 'Living room', width: 5, depth: 4 }, { name: 'Kitchen', width: 3, depth: 4, windows: 2 }, { name: 'Bad & WC', width: 2, depth: 2.5 }, { name: 'Bedroom 1', width: 4, depth: 3.5 }], doors: [{ from: 'Kitchen', to: 'Living room', open: true }, { from: 'outside', to: 'Hall' }] },
    { name: 'Attic', height: 2.4, rooms: [{ name: 'Studio', width: 6, depth: 4 }, { name: 'Shower', width: 2, depth: 2 }] },
  ] }, link = planLink(plan, home), got = (await fromLink(hash(link)))!;
  expect(link).toBe('https://shop.example/model-shop/#draw=Ama%27s+flat+%282nd%29;roof:hip;empty:yes/Living+room,5,4;Kitchen,3,4,,,2;Bad+%26+WC,2,2.5;Bedroom+1,4,3.5;open:Kitchen,Living+room;door:outside,Hall/floor:Attic;height:2.4;Studio,6,4;Shower,2,2');
  expect(got.ask).toEqual(plan);
  expect(got.b).toEqual(drawn(plan).b);
  const placed: Plan = { name: 'Two', floors: [{ rooms: [{ name: 'A', x: 0, y: -2, width: 3, depth: 4 }, { name: 'B', x: 3, y: -2, width: 3, depth: 4 }] }] };
  expect((await fromLink(hash(planLink(placed, home))))!.ask).toEqual(placed);
  for (const bad of ['#draw=', '#draw=Flat', '#draw=Flat/', '#draw=%E0%A4%A/A,3,3', '#draw=x/door:A,B']) expect((await fromLink(bad))!.reason).toMatch(/not whole/);
  for (const bad of ['#draw=Flat/Kitchen', '#draw=Flat/Kitchen,3,x', '#draw=Flat/A,3,3,0,0;B,3,3,1,1']) expect((await fromLink(bad))!.reason).toMatch(/do not make a building\. ./);
});
