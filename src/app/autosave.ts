// The last session, kept on this device. Small projects lie in the browser's own small store; one that does not fit there (drawings under
// the model, many cases) goes to the large one, and the small store keeps a light copy for the start page.
const KEY = 'surgespace.autosave', WHERE = 'surgespace.autosave.where', DB = 'surgespace-autosave', STORE = 's';
const db = () => new Promise<IDBDatabase | null>((ok) => { try { if (typeof indexedDB === 'undefined') return ok(null); const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); } catch { ok(null); } });
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };

/** Says whether the project was kept. `light` gives the project without its heavy parts. */
export async function keepSession(full: string, light: () => string): Promise<boolean> {
  if (full.length < 4_000_000 && put(KEY, full)) { put(WHERE, 'small'); return true; }
  const d = await db(); if (!d) return false;
  const kept = await new Promise<boolean>((ok) => { try { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(full, 'last'); t.oncomplete = () => ok(true); t.onerror = () => ok(false); t.onabort = () => ok(false); } catch { ok(false); } }); d.close(); if (!kept) return false;
  const l = light(); if (l.length > 4_000_000 || !put(KEY, l)) { try { localStorage.removeItem(KEY); } catch { /* storage blocked */ } } put(WHERE, 'large'); return true;
}
export async function lastSessionText(): Promise<string | null> {
  let where: string | null = null, small: string | null = null; try { where = localStorage.getItem(WHERE); small = localStorage.getItem(KEY); } catch { return null; }
  if (where !== 'large') return small; const d = await db(); if (!d) return small;
  return new Promise((ok) => { try { const q = d.transaction(STORE, 'readonly').objectStore(STORE).get('last'); q.onsuccess = () => ok((q.result as string | undefined) ?? small); q.onerror = () => ok(small); } catch { ok(small); } });
}
