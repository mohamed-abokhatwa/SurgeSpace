// SurgeSpace network model. SI units throughout the engine: m, s, m³/s, m (head), kg·m², Pa.

export const G = 9.80665;
// Fluid and site constants. They are live bindings: applyFluid() sets them from the model's settings at the start of
// every steady and transient solve (defaults = water at 20 °C at sea level, as before).
export let RHO = 998.2; // density, kg/m³
export let HB = 10.33; // barometric head, m
export let HV = 0.24; // vapour pressure head, m absolute
export let NU = 1.004e-6; // kinematic viscosity, m²/s

/** Barometric head (m of the liquid) at a site elevation (m), standard atmosphere. */
export const barometricHead = (siteElev: number, rho = 998.2) => (101325 * (1 - 2.25577e-5 * siteElev) ** 5.25588) / (rho * G);

/** Set density, vapour head and barometric head from the settings (call at the start of each solve). */
export function applyFluid(s: Partial<Settings> | undefined) {
  const f = s?.fluid;
  RHO = f?.density ?? 998.2;
  HV = f ? (f.vapourPressure * 1000) / (RHO * G) : 0.24;
  NU = f?.viscosity ?? 1.004e-6;
  HB = s?.siteElevation || f ? barometricHead(s?.siteElevation ?? 0, RHO) : 10.33;
}

/** Liquid properties used by the engine. */
export interface FluidSpec {
  /** Display name (e.g. "Water 20 °C"). */
  name: string;
  /** Temperature, °C (informative). */
  temperature?: number;
  /** Density, kg/m³. */
  density: number;
  /** Absolute vapour pressure, kPa. */
  vapourPressure: number;
  /** Kinematic viscosity, m²/s. */
  viscosity?: number;
  /** Bulk modulus, GPa (wave speed calculator). */
  bulkModulus?: number;
}

export type NodeKind = 'junction' | 'reservoir';

export type VesselShape = 'vertical' | 'horizontal' | 'sphere';

/** Hydropneumatic tank (surge vessel): a closed tank with a gas cushion. */
export interface SurgeVessel {
  /** Total vessel volume, m³. */
  volume: number;
  /** Gas volume at the initial (steady) pressure, m³ (used when gasInput is 'volume'). */
  gasVolume: number;
  /** Polytropic exponent (1.0 isothermal … 1.4 adiabatic); 1.2 is the usual design value. */
  n: number;
  /** Connection pipe diameter, m. */
  connDiameter: number;
  /** Loss coefficients for flow into / out of the vessel (K, on connection velocity). */
  kIn: number;
  kOut: number;
  /** Tank shape (default vertical cylinder). */
  shape?: VesselShape;
  /** Internal diameter, m. Default: vertical height = 2 D; horizontal length = 3 D; sphere from the volume. */
  diameter?: number;
  /** Elevation of the tank bottom, m (default: the node elevation). */
  bottomElev?: number;
  /** How the gas is given: initial gas volume, or the pre-charge pressure of a bladder / diaphragm tank. */
  gasInput?: 'volume' | 'precharge';
  /** Pre-charge pressure head (gauge, m) of the empty tank (gasInput 'precharge'). */
  prechargeHead?: number;
  /** Bladder or diaphragm separates gas and water (no air can reach the pipe when the tank empties). */
  bladder?: boolean;
  /** Dip tube: water below this height above the tank bottom (m) cannot leave the tank. */
  dipTubeHeight?: number;
  /** Connection pipe length, m (the water in it has inertia). Default 0. */
  connLength?: number;
  /** Inflow path: through the connection ('orifice', K in), or a non-return valve with a smaller bypass ('checkBypass'). */
  inlet?: 'orifice' | 'checkBypass';
  /** Bypass diameter, m (inlet 'checkBypass'): water returns to the tank only through it. */
  bypassDiameter?: number;
  /** Bypass loss coefficient (on bypass velocity). Default 1. */
  bypassK?: number;
  /** Dipping-tube tank (vented, hybrid): a tube hangs from the top of the tank and is open to the atmosphere through an
   *  air valve. Above the tube's lower end the trapped air is a gas cushion; once the water falls below it, outside
   *  air enters, so the tank then works as an open tank and its pressure cannot fall below atmospheric. No compressor
   *  is needed: the cushion is the air trapped in the space around the tube when the tank fills. Just before the tube
   *  is uncovered that air is stretched below atmospheric pressure (see engine/dipping.ts). */
  dipTube?: DippingTube;
}

export interface DippingTube {
  /** Length of the tube below the tank top, m. */
  length: number;
  /** Tube internal diameter, m. */
  diameter: number;
  /** Air valve on the tube: inflow and outflow orifice diameters, m (default the tube diameter). */
  airIn?: number;
  airOut?: number;
}

export type AirValveType = 'double' | 'threeStage' | 'vacuumBreaker' | 'releaseOnly' | 'curve';

