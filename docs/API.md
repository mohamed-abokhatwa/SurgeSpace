# SurgeSpace command API

Every change to a model goes through these commands — the menus, the AI copilot and scripts (Tools → Script console: `await ss.<name>({…})`) use the same set, so every change is one undo step and every number comes from the engines. Units are SI as named in each parameter.

Generated from `src/app/commands.ts` by `scripts/gen-api.ts`.

## get_model (read only)

Read the current model: nodes, pipes, pumps, valves, operations and run settings (SI units, as named). Call this first.

## list_elements (read only)

List elements of one type with all their editable fields (for large models, page with offset).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `type` | string (node, pipe, pump, valve) | yes | Element type |
| `offset` | number |  | First row (default 0) |
| `limit` | number |  | Rows (default 100, max 500) |

## new_model

Start a new empty model (the current one can be restored with undo).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | Project name |
| `description` | string |  | Short description |

## load_example

Open a built-in example: rising, rising-bare, gravity, loop, elhazek, hydro, town, bwsn1.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `id` | string (rising, rising-bare, gravity, loop, elhazek, hydro, town, bwsn1) | yes | Example id |

## add_node

Add a junction or a fixed-level source (reservoir, sump, tank).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `id` | string |  | Id (optional) |
| `kind` | string (junction, reservoir) | yes | junction or reservoir |
| `x` | number | yes | X, m |
| `y` | number | yes | Y, m |
| `elevation_m` | number | yes | Ground / centreline level, m |
| `water_level_m` | number |  | Reservoir water level, m |
| `demand_lps` | number |  | Junction demand, L/s |

## add_pipe

Add a pipe between two existing nodes. Length defaults to the drawn distance.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `id` | string |  | Id (optional) |
| `from` | string | yes | Start node id |
| `to` | string | yes | End node id |
| `length_m` | number |  | Length, m |
| `diameter_mm` | number | yes | Internal diameter, mm |
| `roughness` | number |  | ε mm (Darcy–Weisbach) or C (Hazen–Williams) |
| `wavespeed_mps` | number |  | Wave speed, m/s |
| `pressure_class_m` | number |  | Pressure class, m head |
| `material` | string |  | Material name |

## build_line

Build a whole pipeline from a long section in one step: points by chainage and level, joined by pipes of one size. Optionally make the first and/or last point a fixed-level source. Use for rising mains and transmission lines.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `points` | array of object | yes | Long-section points in order |
| `diameter_mm` | number | yes | Internal diameter, mm |
| `wavespeed_mps` | number |  | Wave speed, m/s |
| `roughness` | number |  | ε mm or C |
| `pressure_class_m` | number |  | Pressure class, m head |
| `material` | string |  | Material |
| `start_water_level_m` | number |  | If given, the first point is a source with this water level |
| `end_water_level_m` | number |  | If given, the last point is a source with this water level |
| `x0` | number |  | X of the first point (default: right of the existing model) |
| `y0` | number |  | Y of the first point |

## add_pump_station

Add identical pumps in parallel between a suction node and a discharge node, from the duty point. Inertia is estimated from the duty if not given.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `suction` | string | yes | Suction node id |
| `discharge` | string | yes | Discharge node id |
| `count` | number | yes | Number of duty pumps |
| `duty_flow_lps` | number | yes | Flow per pump at duty, L/s |
| `duty_head_m` | number | yes | Head at duty, m |
| `shutoff_head_m` | number |  | Shut-off head, m (default 1.3 × duty) |
| `curve` | string |  | Optional full curve "L/s:m, …" (overrides duty points) |
| `speed_rpm` | number |  | Rated speed (default 1480) |
| `efficiency_pct` | number |  | Efficiency at duty (default 80) |
| `inertia_kgm2` | number |  | Pump + motor inertia per pump |
| `check_valve` | boolean |  | Discharge non-return valve (default true) |

## add_link

Add a link between two nodes: pump, turbine, lineValve, nrv, prv, psv, fcv, orifice (nrv = non-return valve; prv/psv/fcv = control valves).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `kind` | string (pump, turbine, lineValve, nrv, prv, psv, fcv, orifice) | yes | Link kind |
| `from` | string | yes | From node id |
| `to` | string | yes | To node id |
| `diameter_mm` | number |  | Valve diameter, mm |

## insert_on_pipe

Split a pipe and insert a junction, a link (pump, valve…) or a protection device at a fraction of its length.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `pipe` | string | yes | Pipe id |
| `kind` | string (junction, pump, turbine, lineValve, nrv, prv, psv, fcv, orifice, airVessel, dipTank, airValve, standpipe, feedTank, anticipator, relief, blowoff, burstDisc) | yes | What to insert |
| `fraction` | number | yes | Position along the pipe, 0–1 |

