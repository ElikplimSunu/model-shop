// What the assistants of other websites can have drawn here (public/bridge/bridge-actions.js). It runs in the browser of whoever asked, in a frame
// of this site that has no page and sees nothing of what somebody does here. tools/build_bridge.mjs puts it into one file for the static copy.
import { describe, levelFacts } from './agent.ts';
import { extents } from './building.ts';
import { drawnFor, type Plan } from './drawn.ts';
import { planLink } from './link.ts';

/** The building out of these rooms, measured, and a link that opens it here. Or why not, as on the page. */
export function draw(asked: Plan, home: string) {
  const { b, issues, notes, plan } = drawnFor(asked);
  if (!b) return { ok: false as const, reason: issues.join(' ') };
  const e = extents(b), { furniture, rooms_to_check } = describe(b, { roof: true, floors: b.levels.length }, { sample: null, fromDrawing: false, issues: [] }) as { furniture?: object; rooms_to_check?: object };
  return {
    ok: true as const, name: b.name,
    outside_m: { width: +e.width.toFixed(2), depth: +e.depth.toFixed(2), height: +(e.height - e.ground).toFixed(2) },
    floors: levelFacts(b), ...(furniture && { furniture }), ...(rooms_to_check && { rooms_to_check }), assumed: notes,
    link: planLink(plan, home), the_link: 'It opens this building on Model Shop, in 3D and at true size, to walk through, measure and download. The rooms are in the link itself; nothing is kept on a server. Give it to the visitor whole.',
  };
}