/** Air valve (air release / vacuum valve) at a high point. */
export interface AirValve {
  /** Large inflow (vacuum) orifice diameter, m. */
  inDiameter: number;
  /** Large outflow orifice diameter, m. */
  outDiameter: number;
  /** Valve type (default 'double'):
   *  double: air in through the inflow orifice, out through the outflow orifice (plus the small orifice, if given);
   *  threeStage: anti-slam; air leaves through the large outflow orifice until the overpressure reaches switchHead,
   *    then only through the small orifice;
   *  vacuumBreaker: air in only (no release; the trapped air cushions the returning water);
   *  releaseOnly: air out only, through the small orifice (no air in);
   *  curve: manufacturer flow curves for inflow and outflow. */
  type?: AirValveType;
  /** Small (pressurised air release) orifice diameter, m. */
  smallDiameter?: number;
  /** Discharge coefficients (default 0.6). */
  cdIn?: number;
  cdOut?: number;
  /** Three-stage: overpressure head (m) at which outflow switches to the small orifice (default 0.3 m ≈ 3 kPa). */
  switchHead?: number;
  /** Three-stage: the change happens instead when less than this volume of air is left, m³. */
  switchVolume?: number;
  /** Air already in the pipe at the valve before the event, m³ (at the pressure there). */
  initialAir?: number;
  /** The outlet closes slowly from the moment air begins to leave, s: what is still open when the air is out lets water follow, which softens the slam. */
  closeTime?: number;
  /** Manufacturer curves: [pressure difference kPa, free air flow Nm³/h], inflow and outflow. */
  inCurve?: [number, number][];
  outCurve?: [number, number][];
  /** Anti-slam valve given by curves: above the switching overpressure (`switchHead`) air leaves by this curve. */
  slamCurve?: [number, number][];
  /** Treat as junction: the valve is kept in the model but ignored in the run, so results with and
   *  without it can be compared without deleting its settings. */
  treatAsJunction?: boolean;
}

/** Pressure relief valve: opens above the set pressure and discharges to atmosphere. */
export interface ReliefValve {
  /** Opening pressure head, m. */
  setHead: number;
  /** Flow at full lift for 10 m over the set head, m³/s (used when no diameter is given). */
  capacity: number;
  /** Valve diameter, m (with diameter, flow = Cd·A·lift·√(2g·p)). */
  diameter?: number;
  /** Discharge coefficient (default 0.7). */
  cd?: number;
  /** Overpressure above the set head (m) at which the valve is fully open (default 10 % of the set head). */
  accumulation?: number;
  /** Time of a full stroke, opening and closing, s (default 0: the lift follows the pressure at once, as no real valve does). */
  openTime?: number;
  closeTime?: number;
  /** Closing pressure head, m, below the set head: once open, the valve keeps its lift until the pressure falls to it (default:
   *  the lift goes back as it came). With a valve diameter. */
  closeHead?: number;
  /** Pressure head behind the valve, m (default 0: into the open air). With a valve diameter. */
  backHead?: number;
  /** Opened by a pilot and a clock instead of a spring: above the set head it opens fully in `openTime` and then shuts in `closeTime`,
   *  whatever the pressure does meanwhile; shut, it can open again. With a valve diameter. */
  cycle?: boolean;
  /** Flow area against the lift, by the maker's curve: [lift 0–1, relative flow area 0–1]. Default: in proportion. */
  lawCurve?: [number, number][];
}

/** Open surge tank (standpipe) or one-way (feed) tank, open to the atmosphere. */
export interface OpenTank {
  /** Tank internal diameter, m. */
  diameter: number;
  /** Tank bottom elevation, m. */
  bottomElev: number;
  /** Overflow (top) elevation, m. Water above it spills. */
  topElev: number;
  /** Overflow weir at the top: discharge coefficient (m^0.5/s, about 1.8) and length, m. The water then stands above the top
   *  while it spills; without it whatever comes above the top is gone at once. */
  weir?: { coefficient: number; length: number };
  /** Connection pipe diameter, m. */
  connDiameter: number;
  /** Loss coefficients into / out of the tank (on connection velocity). */
  kIn: number;
  kOut: number;
  /** One-way (feed) tank: a non-return valve lets water flow only from the tank into the pipe. */
  oneWay?: boolean;
  /** Initial water surface elevation, m. Open tanks start at the steady head; one-way tanks need it (default: 90 % full). */
  initialLevel?: number;
  /** Variable cross-section: [water surface elevation m, plan area m²] (shafts with chambers, expansion galleries). */
  areaCurve?: [number, number][];
  /** Differential (Johnson) surge tank: a central riser, fed directly from the pipe, inside an outer chamber that
   *  connects to the pipe through ports. The riser top overflows into the chamber. `diameter` is then the outer
   *  diameter; the chamber area is the outer area less the riser area. */
  differential?: DifferentialTank;
}

export interface DifferentialTank {
  /** Riser internal diameter, m. */
  riserDiameter: number;
  /** Riser top (overflow into the chamber) elevation, m (default: tank top). */
  riserTop?: number;
  /** Total port area between the pipe and the chamber, m². */
  portArea: number;
  /** Port discharge coefficient (default 0.6). */
  portCd?: number;
}

/** Surge anticipation valve: opens when the pressure falls below the low set point, stays open, then closes slowly, discharging
 *  to atmosphere. Above the high set point (if there is one) it opens at any moment, also while it is closing. */
export interface SurgeAnticipationValve {
  /** Valve diameter, m. */
  diameter: number;
  /** Discharge coefficient at full opening (default 0.6). */
  cd?: number;
  /** Pressure head (m) below which the valve starts to open (pump-trip down-surge). */
  lowSet: number;
  /** Pressure head (m) above which the valve also opens, for as long as the pressure stays above (optional). */
  highSet?: number;
  /** When low pressure may open it again: as soon as it has closed (default), once the pressure has also come back above the low set
   *  point, or never. */
  again?: 'closed' | 'recovered' | 'never';
  /** Opening time, s. */
  openTime: number;
  /** Time held fully open, s. */
  holdTime: number;
  /** Flow area against the stroke, by the maker's curve: [stroke 0–1, relative flow area 0–1]. Default: in proportion. */
  lawCurve?: [number, number][];
  /** What makes it close: the end of `holdTime` (default), or the pressure back above the low set point, also while it is still opening. */
  closeOn?: 'time' | 'pressure';
  /** Closing time, s. */
  closeTime: number;
}

/** Fields of an element that still hold an automatic value (a drawing default), neither entered nor confirmed by the
 *  engineer. The run uses them, but the results are marked as preliminary (see app/guess.ts). */
export type Guessed = { guess?: string[]; /** Out of use in this scenario: drawn, but not calculated. */ off?: boolean };