## set_properties

Change fields of one or more elements of the same type. Node fields: label, x, y, elevation, demand_lps, water_level_m, kind. Pipe: length_m, diameter_mm, roughness, wavespeed_mps, pressure_class_m, minor_loss_k, material, wall_mm, closed, check_valve. Pump: curve ("L/s:m, …"), efficiency_pct, speed_rpm, inertia_kgm2, check_valve, running. Valve: diameter_mm, k_open, opening, characteristic, set_point, check_valve. Non-return valves on pipes, pumps and valves: check_valve_mode (ideal, delay, velocity, dynamic), check_valve_dynamic ("deceleration m/s²:reverse velocity m/s, …" from the manufacturer), check_valve_delay_s, check_valve_close_s, check_valve_reverse_velocity_mps, check_valve_open_head_m.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `type` | string (node, pipe, pump, valve) | yes | Element type |
| `ids` | array of string | yes | Element ids |
| `values` | object | yes | Field → value |

## add_device

Put a protection device on a junction: vessel, dippingTubeTank, airValve, standpipe, feedTank, anticipator, relief, blowoff, burstDisc. Optional values as in set_device.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `node` | string | yes | Junction id |
| `device` | string (vessel, dippingTubeTank, airValve, standpipe, feedTank, anticipator, relief, blowoff, burstDisc) | yes | Device |
| `values` | object |  | Device field → value (see set_device) |

## set_device

Change a device on a junction. vessel: volume_m3, gas_volume_m3, connection_mm, k_in, k_out, polytropic_n, shape, dip_tube_m, tank_diameter_m, bottom_level_m, air_inlet_mm, air_outlet_mm, dip_tube_mm, bladder. airValve: type, inflow_mm, outflow_mm, small_mm. standpipe/feedTank: diameter_m, bottom_m, top_m, connection_mm, riser_diameter_m, port_area_m2, riser_top_m. relief: set_head_m, diameter_mm, open_s, close_s, close_head_m, back_head_m, opened_by, full_open_at_m. anticipator: low_set_m, diameter_mm, open_s, hold_s, closes_on, close_s, high_set_m, again. blowoff/burstDisc: diameter_mm, opens_at_s, burst_head_m.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `node` | string | yes | Junction id |
| `device` | string (vessel, dippingTubeTank, airValve, standpipe, feedTank, anticipator, relief, blowoff, burstDisc) | yes | Device |
| `values` | object | yes | Field → value |

## remove_device

Remove a protection device from a junction.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `node` | string | yes | Junction id |
| `device` | string (vessel, dippingTubeTank, airValve, standpipe, feedTank, anticipator, relief, blowoff, burstDisc) | yes | Device |

## delete_elements

Delete elements. Deleting a node also deletes the pipes, pumps and valves connected to it.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `refs` | array of object | yes | Items: type, id |

## rename_element

Rename an element; every reference to it follows.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `type` | string (node, pipe, pump, valve) | yes | Type |
| `id` | string | yes | Current id |
| `new_id` | string | yes | New id |

## set_operations

Replace the run's operations (what happens during the surge run). Kinds: pump_trip, pump_stop_ramp, pump_start, pump_speed_law, pump_torque_law, valve_close, valve_open, turbine_rejection, turbine_acceptance. Several operations of the same pump or valve follow each other in time: stop, then start again. Valve operations: duration_s = stroke time, final_opening 0–1, exponent 1 linear / 2 slow end, or curve [[t_s, stroke], …].

| Parameter | Type | Required | Description |
|---|---|---|---|
| `operations` | array of object | yes | Items: kind, targets, start_s, duration_s, final_opening, exponent, curve |

## set_run_settings

