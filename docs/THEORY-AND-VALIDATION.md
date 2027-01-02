# SurgeSpace theory and validation

## 1. Steady state
Global gradient algorithm (Todini–Pilati), as EPANET: Darcy–Weisbach (Swamee–Jain / laminar), Manning (f = 8g n²/(D/4)^⅓) or Hazen–Williams
friction, minor losses, pump curves as EPANET interprets them (one point, three points, multi-point), control valves
(PRV, PSV, FCV) by status iteration, pressure-breaker and general-purpose valves, non-return valves, variable-speed
pumps whose speed is found (secant) to meet a pressure set point.

Emitters (Q = C·p^γ) and pressure-driven demands (EPANET 2.2: D·((p − p_min)/(p_req − p_min))^e between the two
pressures) are links to a virtual source at the node elevation, linearised in the same Newton iteration, with the
demand held at zero or in full while the pressure stays beyond the limits. In the surge engines the emitter keeps
discharging C·p^γ at every step.

## 2. Wave engine (method of characteristics)
- Characteristic equations on a fixed grid; one time step for the whole network, pipe wave speeds adjusted within a
  tolerance (default 0.5 %) and reported; very short pipes become rigid columns.
- Column separation: discrete gas cavity model (free gas fraction 10⁻⁷ by default), solved in closed form at every
  section, so vapour cavities form and collapse without spurious spikes.
- Unsteady friction: Brunone–Vítkovský with Vardy's shear decay coefficient.
- Viscoelastic pipe walls (PE, PVC): Kelvin–Voigt creep elements; the retarded strain is integrated exactly over the
  step and implicitly in the new head inside the cavity model, so it stays stable at any compliance.
- Boundary conditions solved implicitly with the connected characteristics: pumps (homologous head and torque,
  inertia run-down, controlled ramps, starts, variable-speed PI control), four-quadrant pumps (generic odd/even form
  fitted to the pump curve, or tabulated Suter WH/WB), valves (stroke laws, manufacturer curves, active control
  valves with response time: the target opening meets the set point at the present flow and is corrected by the error
  of the controlled pressure or flow, so a PRV or PSV keeps its set point as the flow falls to zero and closes rather
  than letting the zone creep up; neither passes reverse flow), check valves (ideal, delay, reverse velocity, dynamic characteristic), air vessels
  (polytropic gas, shape, bladder, dip tube, bypass), air valves (isentropic air flow, three-stage, curves), open
  and one-way tanks, anticipator, relief, outlets and burst discs, turbines (gate operation and speed). An open outlet lets
  air in when the pressure falls below that outside; the air leaves first, and in the step in which it is out the water
  has only the rest of that step, so the pressure of its arrival does not depend on the time step.
  Air that comes in at an air valve lies along the pipes that fall away from it. The water surface is followed down each of
  them (to the next low point, a branch, a device or a change of bore): the points in air are taken out of the calculation, and the
  head at the end of the column is that of the valve less the drop to the surface. Water that has come back to the crest runs
  over it into the other side. Against a rigid column over 900 s: within 1 m of 432 m; both calculations agree
  (`tests/airmove.test.ts`). `airFront: 'valve'` keeps the air at the valve, as many programs do.
  Air is not carried along in the main run. Afterwards each valve is checked against the velocity up to which a pocket holds
  its place on a downward slope, (a + 0.56 √sin S) √(gD), a = 0.45 to 0.61 by its size (Escarameia 2005, HR Wallingford; slopes
  to 22.5°, pipes to 1 m). On request the operation is run again with the air moving at the difference to that velocity
  (`airSpeed`, `airTravel`): the gas of every calculation point goes with the water, and leaves at air valves and open ends. The
  extra head loss of a pocket on a slope is reported, not added to that run.
  A relief valve lifts with the pressure, no faster than its opening and closing strokes, and keeps its lift down to its
  closing pressure; lift and pressure are found together in each step. An anticipator also opens above its high set
  point at any moment. Pressure reducers and sustainers pass no water backwards.
- Pump groups: m equal pumps that run together are one pump with m times the flow, inertia and power at the same head. With
  a drive, the steady state uses as few pumps as can hold the set point within their curves, all at one speed. Where only some of
  them trip, those and the others are two such pumps.
- Typed start: heads and flows entered by hand are kept; each pipe's friction, each valve's loss, each pump's curve and
  the demand of each point are fitted to them (`src/engine/typed.ts`), so nothing moves before the event.