export interface NetNode extends Guessed {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  /** Ground / pipe-centreline elevation, m. */
  elev: number;
  /** Typed start: head before the event, m (junctions; sources have their level). */
  startHead?: number;
  /** Base demand, m³/s (junctions). */
  demand?: number;
  /** Demand that the pattern multiplies in a day of operation, m³/s, where `demand` is that of one moment of the day. */
  dayDemand?: number;
  /** Emitter: flow to the atmosphere that follows the pressure, Q = C·p^γ (leakage, sprinklers, hydrants), C in
   *  m³/s at 1 m of pressure. */
  emitter?: number;
  /** Fixed water surface elevation, m (reservoirs and tanks). */
  head?: number;
  /** Tank filled from the top: elevation of the inlet, m. The pipe discharges freely there, above the water, so no water
   *  can come back from the tank; when the flow stops, air follows the water down the pipe. */
  topInlet?: number;
  /** The pressure main ends here, at a high point: the water runs on to `outlet` part full, over `length` m that are not in the model. */
  partFull?: { outlet: string; length: number };
  /** Older models: a tank whose level moves in a surge run. Read as `storage` (tanks.ts). */
  surface?: { /** Internal diameter, m. */ diameter: number; /** Lowest and highest water level, m. */ bottom: number; top: number; /** Water that keeps coming in from elsewhere (a wet well), m³/s. */ inflow?: number };
  /** Junctions: what leaves here changes during the surge, m³/s added to the demand (a consumer that shuts, a second station that starts). */
  flowSchedule?: HeadSchedule;
  /** Reservoirs: head varies with time during the transient. */
  headSchedule?: HeadSchedule;
  /** Free text label shown on the drawing. */
  label?: string;
  vessel?: SurgeVessel;
  airValve?: AirValve;
  relief?: ReliefValve;
  tank?: OpenTank;
  sav?: SurgeAnticipationValve;
  outlet?: Outlet;
  /** Tank: its level moves with what flows in and out, in a day of operation and in a surge run (kind 'reservoir'). Without it the
   *  node is a reservoir, whose level is held. */
  storage?: StorageTank;
  /** Set internally: the end of a tank's filling pipe; what arrives here goes into that tank. */
  feeds?: string;
  /** Devices of this node that are out of use in this case (engine/active.ts). */
  idle?: string[];
  /** Pattern id: multiplies a junction's demand, or a fixed-level source's head, in extended-period runs. */
  pattern?: string;
  /** Initial water quality (mg/L for a chemical, hours for age, % for trace). Sources keep it. */
  quality?: number;
  /** Booster station: water leaving the node has at least this concentration (mg/L). */
  booster?: number;
  /** Concentration of water entering the network here (sources and junctions with negative demand), mg/L. */
  sourceConc?: number;
  /** Pattern applied to `sourceConc`. */
  sourcePattern?: string;
}

/** The head a reservoir or tank gives the pipe: its water level, or the inlet level when it is filled from above. */
export const fixedHead = (n: Pick<NetNode, 'head' | 'elev' | 'topInlet'>) => Math.max(n.head ?? n.elev, n.topInlet ?? -Infinity);

/** Storage tank (levels are measured above the tank bottom, the node elevation). */
export interface StorageTank {
  initLevel: number;
  minLevel: number;
  maxLevel: number;
  /** Internal diameter of a cylindrical tank, m. */
  diameter: number;
  /** Volume at the minimum level, m³ (default: cylinder). */
  minVolume?: number;
  /** Volume curve [level m, volume m³] for non-cylindrical tanks. */
  volumeCurve?: [number, number][];
  /** Level of the tank bottom, m, where it is not the level of the node (a tower: the node is the pipe at the ground). */
  base?: number;
  /** A full tank spills (day of operation). Otherwise its valve closes and lets in only what goes out. In a surge run it always spills. */
  overflow?: boolean;
  /** Overflow weir: coefficient (about 1.8 in m and s) and length, m. The water then stands above the top while it spills. */
  weir?: { coefficient: number; length: number };
  /** Water that comes in from elsewhere (a wet well), m³/s. */
  inflow?: number;
  /** A pipe of its own that fills the tank. */
  inlet?: TankInlet;
}

/** The separate pipe that fills a tank. No water comes back through it. */
export interface TankInlet {
  pipe: string;
  /** It ends above the water, at this height above the tank bottom, m (its highest point). Without it the pipe ends in the water. */
  top?: number;
  /** A float (altitude) valve on it: starts to close at one level and is shut at another, m above the tank bottom. */
  float?: { start: number; closed: number; diameter?: number; /** Loss coefficient fully open. */ kOpen?: number; law?: ValveLaw };
}

/** Time pattern: factors applied over consecutive pattern steps (repeats). */
export interface TimePattern { id: string; factors: number[] }

/** Simple control: change a link when a time is reached or a tank level / node pressure crosses a value. */
export interface SimpleControl {
  link: string;
  /** New status (pumps: open = running). */
  status?: 'open' | 'closed';
  /** New setting (control valves: set point in m or m³/s; pumps: relative speed). */
  setting?: number;
  /** Time-based: clock time since the start, s. */
  at?: number;
  /** Clock-time control: time of day, s (repeats daily). */
  clock?: number;
  /** Level / pressure based. */
  node?: string;
  op?: 'above' | 'below';
  /** Tank level (m above the bottom) or junction pressure head (m). */
  value?: number;
}

/** Rule-based control (EPANET [RULES]): IF … AND/OR … THEN … ELSE … PRIORITY. */
export interface RuleCondition {
  logic: 'if' | 'and' | 'or';
  /** node, tank, junction, reservoir, link, pipe, pump, valve or system. */
  object: string;
  id?: string;
  /** level, pressure, head, demand, flow, status, setting, time, clocktime, filltime, draintime. */
  attribute: string;
  op: '=' | '<>' | '<' | '>' | '<=' | '>=';
  /** Number (m, m³/s, s for times) or a status word (open, closed, active). */
  value: number | string;
}
export interface RuleAction { link: string; status?: 'open' | 'closed'; setting?: number }
export interface ControlRule { id: string; conditions: RuleCondition[]; then: RuleAction[]; else?: RuleAction[]; priority?: number }

