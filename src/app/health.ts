import { activeNet } from '../engine/active';
import { tankProblems } from '../engine/tanks';
import { dutyIndex, estimateInertia } from '../engine/hydraulics';
// Model Health Check: finds problems before a run (broken links, missing data, implausible values), with the
// element each one concerns so the user can jump to it.
import { allEvents, barometricHead, type Network } from '../engine/types';
import type { ElRef } from './edit';
import { joinTank, pipeLengthFromDrawing } from './edit';
import { assumptions } from './guess';
import { endAtHighPoint, highEndText, type HighEnd } from './partFull';
import { FRICTION } from './friction';
import { typedStart } from '../engine/typed';

/** A problem found in the model; `fix` (when given) is the usual correction, applied as one undo step. */
export interface Issue { level: 'error' | 'warn' | 'info'; title: string; detail?: string; ref?: ElRef; fix?: { label: string; apply: (n: Network) => Network } }
const mapPipe = (id: string, f: (p: Network['pipes'][number]) => Network['pipes'][number]) => (n: Network): Network => ({ ...n, pipes: n.pipes.map((p) => (p.id === id ? f(p) : p)) });
const mapNode = (id: string, f: (p: Network['nodes'][number]) => Network['nodes'][number]) => (n: Network): Network => ({ ...n, nodes: n.nodes.map((p) => (p.id === id ? f(p) : p)) });

/** Height of the site above the sea, from the pipe levels, when they are clearly heights (over 150 m); null otherwise. */
export function siteLevel(net: Network): number | null {
  const z = net.nodes.filter((n) => n.kind === 'junction').map((n) => n.elev).sort((a, b) => a - b), m = z[z.length >> 1];
  return m !== undefined && m >= 150 && m < 5000 ? Math.round(m / 10) * 10 : null;
}

const seenHigh = new WeakMap<Network, HighEnd | null>();
const highEnd = (n: Network) => { if (!seenHigh.has(n)) seenHigh.set(n, endAtHighPoint(n)); return seenHigh.get(n) ?? null; };

