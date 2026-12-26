// Direct solution of the steady-state equations: a sparse LDLᵀ factorisation with a minimum-degree order.
// The order and the fill pattern depend only on how the network is connected, so they are worked out once and
// used again for every iteration, every hour of a day and every trial of a design.

export interface Pattern {
  n: number;
  /** Elimination order (perm[k] = node eliminated k-th) and its inverse (−1 for the nodes left out). */
  perm: Int32Array;
  inv: Int32Array;
  /** Column pointers and row numbers of L (strictly below the diagonal, rows in ascending order). */
  lp: Int32Array;
  li: Int32Array;
  /** For each link: where it adds into L (−1 when an end is left out or both ends are the same). */
  at: Int32Array;
}

const cache: { sig: Int32Array; pat: Pattern }[] = [];

const same = (a: Int32Array, b: Int32Array) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

/** The order and fill for a network of n nodes, links (i, j), and the nodes whose head is not known. */
export function patternOf(n: number, li: ArrayLike<number>, lj: ArrayLike<number>, free: ArrayLike<boolean>): Pattern {
  const m = li.length, sig = new Int32Array(1 + 2 * m + n);
  sig[0] = n; for (let k = 0; k < m; k++) { sig[1 + 2 * k] = li[k]; sig[2 + 2 * k] = lj[k]; } for (let i = 0; i < n; i++) sig[1 + 2 * m + i] = free[i] ? 1 : 0;
  const hit = cache.findIndex((c) => same(c.sig, sig));
  if (hit >= 0) { const c = cache[hit]; if (hit) { cache.splice(hit, 1); cache.unshift(c); } return c.pat; }
  const pat = analyse(n, li, lj, free);
  cache.unshift({ sig, pat }); if (cache.length > 6) cache.pop();
  return pat;
}

function analyse(n: number, li: ArrayLike<number>, lj: ArrayLike<number>, free: ArrayLike<boolean>): Pattern {
  const nb: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let k = 0; k < li.length; k++) { const i = li[k], j = lj[k]; if (i !== j && free[i] && free[j]) { nb[i].add(j); nb[j].add(i); } }
  let left = 0; for (let i = 0; i < n; i++) if (free[i]) left++;
  const perm = new Int32Array(left), inv = new Int32Array(n).fill(-1), cols: number[][] = [];
  // nodes by degree: always the one with the fewest neighbours next
  const bucket: Set<number>[] = []; const put = (i: number) => { (bucket[nb[i].size] ??= new Set()).add(i); };
  for (let i = 0; i < n; i++) if (free[i]) put(i);
  let low = 0;
  for (let k = 0; k < left; k++) {
    while (!bucket[low]?.size) low++;
    const v = bucket[low].values().next().value as number; bucket[low].delete(v);
    perm[k] = v; inv[v] = k; const ns = [...nb[v]]; cols.push(ns);
    for (const a of ns) { bucket[nb[a].size].delete(a); nb[a].delete(v); }
    for (let x = 0; x < ns.length; x++) for (let z = x + 1; z < ns.length; z++) { nb[ns[x]].add(ns[z]); nb[ns[z]].add(ns[x]); }
    for (const a of ns) put(a);
    nb[v].clear(); low = Math.max(0, low - 1);
  }
  const lp = new Int32Array(left + 1); for (let k = 0; k < left; k++) lp[k + 1] = lp[k] + cols[k].length;
  const rows = new Int32Array(lp[left]);
  for (let k = 0; k < left; k++) rows.set(Int32Array.from(cols[k], (v) => inv[v]).sort(), lp[k]);
  const find = (c: number, r: number) => { let a = lp[c], b = lp[c + 1] - 1; while (a <= b) { const h = (a + b) >> 1; if (rows[h] === r) return h; if (rows[h] < r) a = h + 1; else b = h - 1; } return -1; };
  const at = new Int32Array(li.length).fill(-1);
  for (let k = 0; k < li.length; k++) { const a = inv[li[k]], b = inv[lj[k]]; if (a >= 0 && b >= 0 && a !== b) at[k] = find(Math.min(a, b), Math.max(a, b)); }
  return { n: left, perm, inv, lp, li: rows, at };
}

/** Solves A·x = b in place, with A given by its diagonal and the couplings p of the links (A[i][j] = −p). Unknowns
 *  flagged in `held` keep x = 0. Returns false when the equations have no solution. */
export function solveLDL(s: Pattern, diag: Float64Array, p: ArrayLike<number>, li: ArrayLike<number>, lj: ArrayLike<number>, b: Float64Array, held?: ArrayLike<boolean>): boolean {
  const { n, perm, lp, li: row, at } = s, D = new Float64Array(n), L = new Float64Array(row.length), x = new Float64Array(n);
  for (let k = 0; k < n; k++) { const v = perm[k], h = held?.[v]; D[k] = h ? 1 : diag[v]; x[k] = h ? 0 : b[v]; }
  for (let k = 0; k < at.length; k++) if (at[k] >= 0 && !(held && (held[li[k]] || held[lj[k]]))) L[at[k]] -= p[k];
  // right-looking: each column updates the ones after it; the rows of a column are a subset of the later columns' rows
  const pos = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    const d = D[k]; if (!(d > 0)) { D[k] = 0; for (let a = lp[k]; a < lp[k + 1]; a++) L[a] = 0; continue; }
    const a0 = lp[k], a1 = lp[k + 1];
    for (let a = a0; a < a1; a++) {
      const v = L[a]; if (v === 0) continue; const j = row[a], f = v / d;
      D[j] -= f * v;
      if (a + 1 < a1) { for (let c = lp[j]; c < lp[j + 1]; c++) pos[row[c]] = c; for (let c = a + 1; c < a1; c++) L[pos[row[c]]] -= f * L[c]; }
    }
    for (let a = a0; a < a1; a++) L[a] /= d;
  }
  let ok = true;
  for (let k = 0; k < n; k++) { const v = x[k]; if (v !== 0) for (let a = lp[k]; a < lp[k + 1]; a++) x[row[a]] -= L[a] * v; }
  for (let k = n - 1; k >= 0; k--) { let v = D[k] > 0 ? x[k] / D[k] : ((ok = false), 0); for (let a = lp[k]; a < lp[k + 1]; a++) v -= L[a] * x[row[a]]; x[k] = v; }
  for (let k = 0; k < n; k++) b[perm[k]] = x[k];
  return ok;
}