- Differential (Johnson) surge tanks: the riser follows the pipe head (with its connection loss); the chamber fills
  and empties through the ports (orifice law, implicit chamber level over the step); the riser overflows into the
  chamber. Both engines.
- Motor start-up: the speed comes from the torque balance I·dω/dt = T_motor(ω) − T_pump(ω, Q), with the motor
  torque–speed curve (typical design B or a table), star–delta (torque / 3 below the switch speed) or a soft starter
  (torque ∝ V², voltage ramp). Both engines.
- Turbine runner characteristics: flow and efficiency follow the unit speed ν = (n/n_r)/√(H/H_r) (Francis low and
  high specific speed, Kaplan, Pelton or a table; efficiency zero at runaway), with the runner speed integrated in
  the time loop from the power balance and the governor acting on the gates.
- Slams at check valves and air valves are detected and reported with the Joukowsky estimate and the computed rise.

## 3. Rigid-column engine
L/(gA)·dQ/dt = ΔH − losses for each pipe, continuity at the nodes, pump speed from the torque balance and storage
devices (vessels, tanks) — solved together by Newton's method at each implicit step. No pressure waves. On large
models each Newton step eliminates the link, pump-speed and device unknowns (each local to one link or node), leaving
a sparse symmetric system in the node heads solved by preconditioned conjugate gradients; it gives the same answers
as the dense solve.