export type QualityMode = 'none' | 'age' | 'trace' | 'chemical';

/** Extended-period simulation settings. */
export interface EPSSettings {
  /** Total duration, s (e.g. 86 400 for a day). */
  duration: number;
  /** Hydraulic time step, s (default 3600). */
  hydStep: number;
  /** Pattern time step, s (default = hydraulic step). */
  patternStep?: number;
  /** Pattern start offset, s. */
  patternStart?: number;
  /** Report step, s (default = hydraulic step). */
  reportStep?: number;
  /** Clock time at the start, s after midnight. */
  startClock?: number;
  /** Pattern used by junctions without their own (EPANET default "1"). */
  defaultPattern?: string;
  quality: QualityMode;
  /** Quality step, s (default 300). */
  qualStep?: number;
  /** Trace source node. */
  traceNode?: string;
  /** Chemical name and units shown in results (default Chlorine, mg/L). */
  chemical?: string;
  /** Global bulk reaction coefficient, 1/day (negative = decay). */
  bulk?: number;
  /** Global wall reaction coefficient, m/day (negative = decay). */
  wall?: number;
  /** Bulk coefficient in tanks (default the global bulk). */
  tankBulk?: number;
  /** Molecular diffusivity of the chemical, m²/s (default chlorine 1.208e-9). */
  diffusivity?: number;
  /** Quality tolerance: water parcels closer than this in quality are merged (default 0.01, as EPANET). */
  tolerance?: number;
  /** Rule step, s (default a tenth of the hydraulic step, as EPANET). */
  ruleStep?: number;
}

/** A saved long-section route: its ends, or every node on the way. `on`: shown with the others that are ticked, and printed in the report. */
export interface Profile { name: string; path: string[]; on?: boolean }

/** What electricity costs. */
export interface Tariff {
  currency: string;
  /** Price per kWh, or the price that holds where `times` says nothing. */
  price: number;
  /** Price from a time of day on: [s after midnight, price per kWh], repeated every day. */
  times?: [number, number][];
  /** Charge for the highest power taken, per kW, and the days it is paid for (default 30). */
  demandCharge?: number; billingDays?: number;
  /** Efficiency of motors and drives where a pump has none of its own (default 0.93). */
  motorEfficiency?: number;
  /** CO₂ of the electricity, kg per kWh. */
  co2?: number;
}

export interface Pipe extends Guessed {
  id: string;
  from: string;
  to: string;
  length: number; // m
  diameter: number; // m (internal)
  /** Darcy–Weisbach absolute roughness ε in mm, Hazen–Williams C or Manning n, as the friction formula of the network asks. */
  roughness: number;
  wavespeed: number; // m/s
  /** Sum of minor loss coefficients. */
  minorLoss?: number;
  /** Pressure class, m of head (for checks). */
  pressureClass?: number;
  /** Optional intermediate profile points: distance from `from` (m) and elevation (m). */
  profile?: { s: number; z: number }[];
  closed?: boolean;
  /** Drawing bend points between the two end nodes (map coordinates, m). */
  vertices?: { x: number; y: number }[];
  /** Pipe material (catalogue name, informative). */
  material?: string;
  /** Wall thickness, mm (wave speed calculator). */
  wall?: number;
  label?: string;
  /** Check valve at the start of the pipe (flow only from `from` to `to`). */
  checkValve?: CheckValveSpec;
  /** Viscoelastic wall (PE, PVC): Kelvin–Voigt creep compliances J (1/GPa) with retardation times τ (s). The wave
   *  speed is then the instantaneous one. Needs the wall thickness. */
  viscoelastic?: { J: number[]; tau: number[] };
  /** Friction multiplied by this (worked out from typed heads and flows; see engine/typed.ts). */
  fScale?: number;
  /** Typed start: flow before the event, m³/s, positive from `from` to `to`. */
  startFlow?: number;
  /** Water quality: bulk (1/day) and wall (m/day) reaction coefficients for this pipe (default the global ones). */
  bulkCoeff?: number;
  wallCoeff?: number;
}

/** How a check (non-return) valve closes. 'ideal' shuts the instant flow reverses, so it never slams.
 *  The others let reverse flow build up first, which is what causes check-valve slam:
 *  'delay' starts closing a set time after the flow reverses; 'velocity' starts closing when the reverse
 *  velocity reaches a set value; 'dynamic' takes that reverse velocity from the manufacturer's dynamic
 *  characteristic (reverse velocity at closure vs. deceleration of the flow). */
export interface CheckValveSpec {
  mode: 'ideal' | 'delay' | 'velocity' | 'dynamic';
  /** 'delay' mode: time from flow reversal to the start of closure, s. */
  delay?: number;
  /** Time the disc takes to close once it starts, s (0 = instant). */
  closeTime?: number;
  /** 'velocity' mode: reverse velocity at which the disc closes, m/s. */
  reverseVelocity?: number;
  /** 'dynamic' mode: [deceleration m/s², reverse velocity at closure m/s] from the manufacturer. */
  dynamic?: [number, number][];
  /** Head difference needed to open it again, m. */
  openHead?: number;
  /** Time the disc takes to open, s (0 = at once). */
  openTime?: number;
  /** Valve bore, m (defaults to the pipe, valve or pump discharge pipe diameter). */
  diameter?: number;
  /** Loss coefficient fully open (a pipe check valve adds this loss; for pumps and valves it shapes the closure). */
  kOpen?: number;
}

