// When to ask a student or teacher how it is going: once after the fifth run, and once after each renewal. Kept on this
// computer only; nothing is sent until the form is.
const K = 'surgespace.ask', RUNS = 5;
interface Ask { runs: number; first?: boolean; renewed?: boolean }
let mem: Ask | null = null; const subs = new Set<() => void>();
const read = (): Ask => { if (!mem) { try { mem = JSON.parse(localStorage.getItem(K) ?? '') as Ask; } catch { mem = { runs: 0 }; } } return mem!; };
const write = (a: Ask) => { mem = a; try { localStorage.setItem(K, JSON.stringify(a)); } catch { /* asked again next time */ } subs.forEach((f) => f()); };
export const subscribeAsk = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const askNow = (): '' | 'first' | 'renewed' => { const a = read(); return a.renewed ? 'renewed' : a.runs >= RUNS && !a.first ? 'first' : ''; };
/** One more run by somebody with an academic licence. */
export const countRun = () => { const a = read(); if (a.runs < RUNS) write({ ...a, runs: a.runs + 1 }); };
export const askAfterRenewal = () => write({ ...read(), renewed: true });
/** Answered or put away: either way it is not asked again. */
export const answered = () => write({ ...read(), first: read().first || read().runs >= RUNS, renewed: false });