Change run settings: run_length (automatic: at least duration_s, until nothing more can change the answer, at most longest_run_s; or fixed), accuracy (automatic halves the time step until the extremes change by less than accuracy_target_m), duration_s, friction (DW or HW), min_pressure_m, pressure_margin_m (kept above min_pressure_m when protection is designed), max_pressure_m, unsteady_friction, surge_pressure_dependent_demand (demands follow pressure during the surge run), gas_fraction (free gas), stopped_pump (what a pump that has stopped does once its check valve has shut: both = run both ways and show the worse, passes = water may be drawn through it, shut = nothing passes), liquid (Water 0 °C, Water 5 °C, Water 10 °C, Water 15 °C, Water 20 °C…), site_elevation_m.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `duration_s` | number |  | Shortest (automatic) or exact (fixed) simulation time, s |
| `run_length` | string (automatic, fixed) |  | How the length is chosen |
| `air_front` | string (follow, valve) |  | Air that comes in at an air valve: follow the water surface down the pipe, or take the air to stand at the valve |
| `longest_run_s` | number |  | Longest run the program may choose, s |
| `accuracy` | string (auto, quick, standard, high, exact, custom) |  | Accuracy level |
| `accuracy_target_m` | number |  | Accepted change of the extremes when the time step is halved, m |
| `friction` | string (DW, HW, MN) |  | Friction method: Darcy–Weisbach, Hazen–Williams or Manning. Roughness is changed to the value of the same loss |
| `min_pressure_m` | number |  | Lowest allowed pressure, m |
| `pressure_margin_m` | number |  | Margin kept above it when protection is designed, m; 0 = the cheapest design that holds the limit |
| `max_pressure_m` | number |  | Highest allowed pressure, m |
| `unsteady_friction` | boolean |  | Unsteady friction |
| `surge_pressure_dependent_demand` | boolean |  | Demands follow pressure (orifice law) during the surge run |
| `gas_fraction` | number |  | Free gas void fraction at atmospheric pressure (e.g. 1e-7) |
| `stopped_pump` | string (both, passes, shut) |  | A pump that has stopped |
| `liquid` | string |  | Liquid name |
| `site_elevation_m` | number |  | Site elevation above sea level, m |
| `engine` | string (wave, rigid) |  | Surge engine: wave (all events, default) or rigid (rigid columns: slow events, surge tank mass oscillation) |
| `demand_model` | string (DDA, PDA) |  | Steady and daily-operation demands: DDA (always met) or PDA (pressure-driven) |
| `pda_min_m` | number |  | PDA: no supply below this pressure, m |
| `pda_required_m` | number |  | PDA: full demand above this pressure, m |
| `emitter_exponent` | number |  | Emitter exponent (default 0.5) |

## set_eps

Extended-period (daily operation) settings: duration_h, step_min (hydraulic step), pattern_step_min, default_pattern (for junctions without one), quality (none, age, trace, chemical), trace_node, chemical, bulk_per_day (negative = decay, chlorine typically -0.5), wall_m_per_day (negative).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `duration_h` | number |  | Duration, h |
| `step_min` | number |  | Hydraulic step, min |
| `pattern_step_min` | number |  | Pattern step, min |
| `default_pattern` | string |  | Default junction pattern id |
| `quality` | string (none, age, trace, chemical) |  | Water quality |
| `trace_node` | string |  | Trace source node |
| `chemical` | string |  | Chemical name |
| `bulk_per_day` | number |  | Bulk coefficient 1/day |
| `wall_m_per_day` | number |  | Wall coefficient m/day |

## set_patterns

Create or replace time patterns (multipliers per pattern step, repeating), e.g. a 24-value daily demand pattern. Optionally assign a pattern to junctions (or a fixed-level source head).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `patterns` | array of object |  | Items: id, factors |
| `assign` | array of object |  | Assignments |

## set_storage

Make a source a tank whose level moves with what flows in and out, in the extended-period run and in the surge run (levels in m above the tank bottom), or a reservoir again (remove: true). fills_pipe: the separate pipe that fills it (no water comes back through it); inlet_level_m: that pipe ends above the water at this level; float_start_m and float_shut_m: a float valve on it closes between these levels; overflow: a full tank spills instead of closing.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `node` | string | yes | Fixed-level source id |
| `init_level_m` | number |  | Initial level |
| `min_level_m` | number |  | Minimum level |
| `max_level_m` | number |  | Maximum level (overflow) |
| `diameter_m` | number |  | Tank diameter |
| `fills_pipe` | string |  | Pipe that fills the tank (empty: none) |
| `inlet_level_m` | number |  | Level of that pipe's end above the bottom |
| `float_start_m` | number |  | Float valve starts to close |
| `float_shut_m` | number |  | Float valve shut |
| `overflow` | boolean |  | A full tank spills |
| `initial_quality` | number |  | Initial quality |
| `remove` | boolean |  | Remove the storage |

## set_controls

Replace the simple controls of the extended-period run. Each: link (pump, pipe or valve id), status open|closed (or setting), and one trigger: at_h (hours after start), clock_h (time of day, daily), or node + op (above|below) + value (tank level m above its bottom, or junction pressure m).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `controls` | array of object | yes | Items: link, status, setting, at_h, clock_h, node, op, value |

## set_rules

Replace the rule-based controls of the extended-period run, written in EPANET rule syntax with SI values (levels, heads, pressures m; flows L/s; times h:mm). Example: "RULE 1
IF TANK T1 LEVEL BELOW 2
AND SYSTEM CLOCKTIME >= 22:00
THEN PUMP PU1 STATUS IS OPEN
PRIORITY 1".

| Parameter | Type | Required | Description |
|---|---|---|---|
| `text` | string | yes | Rules text |

## run_eps (read only)