export type ValveLaw = 'area' | 'gate' | 'globe' | 'ball' | 'butterfly' | 'needle' | 'curve';

/** Control valve that holds a set point (pressure reducing, pressure sustaining, flow control). */
export interface ControlValve {
  type: 'PRV' | 'PSV' | 'FCV';
  /** PRV: downstream pressure head, m. PSV: upstream pressure head, m. FCV: flow, m³/s. */
  set: number;
  /** During the transient: true = keeps acting with the response below; false = locked at its steady opening. */
  active?: boolean;
  /** Time constant of the valve's response, s. */
  responseTime?: number;
  /** Fastest full stroke (closed to open), s. */
  strokeTime?: number;
}

/** Discharge to atmosphere at a node: an orifice or blow-off that opens at a set time, or a rupture disk
 *  that bursts at a set pressure (closed in steady state). While it is open and the pressure is below that of the air outside,
 *  air comes in through it, and water leaves again only when that air is out. */
export interface Outlet {
  diameter: number;
  cd?: number;
  trigger: 'time' | 'pressure';
  /** 'time': when it starts to open, s. */
  time?: number;
  /** Opening time, s (0 = instant). */
  openTime?: number;
  /** It runs before the event and closes at `time` over `openTime`, instead of opening (orifice only). Without `time` it stays open. */
  closes?: boolean;
  /** Air that stands in the pipe at the outlet when the run starts, m³ (an empty branch that fills). */
  initialAir?: number;
  /** 'pressure': bursting pressure head, m. */
  burstHead?: number;
  /** Rating curve instead of an orifice: [pressure head m, flow m³/s] fully open. */
  curve?: [number, number][];
}

export interface Pump extends Guessed {
  id: string;
  label?: string;
  from: string; // suction node
  to: string; // discharge node
  /** Head curve at rated speed (m³/s, m): one point (duty), three (shutoff, rated, maximum flow) or as many as the maker gives. */
  curve: [number, number][];
  /** Flow at best efficiency, m³/s (default: the middle point of a three-point curve, see dutyPoint). */
  bepFlow?: number;
  /** Best efficiency (0–1) at the rated point. */
  efficiency: number;
  /** The maker's efficiency at different flows at rated speed: [m³/s, 0–1]. Used for the energy of a day; without it a parabola through
   *  the best point is used. */
  efficiencyCurve?: [number, number][];
  /** Efficiency of motor and drive (0–1), for the energy taken from the grid. Default: that of the electricity settings. */
  motorEfficiency?: number;
  /** Rated speed, rpm. */
  speed: number;
  /** Pump + motor rotating inertia, kg·m². */
  inertia: number;
  /** Non-return valve on the discharge (prevents reverse flow). */
  checkValve: boolean;
  /** How the pump's check valve closes (default ideal). */
  checkSpec?: CheckValveSpec;
  on: boolean;
  /** Constant-power pump (EPANET POWER), kW. The head curve is then H = P / (ρ g Q). */
  power?: number;
  /** Valve on the discharge that is driven with the pump: it opens when the pump starts and closes when it stops. */
  controlValve?: PumpControlValve;
  /** The pump hangs in the water of the tank or well it draws from: no suction pipe, a short rotor and little inertia. */
  submersible?: boolean;
  /** Four-quadrant behaviour in the surge run: reverse flow and reverse rotation (turbining) after a trip,
   *  for pumps without a non-return valve or with a slow one. 'generic' derives the four quadrants from the pump
   *  curve; 'suter' uses the manufacturer's or a published Suter characteristic. */
  fourQuadrant?: 'generic' | 'suter';
  /** Suter characteristic: θ in degrees (0–360), WH = h/(α²+v²), WB = β/(α²+v²), normalised on the rated point. */
  suter?: { theta: number[]; wh: number[]; wb: number[] };
  /** A ratchet or the like keeps the rotor from turning backwards; water can still run back through the pump that stands. */
  noReverse?: boolean;
  /** Variable-speed drive holding a pressure: the steady speed is found to meet the set point, and during the
   *  surge run a PI controller keeps adjusting it (unless the pump trips). */
  vsd?: VSDControl;
  /** This element stands for several equal pumps in parallel; curve, inertia and power are those of one pump. */
  group?: PumpGroup;
  /** Motor for a pump start: the speed then follows the motor torque curve and the inertia instead of a set ramp. */
  motor?: MotorStart;
}

/** Pump control valve (hydraulic or motor driven), part of the pump. */
export interface PumpControlValve {
  /** Closing time when the pump stops, s, and the wait before it begins (default 0). */
  closeTime: number; closeDelay?: number;
  /** Opening time when the pump starts, s (default: as closing), and the wait from the start of the pump (default: until it is at speed). */
  openTime?: number; openDelay?: number;
  /** Controlled stop: the valve closes first, the pump is switched off once it is shut. A power failure cannot wait for that. */
  valveFirst?: boolean;
  law?: ValveLaw;
  /** Bore, m (default: the discharge pipe) and loss coefficient fully open (default 1.5). */
  diameter?: number; kOpen?: number;
}

/** Induction motor start-up: torque–speed curve and the starter. */
export interface MotorStart {
  /** Direct on line, star–delta or soft starter (voltage ramp). Default direct on line. */
  starter?: 'dol' | 'starDelta' | 'soft';
  /** Torque–speed curve: [speed / rated speed, torque / full-load torque]. Default: a typical design-B motor. */
  curve?: [number, number][];
  /** Full-load torque, N·m (default: the pump torque at its rated duty). */
  ratedTorque?: number;
  /** Star–delta: speed fraction at which it switches to delta (default 0.8). */
  switchSpeed?: number;
  /** Soft starter: initial voltage fraction (default 0.35) and ramp time to full voltage, s (default 10). */
  softInitial?: number;
  softRamp?: number;
}