export function healthCheck(whole: Network): Issue[] {
  const net = activeNet(whole);
  const out: Issue[] = [];
  const nodeIds = new Map<string, number>();
  net.nodes.forEach((n) => nodeIds.set(n.id, (nodeIds.get(n.id) ?? 0) + 1));
  const linkIds = new Map<string, number>();
  [...net.pipes, ...net.pumps, ...net.valves].forEach((l) => linkIds.set(l.id, (linkIds.get(l.id) ?? 0) + 1));
  nodeIds.forEach((c, id) => c > 1 && out.push({ level: 'error', title: `Duplicate node id ${id}`, detail: `${c} nodes share this id.`, ref: { type: 'node', id } }));
  linkIds.forEach((c, id) => c > 1 && out.push({ level: 'error', title: `Duplicate link id ${id}`, detail: `${c} pipes, pumps or valves share this id.` }));

  if (!net.nodes.some((n) => n.kind === 'reservoir')) out.push({ level: 'error', title: 'No reservoir or tank', detail: 'Add at least one reservoir, sump or tank to set the heads.' });
  const site = siteLevel(net);
  if (site && net.settings.siteElevation === undefined) out.push({ level: 'info', title: `The site looks to be about ${site} m above sea level`, detail: `Atmospheric pressure there is ${barometricHead(site).toFixed(1)} m of water, not 10.3 m: the water boils sooner and trapped air is smaller. Set the site level, or ignore this when your levels use a local datum.`, fix: { label: `Set the site at ${site} m`, apply: (n) => ({ ...n, settings: { ...n.settings, siteElevation: site } }) } });
  if (!net.pipes.length) out.push({ level: 'error', title: 'No pipes', detail: 'Draw at least one pipe.' });

  const degree = new Map<string, number>();
  const links: { id: string; from: string; to: string; type: ElRef['type'] }[] = [
    ...net.pipes.map((p) => ({ id: p.id, from: p.from, to: p.to, type: 'pipe' as const })),
    ...net.pumps.map((p) => ({ id: p.id, from: p.from, to: p.to, type: 'pump' as const })),
    ...net.valves.map((v) => ({ id: v.id, from: v.from, to: v.to, type: 'valve' as const })),
  ];
  for (const l of links) {
    for (const end of [l.from, l.to]) {
      if (!nodeIds.has(end)) out.push({ level: 'error', title: `${l.id} refers to a missing node ${end || '(blank)'}`, ref: { type: l.type, id: l.id } });
      degree.set(end, (degree.get(end) ?? 0) + 1);
    }
    if (l.from === l.to) out.push({ level: 'error', title: `${l.id} starts and ends at the same node`, ref: { type: l.type, id: l.id } });
  }
  for (const n of net.nodes) if (!degree.get(n.id)) out.push({ level: 'warn', title: `Node ${n.id} is not connected`, detail: 'It is ignored by the solver; connect it or delete it.', ref: { type: 'node', id: n.id }, ...(joinTank(net, n.id) ? { fix: { label: `Join it to ${joinTank(net, n.id)!.at}`, apply: (m: Network) => joinTank(m, n.id)?.net ?? m } } : {}), fix: { label: 'Delete it', apply: (m) => ({ ...m, nodes: m.nodes.filter((x) => x.id !== n.id) }) } });

  // islands without a source
  const adj = new Map<string, string[]>();
  links.forEach((l) => { adj.set(l.from, [...(adj.get(l.from) ?? []), l.to]); adj.set(l.to, [...(adj.get(l.to) ?? []), l.from]); });
  const seen = new Set<string>();
  for (const n of net.nodes) {
    if (seen.has(n.id) || !degree.get(n.id)) continue;
    const comp: string[] = [];
    const st = [n.id];
    seen.add(n.id);
    while (st.length) { const k = st.pop()!; comp.push(k); for (const m of adj.get(k) ?? []) if (!seen.has(m) && nodeIds.has(m)) { seen.add(m); st.push(m); } }
    if (!comp.some((id) => net.nodes.find((x) => x.id === id)?.kind === 'reservoir')) out.push({ level: 'error', title: `Part of the network has no source (${comp.length} nodes)`, detail: `Includes ${comp.slice(0, 5).join(', ')}${comp.length > 5 ? '…' : ''}. A run leaves them out. Connect them to a source, or take them out of use.`, ref: { type: 'node', id: comp[0] }, fix: { label: 'Take them out of use', apply: (m) => { const c = new Set(comp); return { ...m, nodes: m.nodes.map((x) => (c.has(x.id) ? { ...x, off: true } : x)) }; } } });
  }

  for (const p of net.pipes) {
    const r: ElRef = { type: 'pipe', id: p.id };
    if (!(p.length > 0)) out.push({ level: 'error', title: `Pipe ${p.id}: length must be above zero`, ref: r });
    if (!(p.diameter > 0)) out.push({ level: 'error', title: `Pipe ${p.id}: diameter must be above zero`, ref: r });
    if (!(p.wavespeed > 0)) out.push({ level: 'error', title: `Pipe ${p.id}: wave speed must be above zero`, ref: r });
    else if (p.wavespeed < 150 || p.wavespeed > 1500) out.push({ level: 'warn', title: `Pipe ${p.id}: wave speed ${p.wavespeed} m/s is unusual`, detail: 'Typical: 250–450 m/s (PE), 300–500 (PVC), 900–1300 (iron, steel, concrete).', ref: r });
    if (net.settings.friction === 'DW' && p.roughness > 10) out.push({ level: 'warn', title: `Pipe ${p.id}: roughness ${p.roughness} mm looks like a Hazen–Williams C`, detail: 'The model uses Darcy–Weisbach (ε in mm). Change the friction method in Run Setup or the value.', ref: r, fix: { label: 'Use Hazen–Williams', apply: (m) => ({ ...m, settings: { ...m.settings, friction: 'HW' } }) } });
    if (net.settings.friction === 'MN' && !FRICTION.MN.ok(p.roughness)) out.push({ level: 'warn', title: `Pipe ${p.id}: Manning n = ${p.roughness} is unusual`, detail: 'Typical: 0.009 (plastic) to 0.015 (old iron, rough concrete).', ref: r });
    if (net.settings.friction === 'HW' && p.roughness < 40) out.push({ level: 'warn', title: `Pipe ${p.id}: C = ${p.roughness} looks like a roughness in mm`, ref: r, fix: { label: 'Use Darcy–Weisbach', apply: (m) => ({ ...m, settings: { ...m.settings, friction: 'DW' } }) } });
    if (p.diameter > 5) out.push({ level: 'warn', title: `Pipe ${p.id}: diameter ${p.diameter} m — entered in mm?`, ref: r, fix: { label: `Set ${p.diameter / 1000} m`, apply: mapPipe(p.id, (x) => ({ ...x, diameter: x.diameter / 1000 })) } });
    const Ld = pipeLengthFromDrawing(net, p);
    if (Ld > 1 && (p.length / Ld > 5 || Ld / p.length > 5)) out.push({ level: 'info', title: `Pipe ${p.id}: length differs a lot from the drawing`, detail: `${p.length.toFixed(0)} m entered, ${Ld.toFixed(0)} m drawn. Fine for schematic drawings. If the drawing is to scale: Model → Pipe lengths from drawing.`, ref: r });
  }
  if (net.settings.start === 'typed') { const k = typedStart(net); for (const x of k.problems) out.push({ level: 'error', title: 'The typed start cannot be used', detail: x }); for (const x of k.notes) out.push({ level: 'info', title: 'Typed start', detail: x }); }
  for (const p of net.pumps) {
    if (p.group && p.controlValve) out.push({ level: 'warn', title: `Pump group ${p.id}: one control valve`, detail: 'The valve is taken as one valve for the flow of all its pumps. Enter the diameter that passes that flow, or draw the pumps one by one.', ref: { type: 'pump', id: p.id } });
    const r: ElRef = { type: 'pump', id: p.id };
    if (!p.curve?.length) out.push({ level: 'error', title: `Pump ${p.id} has no head curve`, ref: r });
    else if (p.curve.length >= 2 && p.curve.some((c, i) => i > 0 && c[1] > p.curve[i - 1][1] + 1e-9)) out.push({ level: 'warn', title: `Pump ${p.id}: head rises with flow somewhere on the curve`, ref: r });
    if (!(p.inertia > 0) && p.curve?.length) {
      const pts = [...p.curve].sort((x, y) => x[0] - y[0]), d = pts[dutyIndex({ curve: pts, bepFlow: p.bepFlow })];
      const est = Math.round(estimateInertia((998.2 * 9.80665 * d[0] * d[1]) / Math.max(p.efficiency || 0.75, 0.3) / 1000, p.speed || 1480) * 100) / 100;
      out.push({ level: 'error', title: `Pump ${p.id}: inertia must be above zero`, detail: `Thorley estimate for its duty: ${est} kg·m².`, ref: r, fix: { label: `Use ${est} kg·m²`, apply: (m) => ({ ...m, pumps: m.pumps.map((x) => (x.id === p.id ? { ...x, inertia: est } : x)) }) } });
    } else if (!(p.inertia > 0)) out.push({ level: 'error', title: `Pump ${p.id}: inertia must be above zero`, ref: r });
    if (!(p.efficiency > 0 && p.efficiency <= 1)) out.push({ level: 'warn', title: `Pump ${p.id}: efficiency should be between 0 and 100 %`, ref: r, fix: { label: p.efficiency > 1 && p.efficiency <= 100 ? `Set ${p.efficiency} %` : 'Set 75 %', apply: (m) => ({ ...m, pumps: m.pumps.map((x) => (x.id === p.id ? { ...x, efficiency: p.efficiency > 1 && p.efficiency <= 100 ? p.efficiency / 100 : 0.75 } : x)) }) } });
  }
  for (const v of net.valves) {
    const r: ElRef = { type: 'valve', id: v.id };
    if (!(v.diameter > 0)) out.push({ level: 'error', title: `Valve ${v.id}: diameter must be above zero`, ref: r });
    if (v.opening < 0 || v.opening > 1) out.push({ level: 'error', title: `Valve ${v.id}: opening must be 0–1`, ref: r, fix: { label: v.opening > 1 && v.opening <= 100 ? `Set ${v.opening} %` : 'Set fully open', apply: (m) => ({ ...m, valves: m.valves.map((x) => (x.id === v.id ? { ...x, opening: v.opening > 1 && v.opening <= 100 ? v.opening / 100 : 1 } : x)) }) } });
  }
  for (const n of net.nodes) {
    const r: ElRef = { type: 'node', id: n.id };
    if (n.kind === 'reservoir') {
      for (const w of tankProblems(n, net)) out.push({ level: 'warn', title: `Tank ${n.id}: its data do not fit together`, detail: w, ref: r });
      // a source whose water is below its own bottom gives an impossible pressure at that end (water level − bottom),
      // which no protection can change: stop the run until it is fixed
      if ((n.head ?? n.elev) < n.elev - 1e-9) {
        const h = n.head ?? n.elev, gap = n.elev - h;
        out.push({
          level: 'error', title: `Source ${n.id}: water level ${h.toFixed(2)} m is below its bottom ${n.elev.toFixed(2)} m`,
          detail: `The pressure where the pipe joins it would be ${(-gap).toFixed(1)} m. Set the water level above the bottom (or lower the bottom).`, ref: r,
          fix: gap > 2
            ? { label: 'Raise the water level to 1 m above the bottom', apply: mapNode(n.id, (x) => ({ ...x, head: x.elev + 1 })) }
            : { label: 'Set the bottom 1 m below the water', apply: mapNode(n.id, (x) => ({ ...x, elev: (x.head ?? x.elev) - 1 })) },
        });
      }
      if (n.vessel || n.airValve || n.tank || n.sav || n.relief || n.outlet) out.push({ level: 'warn', title: `Source ${n.id}: devices on a source are ignored`, ref: r });
    }
    if (n.vessel && n.vessel.gasInput !== 'precharge' && n.vessel.gasVolume >= n.vessel.volume) out.push({ level: 'error', title: `Air vessel ${n.id}: gas volume must be less than the vessel volume`, ref: r, fix: { label: 'Start half full of gas', apply: mapNode(n.id, (x) => ({ ...x, vessel: { ...x.vessel!, gasVolume: x.vessel!.volume / 2 } })) } });
    if (n.vessel && n.vessel.gasInput !== 'precharge' && !n.vessel.dipTube && n.vessel.gasVolume < 1e-3 * n.vessel.volume) out.push({ level: 'error', title: `Air vessel ${n.id} holds no gas`, detail: 'A tank full of water cushions nothing. Enter the gas volume at the working pressure, or the pre-charge.', ref: r, fix: { label: 'Start a third full of gas', apply: mapNode(n.id, (x) => ({ ...x, vessel: { ...x.vessel!, gasVolume: x.vessel!.volume / 3 } })) } });
    if (n.vessel?.diameter && n.vessel.shape !== 'sphere') { // a diameter typed as that of the connection makes a tank as tall as a mast, and its water column pulls the gas below vacuum
      const D = n.vessel.diameter, long = n.vessel.volume / ((Math.PI / 4) * D * D); if (long > 12 * D && long > 6) { const d = Math.ceil(Math.cbrt((4 * n.vessel.volume) / (Math.PI * 3)) * 20) / 20; out.push({ level: 'error', title: `Air vessel ${n.id}: with a diameter of ${D} m it would be ${long.toFixed(0)} m long`, detail: 'Enter the diameter of the tank body, not of its connection.', ref: r, fix: { label: `Diameter ${d} m`, apply: mapNode(n.id, (x) => ({ ...x, vessel: { ...x.vessel!, diameter: d } })) } }); }
    }
    if (n.relief) {
      const rv = n.relief;
      if (!rv.openTime) out.push({ level: 'warn', title: `Relief valve ${n.id}: no opening time`, detail: 'It then follows the pressure at once, as no real valve does, and the peak comes out too low. Take the time of a full stroke from the maker; half a second is common for a pilot-operated valve.', ref: r, fix: { label: 'Open in 0.5 s, close in 2 s', apply: mapNode(n.id, (x) => ({ ...x, relief: { ...x.relief!, openTime: 0.5, closeTime: x.relief!.closeTime ?? 2 } })) } });
      if (rv.closeHead !== undefined && rv.closeHead >= rv.setHead) out.push({ level: 'warn', title: `Relief valve ${n.id}: it must close below its opening pressure`, detail: 'The closing pressure is not used.', ref: r });
    }
    if (n.sav?.highSet && n.sav.highSet <= n.sav.lowSet) out.push({ level: 'error', title: `Anticipator valve ${n.id}: the high set point is not above the low one`, detail: 'It would never close.', ref: r });
    if (n.tank && n.tank.topElev <= n.tank.bottomElev) out.push({ level: 'error', title: `Tank ${n.id}: top must be above the bottom`, ref: r, fix: { label: 'Top 5 m above the bottom', apply: mapNode(n.id, (x) => ({ ...x, tank: { ...x.tank!, topElev: x.tank!.bottomElev + 5 } })) } });
  }

  if (net.pipes.length < 400) { const h = highEnd(net); if (h) out.push({ level: 'warn', title: `${h.at}: the main runs part full beyond this air valve`, detail: highEndText(h), fix: { label: `End the pressure main at ${h.at}`, apply: (n) => endAtHighPoint(n)?.net ?? n } }); }

  const ids = new Set([...net.pumps.map((p) => p.id), ...net.valves.map((v) => v.id)]);
  const evs = allEvents(net);
  for (const e of evs) {
    for (const t of e.targets) if (!ids.has(t)) out.push({ level: 'error', title: `Operation refers to a missing element ${t}`, fix: { label: 'Remove it from the operation', apply: (m) => ({ ...m, event: { ...m.event, targets: m.event.targets.filter((x) => x !== t) }, extraEvents: m.extraEvents?.map((x) => ({ ...x, targets: x.targets.filter((y) => y !== t) })) }) } });
    if (!e.targets.length) out.push({ level: 'warn', title: 'An operation has no elements selected', detail: 'Pick the pumps or valves it acts on in Operations.' });
    if (e.start >= net.settings.duration) out.push({ level: 'warn', title: `An operation starts at ${e.start} s, after the end of the run (${net.settings.duration} s)`, fix: { label: `Run ${Math.ceil(e.start + (e.duration ?? 0) + 30)} s`, apply: (m) => ({ ...m, settings: { ...m.settings, duration: Math.ceil(e.start + (e.duration ?? 0) + 30) } }) } });
  }
  if (!evs.length) out.push({ level: 'info', title: 'No operation defined', detail: 'The run only checks the steady state. Add a pump trip or valve movement in Operations.' });

  // run length versus the slowest wave
  const longest = Math.max(0, ...net.pipes.map((p) => p.length / Math.max(p.wavespeed, 1)));
  const lastStart = Math.max(0, ...evs.map((e) => e.start + (e.duration ?? 0)));
  if (net.pipes.length && net.settings.duration < lastStart + 4 * longest) out.push({ level: 'warn', title: 'Run may be too short', detail: `Allow at least a few wave periods after the last operation (≥ ${(lastStart + 4 * longest).toFixed(0)} s).`, fix: { label: `Run ${Math.ceil(lastStart + 6 * longest)} s`, apply: (m) => ({ ...m, settings: { ...m.settings, duration: Math.ceil(lastStart + 6 * longest) } }) } });

  const assumed = assumptions(net);
  if (assumed.length) out.push({ level: 'warn', title: `${assumed.length} value${assumed.length > 1 ? 's are' : ' is'} still assumed`, detail: `Nobody entered ${assumed.length > 1 ? 'them' : 'it'} yet, so the results are preliminary: ${assumed.slice(0, 8).map((a) => `${a.ref.id} ${a.label.toLowerCase()}`).join(', ')}${assumed.length > 8 ? '…' : ''}.`, ref: assumed[0].ref });
  if (!out.some((i) => i.level !== 'info')) out.unshift({ level: 'info', title: 'No problems found', detail: `${net.nodes.length} nodes, ${net.pipes.length} pipes, ${net.pumps.length} pumps, ${net.valves.length} valves.` });
  return out;
}
