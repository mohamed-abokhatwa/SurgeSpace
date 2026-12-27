// In-memory store for tests and the preview's demo mode (optionally saved, e.g. to browser storage).
import type { Feedback, Licence, LicenceRequest, Machine, Store, Trial } from './logic';
import type { Academic, University } from './academic';

export interface MemoryData { licences: Licence[]; machines: Machine[]; trials: Trial[]; requests: LicenceRequest[]; feedback: Feedback[]; academics?: Academic[]; universities?: University[]; counts?: Record<string, number> }
export const emptyData = (): MemoryData => ({ licences: [], machines: [], trials: [], requests: [], feedback: [] });

export function memoryStore(d: MemoryData = emptyData(), save: (d: MemoryData) => void = () => {}): Store {
  const done = async () => save(d);
  const nextId = (a: { id: number }[]) => a.reduce((m, x) => Math.max(m, x.id), 0) + 1;
  return {
    licences: async () => d.licences.map((l) => ({ ...l })),
    licenceByCode: async (code) => d.licences.find((l) => l.code === code) ?? null,
    licenceById: async (id) => d.licences.find((l) => l.id === id) ?? null,
    addLicence: async (l) => { const id = nextId(d.licences); d.licences.push({ ...l, id }); await done(); return id; },
    updateLicence: async (id, p) => { const l = d.licences.find((x) => x.id === id); if (l) Object.assign(l, p); await done(); },
    machines: async (id) => d.machines.filter((m) => m.licence_id === id).map((m) => ({ ...m })),
    machineLicences: async (machine) => d.machines.filter((m) => m.machine === machine),
    putMachine: async (m) => { d.machines = [...d.machines.filter((x) => !(x.licence_id === m.licence_id && x.machine === m.machine)), m]; await done(); },
    freeMachines: async (id) => { d.machines = d.machines.filter((m) => m.licence_id !== id); await done(); },
    trial: async (hash) => d.trials.find((t) => t.hash === hash) ?? null,
    trials: async () => d.trials.map((t) => ({ ...t })),
    putTrial: async (t) => { d.trials = [...d.trials.filter((x) => x.hash !== t.hash), t]; await done(); },
    addRequest: async (r) => { const id = nextId(d.requests); d.requests.push({ ...r, id }); await done(); return id; },
    requests: async () => d.requests.map((r) => ({ ...r })),
    addFeedback: async (f) => { const id = nextId(d.feedback); d.feedback.push({ ...f, id }); await done(); return id; },
    dropMachine: async (id, machine) => { d.machines = d.machines.filter((m) => m.licence_id !== id || m.machine !== machine); await done(); },
    academic: async (email) => { const a = (d.academics ?? []).find((x) => x.email === email); return a ? { ...a } : null; },
    academics: async () => (d.academics ?? []).map((a) => ({ ...a })),
    putAcademic: async (a) => { d.academics = [...(d.academics ?? []).filter((x) => x.email !== a.email), { ...a }]; await done(); },
    universities: async () => (d.universities ?? []).map((u) => ({ ...u })),
    putUniversity: async (u) => { d.universities = [...(d.universities ?? []).filter((x) => x.domain !== u.domain), u]; await done(); },
    dropUniversity: async (x) => { d.universities = (d.universities ?? []).filter((u) => u.domain !== x); await done(); },
    bump: async (key, day) => { const k = `${day} ${key}`, c = Object.fromEntries(Object.entries(d.counts ?? {}).filter(([q]) => q.startsWith(day))); c[k] = (c[k] ?? 0) + 1; d.counts = c; await done(); return c[k]; },
    feedback: async () => d.feedback.map((f) => ({ ...f })),
  };
}