/** Friction formula: Darcy–Weisbach (roughness in mm), Hazen–Williams (C) or Manning (n). */
export type Friction = 'DW' | 'HW' | 'MN';

/** Several equal pumps in parallel, drawn and entered as one: a lead pump and those that join it. */
export interface PumpGroup {
  /** Pumps that can run, the lead pump included (stand-by pumps are not counted). */
  units: number;
  /** Pumps that run before the event. Without it: all of them, or with a variable-speed drive as few as hold the set point. */
  running?: number;
}

export interface VSDControl {
  /** Node whose pressure is controlled. */
  node: string;
  /** Pressure set point at that node, m of head. */
  setPressure: number;
  /** Hold this flow through the pump (all pumps of a group together), m³/s, instead of the pressure. */
  setFlow?: number;
  /** Proportional gain, speed fraction per m (default 0.02). */
  kp?: number;
  /** Integral time, s (default 5). */
  ti?: number;
  minSpeed?: number;
  maxSpeed?: number;
  /** Fastest change from 0 to 100 % speed, s (default 10). */
  rampTime?: number;
  /** Keep controlling during the surge run (default true). */
  active?: boolean;
}

export interface Valve extends Guessed {
  id: string;
  from: string;
  to: string;
  diameter: number; // m
  /** Loss coefficient fully open. */
  k0: number;
  /** Initial opening, 0–1 (relative effective area). */
  opening: number;
  /** Acts as a non-return valve (closes on reverse flow). */
  check?: boolean;
  /** How a check valve closes (default ideal). */
  checkSpec?: CheckValveSpec;
  /** How flow area follows the stroke: 'area' (opening = effective area), a typical curve for the valve type,
   *  or 'curve' (the manufacturer's curve in `lawCurve`). */
  law?: ValveLaw;
  /** Manufacturer's characteristic: [stroke 0–1, relative flow area or Cv/Cv(open) 0–1]. */
  lawCurve?: [number, number][];
  /** Control valve (PRV / PSV / FCV). Its opening is found in the steady state. */
  control?: ControlValve;
  /** Set internally for the valve that models a pipe's check valve. */
  owner?: string;
  /** Set internally: the float valve of a tank, and the water levels between which it closes. */
  float?: { tank: string; start: number; closed: number };
  /** Fixed restriction (inline orifice): drawn and listed as an orifice; it is a valve that is never operated. */
  orifice?: boolean;
  /** Pressure-breaker valve: a fixed head drop (m) whatever the flow (EPANET PBV). */
  pbv?: number;
  /** General-purpose valve: head loss curve [flow m³/s, head loss m] (EPANET GPV). */
  gpv?: [number, number][];
  /** Hydro turbine: modelled through its wicket gates (a valve whose fully open loss passes the rated flow at the
   *  rated head); the runner speed is found from the power balance after a load change. */
  turbine?: TurbineSpec;
  label?: string;
}

export interface TurbineSpec {
  /** Rated net head across the turbine, m. */
  ratedHead: number;
  /** Rated flow, m³/s. */
  ratedFlow: number;
  /** Efficiency at the rated point (0–1). */
  efficiency: number;
  /** Synchronous speed, rpm. */
  speed: number;
  /** Turbine + generator inertia, kg·m². */
  inertia: number;
  /** Speed governor: after a load rejection the gates follow a PI controller on the speed (instead of a set
   *  closure), limited by the fastest closing time. */
  governor?: { kp?: number; ti?: number; closeTime: number };
  /** Torque the generator still takes after a load rejection: [time from it s, N·m] (default none, only windage and friction). */
  loadTorque?: [number, number][];
  /** Runner characteristic in the surge run: flow and efficiency change with the unit speed ν = (n/n_r)/√(H/H_r),
   *  so the flow falls (Francis) or rises (Kaplan) as the unit speeds up after a load rejection, and the
   *  efficiency falls to zero at runaway. Without it the turbine passes flow like a valve (gate opening only). */
  characteristic?: TurbineCharacteristic;
}

export interface TurbineCharacteristic {
  /** Typical forms by machine type, or a table. */
  kind: 'francisLow' | 'francisHigh' | 'kaplan' | 'pelton' | 'table';
  /** Runaway unit speed at full gate, ×rated (default by type). */
  runaway?: number;
  /** table: [ν, flow factor, efficiency factor] (factors relative to the rated point). */
  table?: [number, number, number][];
}

export type EventKind = 'pumpTrip' | 'valveClose' | 'valveOpen' | 'none';

export interface TransientEvent {
  kind: EventKind;
  /** Ids of the pumps or the valve involved. */
  targets: string[];
  start: number; // s
  /** Valve stroke duration, s. */
  duration?: number;
  /** Final opening for valve events. */
  finalOpening?: number;
  /** Closure law exponent: 1 = linear area, 2+ = gate-valve-like (most flow cut late). */
  exponent?: number;
  /** Valve events: operating curve [time from start s, stroke 0–1] (overrides duration / final opening). */
  curve?: [number, number][];
  /** Valve closures: the valve pauses while the pressure just upstream of it is at or above this value, m. This is what an
   *  altitude or control valve with a pressure-limiting pilot does. */
  hold?: number;
  /** The operation is started by a pressure instead of a clock: when the pressure at `node` rises to `above` (or falls to
   *  `below`), m, at the earliest at `start`; it then begins after `delay` seconds. It takes over from an earlier operation of the same valve or pump. */
  when?: { node: string; above?: number; below?: number; delay?: number };
  /** Pump events: 'trip' = power failure, speed falls by inertia; 'ramp' = controlled stop (VFD), speed
   *  forced linearly to zero over `duration`; 'start' = pump start, off in steady state and speed raised
   *  linearly to full over `duration`. */
  /** 'speed' = the drive follows `curve` ([time from start s, speed / rated speed]); 'torque' = the drive gives the torque of
   *  `torque` and the speed follows from it, the pump and the inertia. */
  pumpMode?: 'trip' | 'ramp' | 'start' | 'speed' | 'torque';
  /** Pump groups: how many of the running pumps the operation takes (default all of them). */
  units?: number;
  /** Pump events 'torque': [time from start s, torque of the motor N·m]. */
  torque?: [number, number][];
  /** Valve events on turbines: load rejection (generator disconnects, gates close) or load acceptance (gates open). */
  turbineOp?: 'rejection' | 'acceptance';
}