## 4. Extended period and water quality
Sequence of steady states with tank level integration, pattern steps, simple controls (time, clock, level,
pressure) with the step cut exactly at the level, rule-based controls with EPANET's rule step and premise logic,
full/empty tank handling. Water quality by Lagrangian segments (EPANET's method): age, trace, first-order bulk and
wall reactions with mass transfer (Sherwood number), completely mixed tanks, boosters and source concentrations.

Tanks: a full tank whose valve shuts lets in only what leaves it, an empty one gives only what reaches it; with an overflow the surplus spills over its weir. A filling pipe is a node of its own that never lets water back; from above, it discharges at the level of its end; a float valve closes along its law between two levels. In a surge run a full tank always spills (valves at tanks are slower than the surge) and air follows the water into the pipe of an empty one. The steady state is solved directly (sparse LDLᵀ factors of the node matrix); the 24 h of the network ky4 (959 junctions) agree with EPANET 2.2 within 0.02 m.

## 5. Validation (run in continuous integration unless a script is named)
| Check | Reference | Result |
|---|---|---|
| Steady heads and flows | EPANET 2.2 | see `validation/steady-vs-epanet.ts` (needs the reference folder) |
| PRV, PSV, FCV, PBV, GPV, TCV | EPANET 2.2 | heads within 0.003 m, flows within 0.01 L/s |
| Extended period, Net1/Net2/Net3 | EPANET 2.2 | heads within 0.04 m |
| Rule-based controls (Net1 with four rules) | EPANET 2.2 | heads within 0.008 m |
| Chlorine, Net1 | EPANET 2.2 | within 0.003 mg/L |
| Water age, Net1/Net2/Net3 | EPANET 2.2 | 95 % of values within 0.2 h |
| Transient, Net3 valve closure | TSNet | see `validation/transient-vs-tsnet.ts` |
| Transient benchmarks Tnet0, Tnet3 | published benchmark results | see `validation/README.md` |
| Joukowsky rise, wave period, line packing | closed form | engine tests |
| Surge tank mass oscillation | Jaeger's formula; wave engine | within 5 %; engines agree within 1 % |
| Pipe force on a straight pipe | ρ·a·V·A | within 12 % (line packing) |
| Variable-speed drive | set point | holds the pressure in steady state and after a demand step |
| Differential surge tank | limits: ports wide open = plain tank of full area; ports shut = riser alone | within 5 %; engines agree within 2 % |
| Motor start | final speed and duty; run-up order DOL < star–delta < soft start | speed within 3 % of rated; engines agree |
| Turbine runner characteristics | trends: Francis chokes (higher rise), Kaplan relieves (lower rise) vs a speed-independent runner | as expected; steady state unchanged |
| Pipe class optimisation | rising main | feasible, cheaper than the highest classes, higher class near the pumps |
| Emitters (leakage), Net1 over 24 h | EPANET 2.2 | heads within 0.008 m, demands within 0.003 L/s |
| Pressure-driven demand, Net1 over 24 h | EPANET 2.2 | heads within 0.007 m, demands within 0.005 L/s |
| Differential surge tank | SciPy ODE integration (independent code) | upsurge equal to 0.01 %; history within 0.06 m |
| Motor start (direct on line) | SciPy ODE integration (independent code) | rigid within 0.03 %, wave within 1.2 % (compressibility) |
| Rigid-column sparse solve | dense solve | identical results; 3,000-pipe grid at about 0.1 s per step |
| Calibration | synthetic field data | recovers roughness ×3 and demand ×1.2 |
| UTM conversion | PROJ | within 0.2 mm |
| DXF export | ezdxf (independent reader) | no audit errors |
| QGIS plug-in | QGIS 3.34 (headless) | export, SurgeSpace import and results layers |
| Network from a plan drawing (DXF) | KY4, a real distribution network (959 junctions, 1,156 pipes with 2,812 bends, 2 pumps, 4 tanks, 1 reservoir) drawn as a DXF in feet with level, size and TWL texts, symbols and clutter; compared with the network it was drawn from | 99.8 % of nodes and 99.5 % of pipes found between the right nodes; levels 99.8 % within 1 cm; sizes 99.5 %; lengths along the bends 99.8 %; sources and water levels all correct; steady heads against an independently built model: median 0.03 m, 95 % within 0.29 m (the rest is where pipes in the source data run within a metre of a junction they do not join, which a drawing cannot tell apart) |
| Network from schedules | EPANET Net3 written as node and link schedules (Excel layout) and read back by the header rules | heads equal within 0.0004 m |
| Pump curve digitised by hand | a raster graph with a known curve; a published extension-service curve (2,000 gpm at 80 ft, stated in its text) | within 0.3 units; 2,000 gpm read as 79.8 ft |
| Pump curve fitted to points | an exact quadratic | recovered exactly at shut-off, duty and end |

Reference data and generators: `validation/data/` (WNTR scripts and JSON results).

## Pipe forces and collapse peaks
- Pipe forces (unbalanced axial force between bends and pipe ends, ρgA·Δp) are evaluated at every time step inside
  the engine, so a short pulse between two saved animation frames is not missed. Checked against ρ·a·V·A for a fast
  closure, and with 9 saved frames against 2,000 (`tests/forces.test.ts`).
- Vapour cavity collapse peaks (discrete gas cavity model) depend on the grid, the wall-shear model and the free gas
  assumed. On a laboratory column-separation case the peak moves from 123 m (unsteady friction, default) to 129 m
  (quasi-steady friction) and lower or higher with the grid and the gas fraction. The uncertainty analysis runs each of
  these and reports the range (`tests/collapse.test.ts`); quote collapse peaks as a range, not one number.

## Filling and draining
Rigid water columns that grow or shrink along the long section (`src/engine/filling.ts`). Filling: the column fed at the
start obeys L/(gA)·dQ/dt = H(Q) − z − p_air/ρg − r·Q|Q| − (1+K)v²/2g with L growing (Liou & Hunt 1996); at a crest the water
spills into the next sag, whose two surfaces stay level but for the air pressures on them; each air pocket keeps its mass
less what its air valve passes (isentropic orifice, isothermal air), solved implicitly. When a pocket closes, the two columns
meet with the relative velocity Δv and the impact is a·Δv/2g (a·v/g at a closed end). Draining: the two arms of a sag run to
the outlet, Q = Cd·a·√(2gh), under the vacuum the air valves leave, not below vapour pressure. Not included: air carried
along by the water, part-full flow after a crest, and waves. `tests/filling.test.ts`: front velocity against
√(2gH/(1+K+fL/D)) (within 2 % at mid-length), filling time = volume/flow, air pressure where the valve passes the filling flow
(within 3 %), draining time against Torricelli (within 2 %), volumes.

## Force histories
F = ρgA(h₁ − h₂) over each straight section at the saved frames; checked against ρ·a·V·A for a sudden closure (within 6 %) and
against the peak followed at every time step. The spectrum is a Hann-windowed FFT scaled to the amplitude of a sine.

## Surveyed lines, open tanks and the water balance
- **Pipes in series** with the same bore, wave speed and roughness and nothing at the joint are calculated as one pipe that
  carries the survey levels, and the results are spread back (`src/engine/series.ts`). A pipe much shorter than the time
  step is a rigid column that keeps its own wave speed for its elastic storage (gA·L/a², half at each end). Against the
  same line run pipe by pipe: lowest −10.09 / −10.09 m, highest 55.77 / 55.77 m (`tests/realline.test.ts`).
- **Dipping-tube tank.** Above the tube end the trapped air follows p·Vⁿ = C. With the tube uncovered, air passes the inlet as
  through an orifice until the gas is atmospheric. An empty tank passes air to the line as an air valve does.
- **Tank filled from the top.** The line ends at the inlet level, never below it; the tank cannot feed it. When the flow turns,
  air follows the water down the pipe.
- **Draining.** A line whose highest point stands more than 2 m above its lowest outlet empties by gravity (`src/engine/drain.ts`).
- **Water balance.** Entered − left = change of elastic storage, tanks and vessels − change of vapour and air pockets. Typical
  difference: under 1 L for some 10 m³ moved.
- **A real project** (47 km, 1,027 pipes, dipping-tube tank; model of another program opened directly): steady flow 140.17
  against 140.2 m³/h; over 4,554 points the lowest heads differ by 0.8 m and the highest by 1.1 m on average (95 % within
  2.1 m; the other program's envelope includes a start-up disturbance of 1 to 2 m, ours starts from rest). 300 s of surge
  take about 3 s. After the tank runs dry the balance here stays within 1 L; the reference creates water.

## Run length and accuracy
- **Length** (`src/engine/watch.ts`). The run is looked at in windows of at least two wave round trips (or one swing of the
  slowest tank). It stops after two quiet windows: operations and pump run-down ended; no new extreme that matters
  (looking back over a fifth of the run, so slow growth counts); every vessel and tank turned twice or at rest; swings not
  building up; no tank about to run dry, take in air or overflow (from its present rate); no vapour cavity or air
  pocket whose hardest blow, a·Δv/g at the fastest it moved, could pass the extremes recorded along the line. A slow
  drift counts when, going on, it would reach the critical range. A line that drains by gravity is excused only while its
  air grows steadily. Events forecast after the longest run (default 3600 s) are named.
- **Checked against half-hour runs** (`validation/run-length.ts`) of 807 systems: 7 built-in examples and 800 generated pumping
  and gravity mains (seeds 7, 555, 2026, 99, 4242, 31, 808, 12), 0.4 to 40 km, with vessels, dipping tubes, air valves and standpipes. Compared at every point of every
  pipe. Optimistic by more than 0.5 m without saying so: **0**. The earlier rule (double the length while the overall highest
  or lowest pressure grows) was optimistic on 38 of the first 107, 22 of them by more than 20 m, mostly cavities that closed after it.
  The new rule was corrected on the way: fresh sets showed 6 misses (worst 31 m) in 642 systems. Seeds 808 and 12 were first run
  with the final rule: 0 in 200.
- **Accuracy** (`src/engine/accuracy.ts`). First order in the time step at sharp fronts: check valves that shut beside short pipes
  and air pockets that close send pulses a coarse step rounds off. Town example, lowest pressure with halved steps: −0.6, −3.1,
  −6.4, −8.9 m. Automatic halves the step until the extremes move by less than the target. If they still move when the
  time allowed is used, three times the largest change seen must fit inside the limits, or the result is shown as not proven.
  Where water boils the answer never quite settles: two halvings in a row have to agree, and every point shows the worst of the
  three finest runs. By default up to five minutes are used; lower levels are the user's choice.
- **Stopped pumps.** Once the check valve of a pump that has stopped has shut, water may be drawn through the pump again when the
  suction stands above the delivery, or the valve may stay shut. Programs differ here, and collapse pressures with them. Where
  water did pass for a while, the run is made both ways, by both calculations, and the worse is shown at every point. Where the
  passage goes on by gravity it is the supply, and is left open. Run Setup can fix either.
- **Protection** must hold in every case run to its own end, with finer time steps until the pressures settle, with uncertain wave speed and inertia and,
  for tanks, 20 % smaller. The former tolerance of 0.5 m below the limit is gone.

## Protection study
The designs are searched with the wave speeds adjusted by up to 2 % (time steps several times longer where air valves cut the
pipes); the recommended one is run again on every case at the model's accuracy, enlarged by 10 % steps if it just misses, and
then checked with uncertain inputs.