Run the extended-period simulation (daily operation: tank levels, pump cycling, pressures through the day, water quality). Returns a summary: tank level ranges, pump hours and energy, lowest and highest pressures with times, quality ranges, events.

## optimise_protection

Least-cost surge protection by a genetic algorithm: chooses sizes (or none) for candidate air vessels and air valves — and optionally the pressure class or diameter of the pipes — so the pressure limits are met, judging every design with a full surge run. Without candidates it uses vessels at pump discharges and air valves at high points. The starting gas fraction of each vessel (25–80 %) is chosen too, and the run is lengthened until the slow swings are captured. Applies the best design. Takes from seconds to a few minutes.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `candidates` | array of object |  | Items: node, kind, options |
| `pipes` | string (none, class, diameter) |  | Also choose pipe pressure classes (class) or diameters (diameter) |

## skeletonise

Simplify the model: merge pipes in series through plain junctions (same diameter and material; the junction stays as a profile point) and optionally trim small dead ends. keep = node ids that must stay.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `keep` | array of string |  |  |
| `trim_below_mm` | number |  | Trim dead ends below this diameter (0 = off) |

## health_check (read only)

Check the model for errors and implausible inputs before running.

## query_elements (read only)

Find elements by data and results, e.g. "pipes where diameter_mm < 200 and material = PVC", "nodes where max_pressure_m > 120 or min_pressure_m < 0". Highlights them on the drawing and returns the ids.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `query` | string | yes | Query text |

## create_case

Keep the current model as a case and continue in a new named copy (e.g. "Power failure, both pumps", "Valve V1 closes in 10 s"). Then change that copy (operations, devices). Cases are compared side by side in the Cases tab. With inherit, the new case is a child that keeps only its own changes, so later corrections to the current case flow into it (use it for variants of one design).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | Name of the new case |
| `notes` | string |  | What the case represents |
| `inherit` | boolean |  | Child case that inherits from the current one |

## surge_from_time

Surge run from a moment of the daily operation: makes a new case frozen at that time (tank levels, demands, pump and valve states from the extended-period run), with no patterns or controls. Then set the operation and run. Time as hours (e.g. 7.5) or clock "7:30".

| Parameter | Type | Required | Description |
|---|---|---|---|
| `time` | string | yes | Time of day: hours (7.5) or "HH:MM" |

## apply_health_fixes

Apply the suggested fix of every health-check finding that has one (or only those whose title contains `match`). One undo step.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `match` | string |  | Only findings whose title contains this text |

## run_analysis (read only)

Run the steady state and the surge simulation with the current model and operations; returns the results summary.

## get_results (read only)

Results of the last run: "summary", "nodes" (pressures at every node), "pipes" (flows and pressure envelopes), "forces" (largest unbalanced axial force per pipe for anchors and thrust blocks, kN), "air" (air let in at each air valve, how far it reached, and whether the design flow carries it off), or a list of ids.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `what` | string (summary, nodes, pipes, forces, air) | yes | What |
| `ids` | array of string |  | Limit to these ids |

## size_air_vessel (read only)

Find the smallest air vessel at a junction that keeps every point above the minimum pressure and within class (several engine runs). Does not change the model: apply the result with add_device.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `node` | string | yes | Junction id (usually the pump discharge) |

## size_dipping_tube_tank (read only)

Find the smallest dipping-tube tank (vented, no compressor) at a junction, and the tube length that serves it best, for the operation set in the model and the lowest pressure allowed in the project. Does not change the model: apply it with add_device, device dippingTubeTank.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `node` | string | yes | Junction id (usually the pump discharge) |
| `max_height_m` | number |  | Largest height the site allows |
| `max_diameter_m` | number |  | Largest diameter the site allows |
| `tube_length_m` | number |  | Tube length, when it is fixed |

## suggest_air_valves (read only)

Find high points that need air valves and the smallest standard inflow size for each (engine runs). Does not change the model.

## plan_air_valves

Air valve plan for the mains (AWWA M51 practice): high points, decreases in upward slope and increases in downward slope, long ascending or descending runs (spacing), pump discharge, points where the steady grade line is below the pipe. Each valve sized so the inflow at 35 kPa vacuum passes the gravity draining flow and the outflow at 14 kPa passes the filling flow. With test=true the plan is tested in surge runs (before and after; valves that slam become anti-slam). With apply=true the valves are added to the model (pipes split at in-pipe locations).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `spacing_m` | number |  | Largest distance between air valves on a long run (default 600) |
| `test` | boolean |  | Test the plan in surge runs (default false) |
| `apply` | boolean |  | Add the valves to the model (default false) |

## select_elements (read only)

Highlight elements on the drawing for the user (to show where something is).

| Parameter | Type | Required | Description |
|---|---|---|---|
| `refs` | array of object | yes | Items: type, id |
