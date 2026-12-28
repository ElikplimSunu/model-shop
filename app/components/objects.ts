import type { Fixture } from '@/lib/building';
import { CATALOG } from '@/lib/furnish';
import { scaled, sized } from '@/lib/glb';
import type { Run } from '../workshop';
import { bringIn, sizeIn } from './Models';

const fileOf = (run: Run) => fetch(run.url).then((r) => r.blob());
/** What an object is called: "chair.jpg" is a chair. */
export const calledOf = (run: Run) => (run.sample ? 'Mug' : run.label.replace(/\.(glb|jpe?g|png|webp)$/i, '').trim() || 'Object');

/** Whether anybody knows how big an object really is, and how high its file says it is if not. A model that was made from a photo has a shape and no size. */
export async function heightless(run: Run): Promise<number | null> {
  if (run.metres) return null;
  const file = await fileOf(run);
  return (await sized(file)) ? null : (await sizeIn(file))[2];
}
/** The objects under names that tell each from the furniture in the list, as the assistant is told of them: a photo of a chair is "chair (own)". Of two with one name, the newest. */
export function byName(runs: Run[]) {
  const all = new Map<string, Run>(), taken = new Set(CATALOG.map((c) => c.name.toLowerCase()));
  for (const r of runs) { const name = calledOf(r).slice(0, 50), key = taken.has(name.toLowerCase()) ? `${name} (own)` : name; if (![...all.keys()].some((k) => k.toLowerCase() === key.toLowerCase())) all.set(key, r); }
  return all;
}
/**
 * The same as somebody asks for it in words, with the height that they gave, if any: that counts on the Objects page too, by `keep`.
 * An object that nobody has given a size is not guessed at: the answer says what to ask.
 */
export async function bringAsked(run: Run, high: number | undefined, keep: (id: number, metres: number) => void): Promise<Fixture | string> {
  if (high === undefined) return (await heightless(run)) ? `Nobody has said yet how high "${calledOf(run)}" really is. Ask the visitor, then call this again with height_m.` : bringRun(run, run.metres);
  const metres = high / (await sizeIn(await fileOf(run)))[2];
  keep(run.id, metres);
  return bringRun(run, metres);
}
/** An object from the Objects page as a thing to put down. `metres`: how many metres one unit of its file is, when somebody has said so. */
export async function bringRun(run: Run, metres?: number): Promise<Fixture> {
  const file = await fileOf(run);
  return bringIn(metres ? await scaled(file, metres) : file, calledOf(run));
}