/** Time-varying head at a reservoir boundary (tide, wave, sloshing tank, upstream pump station). */
export interface HeadSchedule {
  mode: 'sine' | 'table';
  /** 'sine': amplitude (m) and period (s); phase in degrees. */
  amplitude?: number;
  period?: number;
  phase?: number;
  /** 'table': [time s, change of head from the steady level m]. */
  table?: [number, number][];
}

export interface Settings {
  friction: Friction;
  /** Simulation length, s. */
  duration: number;
  /** 'auto' (default): the run goes on, beyond `duration` if need be, until nothing that can still happen would change the
   *  answer; 'fixed': exactly `duration`. */
  runLength?: 'auto' | 'fixed';
  /** Longest run the program may choose by itself, s (default 3600). */
  maxDuration?: number;
  /** Maximum allowed wave-speed adjustment (fraction). SurgeSpace default 0.005 (0.5 %). */
  maxAdjust: number;
  /** Upper limit on computational reaches (performance). */
  maxReaches: number;
  /** Pipes whose wave travel time is below this (s) are modelled as rigid water columns. 0 = auto. */
  rigidTravel: number;
  /** Unsteady friction (Brunone–Vítkovský with Vardy's coefficient). */
  unsteadyFriction: boolean;
  /** Free gas void fraction for the discrete gas cavity model (at atmospheric pressure). */
  gasFraction: number;
  /** Demands follow pressure (orifice law) during the transient. */
  pressureDependentDemand: boolean;
  /** Steady and extended-period demand model (EPANET 2.2): demand-driven (default) or pressure-driven, where a
   *  junction receives D·((p − pMin)/(pReq − pMin))^pExp between the two pressures. */
  demandModel?: 'DDA' | 'PDA';
  /** The surge run starts from the steady state worked out here ('solved', default) or from the heads and flows typed in
   *  (`startHead` of the nodes, `startFlow` of the pipes; see engine/typed.ts). */
  start?: 'solved' | 'typed';
  pdaMin?: number;
  pdaReq?: number;
  pdaExp?: number;
  /** Emitter (leakage, sprinkler) exponent: Q = C·p^γ (default 0.5). */
  emitterExp?: number;
  /** Minimum allowed pressure head, m (checks). */
  minPressure: number;
  /** Margin the engineer wants above `minPressure` when protection is designed, m (default 0: the cheapest that holds). */
  pressureMargin?: number;
  /** Liquid (default water at 20 °C). */
  fluid?: FluidSpec;
  /** Site elevation above sea level, m (sets the atmospheric pressure). Default 0. */
  siteElevation?: number;
  /** Maximum allowed pressure head, m (checks; pipe class is used when not given). */
  maxPressure?: number;
  /** Number of animation frames kept (default 600). */
  frames?: number;
  /** How finely the surge is calculated (accuracy.ts). 'auto' (default): the time step is halved until the highest and lowest
   *  pressures change by less than `accuracyTarget`; 'quick', 'standard', 'high': one run at that fineness; 'exact': every
   *  pipe exactly as drawn; 'custom': `maxAdjust`, `maxReaches` and `timeStep` as set. */
  accuracy?: 'auto' | 'quick' | 'standard' | 'high' | 'exact' | 'custom';
  /** A pump that has stopped, once its check valve has shut: 'both' (default) runs it both ways where it matters and shows the
   *  worse; 'passes': the valve opens again when the suction stands above the delivery; 'shut': it lets nothing through until the
   *  pump runs again. */
  stoppedPump?: 'both' | 'passes' | 'shut';
  /** Accepted change of the extreme pressures when the time step is halved, m (default 0.5). */
  accuracyTarget?: number;
  /** Air that comes in at an air valve: 'follow' (default): the water surface is followed down the pipe on each side of the valve;
   *  'valve': all of it is taken to stand at the valve. */
  airFront?: 'follow' | 'valve';
  /** Computing time the automatic level may use, s (default 300). */
  accuracyTime?: number;
  /** Largest time step, s ('custom'). */
  timeStep?: number;
  /** Calculation engine for the surge run: 'wave' (method of characteristics with column separation, default) or
   *  'rigid' (rigid water columns: slow events, mass oscillation, long runs). */
  engine?: 'wave' | 'rigid';
}

/** Details printed on the report's title page. */
export interface ReportInfo {
  projectNo?: string;
  client?: string;
  preparedBy?: string;
  checkedBy?: string;
  revision?: string;
  notes?: string;
  /** Report narrative in Markdown (may be drafted by the AI copilot and edited by the engineer). */
  narrative?: string;
  narrativeByAI?: boolean;
}

