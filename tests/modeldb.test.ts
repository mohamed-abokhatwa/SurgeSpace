// The less common elements of a water model database: pump group on one drive, surge valve, burst disc, turbine, a head that changes with
// time, and Manning friction. The table and column names are those of real files; the values are of this test.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { importModelDb } from '../src/app/modelDb'; import { assumptions, settle } from '../src/app/guess'; import { solveSteady } from '../src/engine/steady'; import { runTransient } from '../src/engine/transient';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info: unknown = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${typeof info === 'string' ? info : JSON.stringify(info)})`}`); };
const near = (a: number | undefined, b: number, e: number) => a !== undefined && Math.abs(a - b) <= e;
const sqlite = await import('node:sqlite').catch(() => null);
if (!sqlite) { console.log('SKIP: this Node has no SQLite to write the test file\n\n0 passed, 0 failed'); process.exit(0); }
const { DatabaseSync } = sqlite as unknown as { DatabaseSync: new (p: string) => { exec: (s: string) => void; prepare: (s: string) => { run: (...a: unknown[]) => void }; close: () => void } };
const ft = 0.3048, psi = 0.70307, D = { AlternativeID: 5 };
const make = (surge: Record<string, number>, valveInches: boolean) => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-')), file = join(dir, 'm.sqlite'), db = new DatabaseSync(file);
  const mk = (n: string, rows: Record<string, unknown>[]) => { const k = Object.keys(rows[0]); db.exec(`CREATE TABLE "${n}" (${k.map((c) => `"${c}" ${typeof rows[0][c] === 'string' ? 'CHAR' : 'DOUBLE'}`).join(', ')})`); const q = db.prepare(`INSERT INTO "${n}" VALUES (${k.map(() => '?').join(', ')})`); for (const x of rows) q.run(...k.map((c) => x[c] ?? null)); };
  const node = ['R-1', 'BAT-1', 'SV-1', 'RD-1', 'TB-1', 'PHF-1'], z = [10, 8, 12, 13, 14, 15], ids = node.map((_, i) => 10 + i);
  mk('HMIModelingElement', [...ids.map((e, i) => ({ ElementID: e, Label: node[i], IsDeleted: 0 })), ...[0, 1, 2, 3, 4].map((i) => ({ ElementID: 100 + i, Label: `P-${i + 1}`, IsDeleted: 0 })), { ElementID: 1, Label: 'Base', IsDeleted: 0 }]);
  mk('HMIScenario', [{ ScenarioID: 1, IsDeleted: 0, ParentID: null }]); mk('HMIAlternative', [{ AlternativeID: 5, ParentID: null }]); mk('HMIScenarioAlternative', [{ ScenarioID: 1, AlternativeID: 5 }]);
  mk('IdahoReservoir', [{ DomainElementID: 10 }]); mk('VariableSpeedPumpBattery', [{ DomainElementID: 11 }]); mk('SavSrv', [{ DomainElementID: 12 }]); mk('RuptureDisk', [{ DomainElementID: 13 }]); mk('Turbine', [{ DomainElementID: 14 }]); mk('PeriodicHeadFlow', [{ DomainElementID: 15 }]);
  mk('BaseIdahoNode_Physical_Data', ids.map((e, i) => ({ DomainElementID: e, ...D, Physical_NodeElevation: z[i] / ft })));
  mk('BaseLink_HMIDataSetTopology_Data', [0, 1, 2, 3, 4].map((i) => ({ DomainElementID: 100 + i, ...D, HMITopologyStartNodeID: 10 + i, HMITopologyStopNodeID: 11 + i })));
  mk('BaseDirectedNode_HMIDataSetTopology_Data', [{ DomainElementID: 11, ...D, HMITopologyDownstreamLinkID: 101 }, { DomainElementID: 14, ...D, HMITopologyDownstreamLinkID: 104 }]);
  mk('BaseLink_Physical_Data', [30, 800, 600, 500, 60].map((L, i) => ({ DomainElementID: 100 + i, ...D, Physical_IsUserDefinedLength: 1, Physical_UserDefinedLength: L / ft })));
  mk('IdahoPipe_Physical_Data', [0, 1, 2, 3, 4].map((i) => ({ DomainElementID: 100 + i, ...D, Physical_PipeMaterial: 'Ductile Iron', Physical_PipeDiameter: 0.4 / ft, Physical_PipeMannings: 0.011, Physical_HazenWilliamsC: 140, Physical_DarcyWeisbachE: 0.0005, Physical_CompositeMinorLoss: 0 })));
  mk('IdahoPipe_Hammer_Data', [0, 1, 2, 3, 4].map((i) => ({ DomainElementID: 100 + i, ...D, Hammer_WaveSpeed: 1000 / ft })));
  mk('EpaNetEngine', [{ CalculationOptionsID: 1, FrictionMethod: 2 }]); mk('HMIScenarioCalculationOptions', [{ ScenarioID: 1, CalculationOptionsID: 1 }]);
  mk('VariableSpeedPumpBattery_Physical_Data', [{ DomainElementID: 11, ...D, Physical_VspbDefinition: 900, Physical_VspbControlNode: 12, Physical_VspbTargetHead: 72 / ft, Physical_MaximumRelativeSpeedFactor: 1, Physical_NumberOfLagPumps: 3, Physical_IsSuctionSideVSPB: 0, Physical_VSBPTargetFlow: 0, Physical_VspbTargetPressure: 0, VSBPType: 0, VspbFixedHeadType: 0 }]); mk('VariableSpeedPumpBattery_Hammer_Data', [{ DomainElementID: 11, ...D, Hammer_InitialNumberOfRunningLagPumps: 0 }]);
  mk('IdahoPumpDefinition', [{ SupportElementID: 900, IdahoPumpDefinition_PumpAndMotorInertia: 2 / 0.0421401, IdahoPumpDefinition_FullSpeed: 1480 }]); mk('IdahoPumpDefinition_PumpCurve', [[0, 90], [0.05, 70], [0.075, 50]].map(([q, h], i) => ({ ItemID: i, SupportElementID: 900, PumpCurve_Discharge: q / ft ** 3, PumpCurve_Head: h / ft })));
  const mm = (d: number) => (valveInches ? d / 0.0254 : d / ft), Aft = (Math.PI / 4) * (0.15 / ft) ** 2;
  mk('SavSrv_Hammer_Data', [{ DomainElementID: 12, ...D, Hammer_SavDiameter: mm(0.15), Hammer_SavThresholdPressure: 40 / psi, Hammer_TimeForSavToOpen: 2, Hammer_TimeSavStaysFullyOpen: 5, Hammer_TimeForSavToClose: 20, Hammer_SavDischargeCoefficient: 0.65 * Aft * Math.sqrt(2 * 32.174), Hammer_SrvThresholdPressure: 90 / psi, Hammer_SrvDiameter: mm(0.1), Hammer_SpringConstant: 150, SavSrvType: 2, SavType: 0, SavClosureTrigger: 0, ...surge }]);
  mk('RuptureDisk_Hammer_Data', [{ DomainElementID: 13, ...D, Hammer_RuptureDiskPressureThreshold: 160 / psi }]);
  mk('Turbine_Hammer_Data', [{ DomainElementID: 14, ...D, Hammer_TurbineEfficiency: 90, Hammer_MomentOfInertia: 50 / 0.0421401, Hammer_RotationalSpeed: 600, Hammer_TurbineInitialFlow: 0.1 / ft ** 3, Hammer_TurbineInitialHead: 30 / ft }]);
  mk('PeriodicHeadFlow_Hammer_Data', [{ DomainElementID: 15, ...D, Hammer_Sinusoidal: 1, Hammer_MeanValue: 25 / ft, Hammer_Amplitude: 2 / ft, Hammer_Phase: 0, Hammer_Period: 40, Hammer_FlowMeanValue: 0, Hammer_FlowAmplitude: 0, TransientBehavior: 0 }]);
  db.close(); const bytes = new Uint8Array(readFileSync(file)); rmSync(dir, { recursive: true }); return importModelDb(bytes, 'm');
};
{
  const { network: n, notes } = make({}, false), at = (id: string) => n.nodes.find((x) => x.id === id)!, p = n.pumps[0], s = solveSteady(n);
  t('Manning n is read, and used', n.settings.friction === 'MN' && n.pipes.every((x) => x.roughness === 0.011) && !n.receipt!.items.some((i) => /Hazen/.test(i.text)));
  t('a pump group: its size, its curve, its set point', p.group?.units === 4 && p.group.running === undefined && near(p.curve[1][0], 0.05, 1e-6) && p.vsd?.node === 'SV-1' && near(p.vsd.setPressure, 60, 0.01) && p.vsd.maxSpeed === 1 && near(p.inertia, 2, 1e-3), p.group);
  t('and it holds that head with as few pumps as can', near(s.heads.get('SV-1'), 72, 0.05) && s.running!.get(p.id)! >= 1, `${s.running!.get(p.id)} pumps at ${(100 * s.speeds!.get(p.id)!).toFixed(0)} %, ${(1000 * s.flows.get(p.id)!).toFixed(0)} L/s`);
  const v = at('SV-1'); t('a surge valve: both parts, with their pressures, sizes and times', near(v.sav?.lowSet, 40, 0.01) && near(v.sav?.diameter, 0.15, 1e-4) && near(v.sav?.cd, 0.65, 0.002) && v.sav?.openTime === 2 && v.sav.holdTime === 5 && v.sav.closeTime === 20 && near(v.relief?.setHead, 90, 0.01) && near(v.relief?.diameter, 0.1, 1e-4), { sav: v.sav, relief: v.relief });
  t('the spring of the relief part sets where it is fully open', near(v.relief?.accumulation, (150 / (Math.PI * (0.1 / 0.0254))) * psi, 0.05), v.relief?.accumulation);
  t('a burst disc with its pressure', near(at('RD-1').outlet?.burstHead, 160, 0.01) && at('RD-1').outlet?.trigger === 'pressure' && near(at('RD-1').outlet?.diameter, 0.4, 1e-3));
  const tb = n.valves[0]; t('a turbine with its rating', near(tb.turbine?.ratedHead, 30, 0.01) && near(tb.turbine?.ratedFlow, 0.1, 1e-5) && near(tb.turbine?.inertia, 50, 0.01) && tb.turbine?.speed === 600 && tb.turbine.efficiency === 0.9);
  t('a head that swings', at('PHF-1').kind === 'reservoir' && near(at('PHF-1').head, 25, 0.001) && near(at('PHF-1').headSchedule?.amplitude, 2, 1e-4) && at('PHF-1').headSchedule?.period === 40);
  const a = assumptions(n).map((x) => x.key).sort().join(); t('all of them are marked as not confirmed, and the receipt says so', a === 'group,headSchedule,outlet,relief,sav,turbine' && notes.some((x) => /marked as not confirmed/.test(x)), a);
  const edited = settle(n, { ...n, nodes: n.nodes.map((x) => (x.id === 'SV-1' ? { ...x, sav: undefined } : x)) }); t('an edit confirms what it touches', !assumptions(edited).some((x) => x.key === 'sav') && assumptions(edited).some((x) => x.key === 'relief'));
  const r = runTransient({ ...n, event: { kind: 'pumpTrip', targets: [p.id], start: 1 }, settings: { ...n.settings, duration: 60, runLength: 'fixed' } }); t('the model runs, and the valve answers to the trip', r.ok && r.savs['SV-1'].opened >= 1 && r.nodeMin['SV-1'] < 60, `${r.nodeMin['SV-1'].toFixed(1)} to ${r.nodeMax['SV-1'].toFixed(1)} m`);
}
{
  const v = make({}, true).network.nodes.find((x) => x.id === 'SV-1')!; t('valve sizes kept in inches are recognised by the pipe', near(v.sav?.diameter, 0.15, 1e-3) && near(v.relief?.diameter, 0.1, 1e-3), v.sav?.diameter);
  const one = make({ Hammer_SrvThresholdPressure: 0 }, false).network.nodes.find((x) => x.id === 'SV-1')!; t('a valve without a high set point is no relief valve', !!one.sav && !one.relief);
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
