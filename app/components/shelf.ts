// The .glb files that this browser keeps between visits: those that stand in a building (Models.tsx), the objects somebody made (app/workshop.tsx), and the painted
// pictures of rooms (Look.tsx).
// A browser that keeps nothing, such as a private window, still has them until the page is left.
type Store = 'models' | 'objects' | 'looks';

const shelf = (store: Store, mode: IDBTransactionMode) => new Promise<IDBObjectStore>((ok, no) => {
  const ask = indexedDB.open('model-shop', 3);
  ask.onupgradeneeded = () => { for (const s of ['models', 'objects', 'looks']) if (!ask.result.objectStoreNames.contains(s)) ask.result.createObjectStore(s); };
  ask.onsuccess = () => { ask.result.onversionchange = () => ask.result.close(); ok(ask.result.transaction(store, mode).objectStore(store)); };
  ask.onerror = ask.onblocked = () => no(ask.error);
});
const answer = <T,>(ask: IDBRequest<T>) => new Promise<T>((ok, no) => { ask.onsuccess = () => ok(ask.result); ask.onerror = () => no(ask.error); });

/** False when this browser would not keep it: a private window, or no space left. */
export const keep = async (store: Store, id: string | number, what: unknown) => { try { await answer((await shelf(store, 'readwrite')).put(what, id)); return true; } catch { return false; } };
export const find = async <T,>(store: Store, id: string | number) => { try { return await answer<T | undefined>((await shelf(store, 'readonly')).get(id)); } catch { return undefined; } };
export const all = async <T,>(store: Store) => { try { return await answer<T[]>((await shelf(store, 'readonly')).getAll()); } catch { return []; } };
export const drop = async (store: Store, id: string | number) => { try { await answer((await shelf(store, 'readwrite')).delete(id)); } catch { /* it was not there */ } };
