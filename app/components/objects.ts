import type { Fixture } from '@/lib/building';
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
/** An object from the Objects page as a thing to put down. `metres`: how many metres one unit of its file is, when somebody has said so. */
export async function bringRun(run: Run, metres?: number): Promise<Fixture> {
  const file = await fileOf(run);
  return bringIn(metres ? await scaled(file, metres) : file, calledOf(run));
}
