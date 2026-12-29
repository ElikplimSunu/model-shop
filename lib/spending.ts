// What each person who signs in may spend on AI readings and the GPU in 30 days, and what they have. An administrator sets it on
// the page People and roles. It is counted in the same file as the access keys (lib/keys.ts), and a drawing counts for whoever sent it in.
// Without sign-in there is nobody to count, and each reading has only its own cap.
import { existsSync, writeFileSync } from 'node:fs';
import { at, byOf, statusOf } from './drawings';
import { PERSON, recount, settle, spent, used } from './keys';
import { people, type Me } from './people';

const MOST = 15, SORT = 4; // dollars: for a whole drawing, as before; for finding its floor plans, before anyone knows how many floors there are
/** What a GPU job counts for, in dollars. They run for minutes on a machine paid by the second, so this is a round amount and not a measurement. */
export const JOB = { trellis2: 0.2, high: 0.4, trellis1: 0.1, hunyuan: 0.2, zimage: 0.15, look: 0.03 };

const payer = (id: string) => `${PERSON}${id}`;
const money = (n: number) => `$${n.toFixed(2)}`;
/** The most someone may spend in 30 days, or null for no limit. */
const limitOf = (id: string) => people()[id]?.dollars ?? null;
/** What someone spent in the last 30 days, with what is still being read counted for all it may cost. */
export const spentBy = (id: string) => spent(payer(id));
/** What they have left, or null without a limit. */
export const leftOf = (id: string) => { const most = limitOf(id); return most === null ? null : Math.max(0, +(most - spentBy(id)).toFixed(2)); };

/** Why this would go past what someone may spend, or null. `but` is a drawing that is about to be counted again. */
function over(id: string, needs: number, but?: string): string | null {
  const most = limitOf(id);
  if (most === null) return null;
  const has = Math.max(0, most - spent(payer(id), but));
  return has > 0 && needs <= has + 1e-6 ? null : `${has < 0.005 ? 'Nothing is' : `${money(has)} is`} left of the ${money(most)} that ${id} may spend in 30 days, and this needs about ${money(needs)}. An administrator can change that under People and roles.`;
}
/** The most one drawing may still cost: what it is likely to need with room to spare, and never more than is left. */
function cap(id: string, had: number, needs: number, but?: string) {
  const most = limitOf(id);
  return +(most === null ? MOST : Math.min(MOST, had + needs, had + Math.max(0, most - spent(payer(id), but) - had))).toFixed(3);
}

/** Before a drawing is sent to an AI: who pays, or why not. Finding the floor plans costs cents, so anyone with money left may begin. */
export function begin(me: Me): { key: string; name: string; dollars: number } | { error: string } | undefined {
  if (me.local) return undefined;
  const wrong = over(me.id, 0.1);
  return wrong ? { error: `${wrong} A reading with no AI is free.` } : { key: payer(me.id), name: me.name, dollars: cap(me.id, 0, SORT) };
}
export const begun = (by: { key: string; dollars: number }, drawing: string) => used({ hash: by.key }, drawing, by.dollars);

/** Before more of a drawing is read: allow it what those floors need, or say why not. `floors` null sorts its pages (again). */
export function more(me: Me, drawing: string, floors: number | null): string | null {
  const s = statusOf(drawing)!, old = byOf(drawing);
  if (me.local || s.lines || (old && !old.key.startsWith(PERSON))) return null; // free, or on an access key, which has a limit of its own
  const id = old ? old.key.slice(PERSON.length) : me.id, had = Number(s.cost ?? 0), all = (s.floors as unknown[] | undefined)?.length || 1;
  const needs = floors === null ? 0.1 : (Number(s.estimate ?? 0) * floors) / all, wrong = over(id, had + needs, drawing); // what it has cost is money spent as well
  if (wrong) return `${wrong}${floors && floors > 1 ? ' Fewer floors cost less.' : ''}`;
  allow(drawing, { key: payer(id), name: old?.name ?? me.name, dollars: cap(id, had, floors === null ? SORT : needs * 2 + SORT, drawing) });
  return null;
}
function allow(drawing: string, by: { key: string; name: string; dollars: number }) {
  writeFileSync(at(drawing, 'by.json'), JSON.stringify(by));
  recount({ hash: by.key }, drawing, by.dollars);
}

/** Before a reading is stopped or deleted: one that was not at work counts for what it cost. One stopped half way counts for all it was allowed, since what was under way is not known. */
export function close(drawing: string) {
  const s = statusOf(drawing), by = byOf(drawing);
  if (!s || !by?.dollars) return;
  const asks = s.stage === 'confirm' && !existsSync(at(drawing, 'go.json'));
  if (s.done && /^(Cancelled\.|The reader stopped)/.test(s.error ?? '')) return settle(drawing, by.dollars);
  if (!s.done && s.stage !== 'queued' && !asks) return settle(drawing, by.dollars);
  if (!s.done && by.key.startsWith(PERSON)) allow(drawing, { ...by, dollars: Number(s.cost ?? 0) }); // it will say "Cancelled.", which counts for all it is allowed
  settle(drawing, Number(s.cost ?? 0));
}

/** Before a GPU job: count it, or say why not. */
export function job(me: Me, what: keyof typeof JOB): string | null {
  if (me.local) return null;
  const wrong = over(me.id, JOB[what]);
  if (!wrong) used({ hash: payer(me.id) }, `gpu ${what}`, JOB[what], JOB[what]);
  return wrong;
}
