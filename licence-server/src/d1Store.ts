// D1 (SQLite) storage for the SurgeSpace licence server.
import type { Feedback, Licence, LicenceRequest, Machine, Store, Trial } from '../../src/license/server/logic';
import type { Academic, University } from '../../src/license/server/academic';

/** The part of Cloudflare's D1 API used here (also implemented by the test adapter over node:sqlite). */
export interface D1Like {
  prepare(sql: string): { bind(...v: unknown[]): { first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { last_row_id: number } }> } };
}

export function d1Store(db: D1Like): Store {
  const q = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v);
  const insert = async (table: string, row: Record<string, unknown>) => {
    const k = Object.keys(row);
    const r = await q(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...k.map((x) => row[x])).run();
    return Number(r.meta.last_row_id);
  };
  const upsert = async (table: string, row: Record<string, unknown>) => {
    const k = Object.keys(row);
    await q(`INSERT OR REPLACE INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...k.map((x) => row[x])).run();
  };
  // the table knows two plans; an academic licence is kept as a personal one with its kind beside it
  type Row = Omit<Licence, 'plan'> & { plan: 'personal' | 'company'; kind: string };
  const out = (r: Row | null): Licence | null => { if (!r) return null; const { kind, ...l } = r; return { ...l, plan: kind === 'academic' ? 'academic' : l.plan }; };
  const into = <T extends { plan?: Licence['plan'] }>(l: T) => (l.plan === undefined ? l : { ...l, plan: l.plan === 'academic' ? 'personal' : l.plan, kind: l.plan === 'academic' ? 'academic' : '' });
  return {
    licences: async () => (await q('SELECT * FROM licences').all<Row>()).results.map((r) => out(r)!),
    licenceByCode: async (code) => out(await q('SELECT * FROM licences WHERE code = ?', code).first<Row>()),
    licenceById: async (id) => out(await q('SELECT * FROM licences WHERE id = ?', id).first<Row>()),
    addLicence: (l) => insert('licences', { ...into(l) }),
    updateLicence: async (id, p0) => {
      const p = into(p0), k = Object.keys(p).filter((x) => ['name', 'email', 'plan', 'kind', 'seats', 'paid_until', 'status'].includes(x));
      if (k.length) await q(`UPDATE licences SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`, ...k.map((x) => (p as Record<string, unknown>)[x]), id).run();
    },
    machines: async (id) => (await q('SELECT * FROM machines WHERE licence_id = ?', id).all<Machine>()).results,
    machineLicences: async (m) => (await q('SELECT * FROM machines WHERE machine = ?', m).all<Machine>()).results,
    putMachine: (m) => upsert('machines', { ...m }),
    freeMachines: async (id) => { await q('DELETE FROM machines WHERE licence_id = ?', id).run(); },
    trial: (hash) => q('SELECT * FROM trials WHERE hash = ?', hash).first<Trial>(),
    trials: async () => (await q('SELECT * FROM trials').all<Trial>()).results,
    putTrial: (t) => upsert('trials', { ...t }),
    addRequest: (r) => insert('requests', { ...r }),
    requests: async () => (await q('SELECT * FROM requests').all<LicenceRequest>()).results,
    addFeedback: (f) => insert('feedback', { ...f }),
    dropMachine: async (id, machine) => { await q('DELETE FROM machines WHERE licence_id = ? AND machine = ?', id, machine).run(); },
    academic: (email) => q('SELECT * FROM academics WHERE email = ?', email).first<Academic>(),
    academics: async () => (await q('SELECT * FROM academics').all<Academic>()).results,
    putAcademic: (a) => upsert('academics', { ...a }),
    universities: async () => (await q('SELECT * FROM universities').all<University>()).results,
    putUniversity: (u) => upsert('universities', { ...u }),
    dropUniversity: async (x) => { await q('DELETE FROM universities WHERE domain = ?', x).run(); },
    bump: async (key, day) => {
      const r = await q('INSERT INTO counts (key, day, n) VALUES (?, ?, 1) ON CONFLICT (key, day) DO UPDATE SET n = n + 1 RETURNING n', key, day).first<{ n: number }>();
      if (r?.n === 1) await q('DELETE FROM counts WHERE day < ?', day).run();
      return r?.n ?? 1;
    },
    feedback: async () => (await q('SELECT * FROM feedback').all<Feedback>()).results,
  };
}
