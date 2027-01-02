import type { Building } from '@/lib/building';
import type { Plan } from '@/lib/drawn';
import type { Extra, Kind } from '@/lib/ifc';
import type { Rule } from '@/lib/rooms';
import type { Spot } from '@/lib/walk';
import type { Held } from './components/Captures';
import type { Other } from './components/Changes';
import type { Older } from './components/DrawingUpload';
import type { Here } from './components/ReadHere';
import type { Scan } from './components/ScanCheck';

/** What the assistant may change of it, and take back. */
export type Shown = { pick: number; view: string; text: string; good: Building; roof: boolean; hidden: number };
/** What the Buildings page has open. */
export type Open = Shown & {
  rule: Rule; side: 'rooms' | 'check' | 'changes' | 'files' | 'numbers'; past: { text: string; good: Building }[];
  saved: string; mayKeep: boolean; old: Older | null; without: Extra[]; schema: Kind; other: Other | null; scan: Scan | null; held: Held[]; model: boolean; here: Record<string, Here>;
};

/**
 * What stays for as long as this tab is open and is not loaded anew. A page of the app is put away when another one is opened, and with it all it holds:
 * whoever goes to Objects for a chair has to find their building as they left it. `undo`: what the assistant replaced, newest last. `read`: the drawing that the upload panel handed over last. `stood`: where somebody walked, in which building. `said`: the rooms that the assistant drew last or that a link held, what came of them, and what was assumed.
 */
export const tab: { open: Open | null; undo: Shown[]; read: string; stood: (Spot & { look: number; in: string }) | null; said: { text: string; ask: Plan; notes: string[] } | null } = { open: null, undo: [], read: '', stood: null, said: null };
/** A deleted drawing is not opened again, and undo cannot bring it back. */
export const forget = (drawing: string) => { tab.undo = tab.undo.filter((u) => !u.view.endsWith(drawing)); if (tab.open?.view.endsWith(drawing)) tab.open = null; };