export interface Network {
  name: string;
  description?: string;
  report?: ReportInfo;
  nodes: NetNode[];
  pipes: Pipe[];
  pumps: Pump[];
  valves: Valve[];
  event: TransientEvent;
  /** More operations in the same run (each with its own targets and timing), e.g. a pump trip followed by a
   *  valve closure. The engine applies all of them; the first one is `event`. */
  extraEvents?: TransientEvent[];
  settings: Settings;
  /** Unit system for display (the model is always stored in SI). */
  units?: 'SI' | 'US';
  /** Cases: named variants of the model (each a full snapshot), managed in the Cases manager. */
  cases?: ModelCase[];
  /** Id of the active case. */
  activeCase?: string;
  /** A protection design given in the project's documents (a supplier's sheet, an earlier report): tested with the others. */
  proposal?: { name: string; from: string; vessel: SurgeVessel };
  /** Saved long-section routes. */
  profiles?: Profile[];
  /** Background picture under the drawing (site plan, aerial photo, scanned drawing), placed by its corners. */
  background?: BackgroundImage;
  /** Only in the network that is calculated: nodes left out because nothing joins them to a source (engine/active.ts). */
  leftOut?: string[];
  /** Drawings, GIS layers and pictures under the model. They belong to the project: all cases have the same. */
  backdrops?: Backdrop[];
  /** Extended-period simulation: patterns, controls and settings (daily operation, tank levels, water quality). */
  patterns?: TimePattern[];
  controls?: SimpleControl[];
  /** Rule-based controls, checked every rule step of the extended-period run. */
  rules?: ControlRule[];
  eps?: EPSSettings;
  /** Price of electricity, for the cost of a day of operation. */
  tariff?: Tariff;
  /** Notes written on the drawing (map coordinates, m). */
  annotations?: { id: string; x: number; y: number; text: string }[];
  /** Basis of the model when it was built from documents: each value and where it came from (document, page or
   *  cell, the engineer, or an assumed typical value). Shown in the report. */
  sources?: { what: string; value: string; from: string }[];
  /** What the import of the model's file read, put in and left out (app/receipt.ts). */
  receipt?: import('../app/receipt').Receipt;
  /** Extreme heads another program found for this model, kept to compare with (app/otherResults.ts). */
  reference?: import('../app/otherResults').OtherResults;
  /** Named selection sets (from queries or picks). */
  selectionSets?: { name: string; query?: string; refs: { type: 'node' | 'pipe' | 'pump' | 'valve'; id: string }[] }[];
  /** AI copilot conversation kept with the project (text only). */
  copilot?: { role: 'user' | 'assistant'; text: string }[];
  /** Coordinate system of the model coordinates (for basemaps and terrain). */
  crs?: { kind: 'utm'; zone: number; south: boolean } | { kind: 'webmercator' };
  /** Live and historian data: the source (no password is stored) and the tag-to-element mapping. */
  scada?: { source?: { kind: 'mqtt' | 'bridge'; url: string; topics?: string[]; username?: string }; tags: { tag: string; element: string; quantity: 'pressure' | 'head' | 'flow' | 'level' | 'status' | 'speed'; scale?: number; offset?: number }[] };
}

/** A file shown under the model: a CAD drawing or GIS data as light vectors (app/backdrop.ts), or a picture. */
export interface Backdrop {
  id: string; name: string; kind: 'cad' | 'gis' | 'picture'; on: boolean; opacity: number;
  /** Where the file itself says it lies, m; then moved by dx, dy and scaled about its lower-left corner. */
  x0: number; y0: number; x1: number; y1: number; dx: number; dy: number; scale: number;
  layers?: BackdropLayer[];
  /** Lines in one colour, or (`own`) in the colours of the drawing. */
  color?: string; own?: boolean;
  /** Hide the drawing's texts. */
  noText?: boolean;
  /** A picture as a data URL, with its credit line. */
  src?: string; attribution?: string;
}
export interface BackdropLayer { name: string; on: boolean; color?: string; count: number; /** Packed lines and points, from the lower-left corner. */ lines?: string; dots?: string; /** x, y, height, angle (degrees), words. */ texts?: [number, number, number, number, string][] }
export interface BackgroundImage {
  /** Image as a data URL. */
  src: string;
  /** Map coordinates of the lower-left (x0, y0) and upper-right (x1, y1) corners, m. */
  x0: number; y0: number; x1: number; y1: number;
  opacity: number;
  visible: boolean;
  /** Credit line of a web basemap (shown on the drawing). */
  attribution?: string;
}

/** A named variant of the model (what-if): stored as a full copy so it can be run and compared on its own. */
export interface ModelCase {
  id: string;
  name: string;
  notes?: string;
  /** The model of this case (without its own cases list). For a child case it is resolved from the parent. */
  model: Omit<Network, 'cases' | 'activeCase'>;
  /** Names given to this scenario's own sets of data, by group (app/alternatives.ts). */
  altNames?: Record<string, string>;
  /** Parent case: this case inherits everything it does not change itself. */
  parent?: string;
  /** Groups of data this case shares with another case (app/alternatives.ts): group → case. */
  share?: Partial<Record<import('../app/alternatives').Group, string>>;
  /** What this child case changes relative to its parent. */
  diff?: CaseDiff;
}

/** Differences of a child case: element properties changed (null = property removed), elements added and removed,
 *  and other model fields replaced. */
export interface CaseDiff {
  nodes?: CaseListDiff;
  pipes?: CaseListDiff;
  pumps?: CaseListDiff;
  valves?: CaseListDiff;
  fields?: Record<string, unknown>;
}
export interface CaseListDiff {
  changed?: Record<string, Record<string, unknown>>;
  added?: unknown[];
  removed?: string[];
  order?: string[];
}

/** All operations of a run: the main event plus the extra ones. */
export const allEvents = (net: Pick<Network, 'event' | 'extraEvents'>): TransientEvent[] => [net.event, ...(net.extraEvents ?? [])].filter((e) => e && e.kind !== 'none');

/** Lowest pressure recommended for a new project, m gauge. The limit itself belongs to each project (settings.minPressure). */
export const RECOMMENDED_MIN_PRESSURE = -3;
export const defaultSettings = (): Settings => ({
  friction: 'DW',
  duration: 60,
  maxAdjust: 0.005,
  maxReaches: 60000,
  rigidTravel: 0,
  unsteadyFriction: true,
  gasFraction: 1e-7,
  pressureDependentDemand: true,
  minPressure: RECOMMENDED_MIN_PRESSURE,
});

export const area = (d: number) => (Math.PI / 4) * d * d;
