# SurgeSpace user manual

SurgeSpace analyses water hammer (hydraulic transients) and the daily operation of water systems: pump trips and
starts, valve operations, surge protection, tank levels, pressures through the day and water quality. This manual
follows the order of a typical study.

## 1. The workspace

| Area | What it holds |
|---|---|
| Title bar | The logo (back to the start page), the menus (File opens the file screen), Save, Undo and Redo, the project name, Autopilot, the command search (Ctrl+K), the Copilot and the licence |
| Stage row | The five stages of a study: **Build · Operate · Run & Results · Protect · Report**, each ticked when done, with the next step on the right (for example "2 checks fail → Protect") |
| Ribbon | The tools of the stage, large buttons for the main ones, short lists for related ones (Tanks ▾, Valves ▾, More ▾), and **Run surge** always on the right |
| Left pane | **Explorer** (every element by type), **Operations** (what happens in the surge run), **Library** (saved element types). It folds to a strip while the results show on a laptop; ‹ folds it, › opens it |
| Results summary | After a run: highest and lowest pressure, vapour cavities, slams and design checks, each green, amber or red; click one to see it on the drawing |
| Drawing | The network on a grid, a background picture or a street/satellite map; results coloured on the pipes; the legend in the tool row |
| Splitter | Drag the bar between the drawing and the charts to share the height; double-click to reset. The three buttons at the right of the tabs show the drawing only, both, or the charts only |
| Playback bar | Along the bottom once there are results: play, the time, the rise and drop of the whole system over time (click anywhere to go there), the highest rise and the deepest drop with their times, and the speed (Auto plays the active part of the run in about 20 s) |
| Right pane | **Properties** of the selected elements (with nothing selected: in Build the **key data** of the study, each value marked entered or assumed; after a run, **what happened** and what to do next), **Copilot** (AI) |
| Results dock | The tabs of the stage: Build (long section, data sheets), Operate (scenarios, surge events, fill and drain, daily operation, live data), Run & Results (long section, pressure map, time histories, checks, pipe forces, tables), Protect (compare options, what if, uncertainty, checks), Report. Each stage opens on the tab last used there; the run log opens from the status bar |

Colours: orange marks only the main action (Run) and the active stage; blue is selection; green, amber and red mean
pass, warning and fail. On the drawing, pressure runs from light to dark blue up to 90 % of the pipe class, amber to
the class and red over it; below zero it turns grey, amber below the −5 m limit and red at vapour pressure. The
change from steady runs blue (drop) through grey to orange (rise).

Start: SurgeSpace opens on the **start page**: new model, wizard, model from documents, open or import, your recent
projects (with a picture of each), the last session and the examples. The logo in the title bar or File → Start page brings it back; untick
"Show this page when SurgeSpace starts" to go straight to the workspace. Help → Take the tour (or the invitation in the status bar) gives a one-minute
tour of the workspace. **Ctrl+K** opens the command palette: every menu command, element and setting by name.

Language: View → Language (English or العربية; the Arabic interface is right to left, with the menus, panels,
dialogs and report in Arabic). Units: Tools → Units (SI or
US customary; the model is always stored in SI). Every change can be undone (Ctrl+Z).

### Licence, and the free licence for students and teachers

Press the plan name at the top right (or Tools → Licence) for the licence window: the plan of this computer, a licence code to
activate, the 14-day evaluation and requests.

**Students, teachers and professors** have every feature free for a year, on two computers. Choose **Student or teacher? Free
for a year** (also on the start page), give your name, university and university e-mail, and type the code that arrives there.
With the address of a university we know the licence starts at once; otherwise we look at the application ourselves and
SurgeSpace unlocks by itself once it is approved. The licence is for teaching, study and research: reports, the client page
and the Word file carry the line “Academic licence – not for commercial use”.

- **Second computer:** enter the licence code from the e-mail there.
- **New computer:** apply again with the same e-mail. It takes the place of the one not used for longest, once in 30 days.
- **Renewal:** from 30 days before the end, **Renew for a year** in the licence window. If you do not renew, the Free plan
  goes on and your projects stay.
- **Your opinion:** after five runs a small card asks once how it is going. The form is always under **Tell us**.

## 2. Building a model

### Enter the data once, in one place
Draw the line (reservoir, then click from point to point), put the pump on it, and stop. The long section opens under
the drawing and the right pane lists the **key data**: water levels, pump duty, pipe material and size, levels and
length. Values you have not entered are **assumed**: they are shown in grey on an amber field. The first run asks for
them once; results that stand on assumed values are marked *Preliminary*, on screen and in the report. "The rest is
right as it is" confirms what is left.

- **Long section:** drag a point up or down, double-click the pipe to add one, type levels in the table (Enter moves
  down), or paste two columns (chainage, level) from a spreadsheet: the line takes that length and every node its level.
  The dashed green line is the hydraulic grade before the event and follows as you edit.
- **Pump:** the duty flow and head are enough. The curve (shut-off at 133 % of the head, run-out at 150 % of the flow)
  and the inertia (Thorley) follow from them; replace them with the manufacturer's data under Properties.
- **Pipe:** the material sets the roughness and the wave speed; the wave speed follows the diameter and wall unless you
  enter your own.
- A tank drawn beside the line and joined to nothing is pointed out, with a button to join it.

### Other ways to start

- **Wizard:** File → New model wizard. Choose a pumped rising main or a gravity main, paste the long section
  (chainage, level), give the water levels, pipe size and material, the flow and the pumps or the valve. The wizard
  sets the wave speed from the material, the pump duty from the lift and friction, air valves at high points and a
  run length from the wave period, then (optionally) runs it and sizes an air vessel. Undo removes it.
- **Autopilot (the full surge study):** start page → Autopilot, or AI → Autopilot. Write how the system works in
  your own words, in any language (which line, which pumps run, levels, how it is operated, limits such as the
  minimum pressure or the pipe class), drop the drawings, long sections, pump data sheets and spreadsheets, and
  press **Start the Autopilot**. It then works on its own through seven stages, shown as a timeline with a
  plain-language log of everything it does and decides:
  1. *Brief*: your description is read (by your AI account, or by rules without one) for the language, the kind of
     system, the operations and the facts it states.
  2. *Read*: read without AI: every sheet of an Excel workbook (stations written 4+650, crown and invert levels that
     give the diameter, air valves and washouts noted in the remarks), long sections in AutoCAD drawings (DWG or DXF:
     the table under the profile), and values stated in the text of a PDF (pump duty, shut-off head, speed, pipe
     class, material). With an AI account, PDF pages are also read as images: pump curves, graphs and sketches.
     Several lines are joined by their names ("Station to connection", "connection to north tank") or, failing that,
     by their levels. A line that two documents show is built once and the two are compared; the stations where they
     differ by more than 0.5 m are listed in the result and in the report.
  3. *Ask*: values that disagree between documents (beyond 5 %) and data the model cannot be built without are
     asked in one short form, each with the reason and a suggested answer. A value nearly every source agrees on is taken and
     noted without asking; a level read off a graph is offered as the suggestion. Everything else takes a typical value and
     is listed as an assumption. This is the only time it stops.
  4. *Build and verify*: the model is built (a single main, a network from a DXF plan, or from schedules), the
     health check fixes what it can, and the model is checked against the documents.
  5. *Cases*: the credible cases for the system: power failure of all running pumps and of one pump, a controlled
     stop, a pump start, closure and opening of the main valves, turbine load rejection; each runs for at least ten
     wave round trips.
  6. *Protect*: air valves, an air vessel (sized and grown until it passes), a dipping-tube tank open to the air, the
     tank the documents propose, flywheels, a feed tank, slower
     closures, a stronger pipe class, and combinations when nothing passes alone, each tested against every case,
     costed from the unit rates (editable before the start, or afterwards to rank again) and ranked by cost, then
     margin. The choice is checked with uncertain inputs (wave speed, inertia, a tank 20 % smaller) and
     enlarged until it holds; the water balance and a run with finer time steps are reported.
  7. *Report*: written in the language of your description (Arabic right to left): summary, the system as
     described, sources, questions and assumptions, the model checks, the cases, the options compared, the
     recommendation with its results and robustness, and the detailed report of the governing case as an appendix.
     Save it as PDF, print it, or save it as a Word document (charts as pictures, headings and page numbers in place).
  The result screen shows the recommendation, every case with and without it, the options compared, the
  assumptions and the checks. **Open the recommended model** opens it with every case as a scenario, to run,
  play and check yourself. The Autopilot proposes; the engineer decides. It needs SurgeSpace Pro or the evaluation.
- **Model from documents (AI):** start page → Build from drawings with AI, or AI → Model from documents. Five
  steps:
  1. *Documents*: drop the drawings (PDF or images), long sections, pump data sheets, spreadsheets (Excel/CSV) and
     DXF. Spreadsheets with chainage/level, pipe (from, to, length) or pump curve (flow, head) columns are read at
     once without AI; drawings and other files are read by your AI account (Read with AI). Each PDF page is sent as
     images plus its exact text, so numbers on vector drawings are read exactly.
  2. *Review*: every item read (long-section points, reservoirs and tanks, pumps, pipe data, valves, air valves,
     washouts, design data) is listed with its source — file, page and box on the page, or the cell — and a
     confidence. Click an item to see its box on the page; accept, edit or reject it. Accept all with confidence
     ≥ 70 % for a quick pass.
  3. *Missing data*: what the documents do not give is asked for (critical items first). Answer, use the typical
     value (then listed as an assumption), or add the data sheet and the AI reads it.
     A pump curve on a data sheet — a table, or a graph the AI reads point by point — is fitted and used in the
     model, and checked against the stated duty point. Without AI, **Digitise a pump curve** on any page: click two
     labelled points on each axis and give their values (flow in L/s, m³/h, US gpm or m³/s; head in m, ft, bar or
     kPa), then click along the curve.
  4. *Build and check*: choose **Single main from the long section** or, when a plan drawing (DXF) is among the
     documents, **Network from the plan drawing**. For a plan: tick the pipe layers (guessed from the layer names,
     or given by the AI), say what each symbol block is (air valve, line valve, check valve, pump, reservoir, tank,
     washout, hydrant — guessed from the block names, or given by the AI), and Read the plan. Lines become pipes
     (lines ending on another line are joined there), symbols become devices where they sit, texts next to the
     lines give levels (IL, CL, RL; GL less 1.2 m cover) and sizes (DN…), and missing levels are filled in from the
     neighbours. Drawings in feet (US) are recognised from the header or from sizes written in inches; their levels
     are read in feet. Tanks and reservoirs take their water level from a TWL/WL text next to the symbol. Then set
     each open end as a source (with its water level), a demand or a closed end, give the network demand to spread by
     pipe length if the drawing has none, and build. Pumps are turned to lift from the lower source, non-return
     valves to the flow.
     **Network from schedules or a scanned plan**: node schedules (id, x, y, level, demand, type) and link schedules
     (id, type, from, to, length, diameter, roughness, status) are read from Excel/CSV without AI; a scanned plan is
     read by the AI junction by junction and pipe by pipe. Lengths written are used; the others are measured on the
     plan at the scale the written lengths give.
     For a single main: the basis of the model is shown with the source of every value (green from a document, blue
     entered by you, orange assumed). Build the model, then the checks compare it with the documents: flow against
     the design flow, steady pressure along the line (a high point above the grade line is flagged), pressure class
     and velocity. Air valves shown on the drawings are placed at their chainage.
  5. *Protection*: an air valve plan following AWWA M51 practice — high points, decreases in upward slope and
     increases in downward slope, long runs (600 m spacing), the pump discharge and points above the steady grade
     line — each sized so the inflow at 35 kPa vacuum passes the gravity draining flow and the outflow at 14 kPa
     the filling flow. On a network the plan covers the mains from a chosen size (DN250 by default). Test the plan in surge runs: before and after (lowest pressure, largest vapour cavity, air
     valve slams); valves that slam become anti-slam (three-stage). For a pumped system, Size the air vessel finds
     the smallest vessel at the pump discharge that keeps every point above the minimum pressure and within class,
     with the plan in place. Open the model with the plan and the vessel.
  The documents session stays while the app is open. The basis of the model appears in the report (section 3.6).
- **Draw:** place a Reservoir / Tank (R), pick Pipe (P) and click from point to point; Shift+click adds bends.
  Placing a pump, turbine or valve: click a **junction** to put it in the junction's place (the junction becomes the
  inlet; a new outlet node takes the downstream pipes, by the steady flow after a run, else the pipes drawn leaving
  it), click a **pipe** to split it there, or click **empty space** for the element on its own with an inlet and an
  outlet node to draw pipes to. Shift+click two nodes to connect them directly. Devices (air vessel, air valve,
  standpipe…) go on a junction, split a pipe, or sit on a new node of their own the same way; a source placed on a
  junction turns it into the source.
- **Properties:** each element opens with its key figures (a pump's duty flow and head, shaft power, inertia; a
  pipe's length, diameter, wave speed and 2L/a; a source's water level, bottom and depth). Curves — pump head,
  valve characteristics, operating curves, long sections, level schedules, air valve curves, motor torque — are a
  table with a live chart: type in the cells (Enter adds a row), paste rows straight from Excel, remove a point with
  ×. A pump curve can also be made from its duty point (shut-off at 133 % of the duty head, run-out at 150 % of the
  flow), and after a run the duty point is marked on the chart. A source's water level must be above its bottom:
  raising the bottom past the water carries the water up with it, and the Health Check stops a run otherwise.
- **Import:** File → Import (EPANET .inp with tanks, patterns, controls and rules; a Bentley model database,
  `name.wtg.sqlite`, with pipes, wave speeds, pumps and their valves, control and check valves, air valves, tanks, surge vessels,
  surge valves, discharges to the open air, turbines with their gates and load, and each scenario's operations; spreadsheets of nodes and
  pipes; a long section; DWG or DXF), File → Import GIS layers (shapefiles, all files of the layers together or in a zip, or GeoJSON; field names are matched, pipes are
  parted where others join them, and what the files do not say is marked as assumed).
- **From a description:** ask the Copilot, for example "Build a 5 km DN600 rising main from the sump at 95 m to a tank
  at 147 m with a high point of 146 m at 2.6 km, two pumps 250 L/s at 74 m". Attach a PDF data sheet or drawing to
  have its values read.
- **Map and terrain:** View → Map and terrain. Choose the coordinate system (UTM zone), place a street, satellite or
  topographic map under the model, and take node elevations or pipe long sections from terrain data (10–30 m
  accuracy: use survey levels for design).
- **Library:** save a pump, valve, air valve, vessel or pipe type once and apply it to any selection; generic air
  valves and typical pipe types are included; export the library as a file to share it.
- **Model Health Check** (Analysis menu or ribbon) lists problems with the element they concern; most have a fix
  button, and Fix all applies every suggested fix in one undo step.

## 3. Elements

| Element | Key data |
|---|---|
| Reservoir / tank | Water level; optionally a head schedule (tide, upstream station) or, for daily operation, a storage tank (levels, diameter) |
| Junction | Elevation, demand (with a pattern for daily operation), emitter (leakage, sprinkler, hydrant: Q = C·p^γ), protection devices |
| Pipe | Length, internal diameter, roughness (ε or C), wave speed (calculator in Tools → Catalogues), pressure class, long section, non-return valve, viscoelastic creep (PE/PVC) |
| Pump | Head curve (shut-off, duty, run-out), efficiency, speed, inertia (Thorley estimate offered), non-return valve, pump group (several equal pumps as one element; all or some can trip), variable-speed drive holding a pressure or a flow, four-quadrant behaviour (generic or Suter data), motor start (direct on line, star–delta or soft starter, with a torque–speed curve) |
| Valve | Diameter, loss, opening, characteristic (gate, globe, ball, butterfly, needle or manufacturer curve), check valve; control types PRV, PSV, FCV; pressure-breaker and general-purpose valves |
| Turbine | Rated head and flow, efficiency, speed, inertia (load rejection and acceptance), speed governor, runner characteristic (Francis, Kaplan, Pelton or a table: flow and efficiency change with speed) |
| Protection devices | Air vessel (shape, bladder, dip tube, inlet bypass), air valves (double, three-stage anti-slam, vacuum breaker, release-only, manufacturer curves), surge tank (plain, variable area or differential with riser and ports), feed tank, anticipator valve (low and high set points, closing by time or by the pressure, when it may open again), relief valve (opening and closing time, closing pressure, back pressure), blow-off, burst disc |

## 4. Surge analysis

While the analysis runs, the run screen shows its stages (steady state, surge run, design checks) and the pressure
envelope growing along the main line; Cancel stops it. A run started with Run (or F5) then plays out from t = 0
in the Surge view: the head moves along the long section, the peak and the lowest head build up as the waves
travel (the final maximum and minimum heads appear when the playback reaches the end), and the graphs draw each
history up to the present moment. In the envelope views (Max, Min) the results sweep along the pipes; vapour
cavities show as bubbles on the drawing; moving the mouse over the long section marks the same point on the
drawing and the other way round.

The **long section** shows the head, or the pressure (switch at its top right). Red along the pipe marks where the
pressure falls below the limit, purple where it passes the pipe class; the highest and lowest points are labelled.
Beside it, **Pressure over time** shows one point: the lowest-pressure point at first. Choose another in the list above
it, pull the blue marker in the section, or press *Pick on the drawing* and click any pipe or node; a ring on the
drawing shows where the point is. The button with the two ends of the route opens its settings; **Pick route** draws the
route on the network click by click, also into a branch, and *Finish and save* keeps it under a name. Click a name in the legend to hide or show that line, drag across a chart to zoom in, double-click to
zoom out. Run on a model with no operation asks what happens in the run (power failure, a valve closing, something
else, or the steady state only).

A lowest pressure of about **−10.1 m** is the vapour pressure: almost a full vacuum, at which water boils at 20 °C at
sea level. Pressure cannot fall below it, so many different faults end at the same number. The checks say how large
the vapour cavities became; small bubbles do little harm, but the pipe is at its limit there and needs protection.

Pressure map → 3D stacks the pressure along the route over time. File →
Export surge animation (video) records about 20 seconds of the animation as a WebM film. In Daily operation, Play
the day colours the drawing hour by hour with the tank levels.


1. **Operations** (left pane): pump trip, controlled stop or start, valve closure or opening (linear, by exponent or
   by a stroke curve), turbine load rejection or acceptance. Several operations can run in one case.
2. **Run Setup** (Analysis): simulation time, friction, what a stopped pump does, surge engine, liquid and site elevation, accuracy, design
   limits, units, element defaults.
   - *Wave engine* (default): method of characteristics with column separation (discrete gas cavity model) and
     unsteady friction. Use it for every fast event.
   - *Rigid-column engine*: incompressible water columns. Use it for slow operations, surge tank and vessel mass
     oscillation, long runs and quick screening. It handles models of thousands of pipes.
   - *Demand model*: demand-driven (demands always met) or pressure-driven (EPANET 2.2: a junction gets its full demand
     above the required pressure and none below the minimum), for the steady state and daily operation.
   - *Run length*: Automatic (default) lets the run stop only when nothing more can change the answer: the operations have
     ended, the extremes no longer change at any point, vessels and tanks have swung out and back, no vapour cavity or air
     pocket is left that could still strike, and no tank is about to run dry or overflow. *At least* and *At most* set the
     bounds. What comes later than the longest run is named with its time and size. *Fixed* keeps your own length, and
     the checks say if it was too short.
   - *Accuracy*: a table shows each level on your model before you run: time step, change of the wave speeds (maximum,
     mean, RMS), calculation points and computing time. **Automatic** (default) halves the time step until the highest and
     lowest pressures change by less than 1 m (you can set it) and shows every step it tried. *Quick*, *Standard*,
     *High* and *Exact geometry* are one run each; *Custom* takes your own time step and limits.
   - *Not proven yet*: every check passes, but a longer or finer run could still change that. One click gives it more time.
   - *Demands during the surge run* can follow pressure (orifice law); from a script: `set_run_settings`
     `surge_pressure_dependent_demand`.
3. **Run** (F5). Results: the map coloured by maximum, minimum or steady pressure, or animated; the long-section
   profile with envelopes, vapour pressure and pipe class; graphs at any element; result tables; design checks with
   the element at fault; the run log.
4. **Protection:** size an air vessel or air valves automatically (Protection sizing), let the genetic algorithm find
   the least-cost set of devices — optionally choosing the pipe pressure classes or diameters at the same time
   (Analysis → Optimise protection and pipe classes / diameters) — or ask the Copilot to design the protection.
   The optimiser also chooses each vessel's starting gas fraction (25–80 %), and its final polish keeps going until
   no device can be removed or made smaller.
5. **Uncertainty:** re-runs with wave speed ±10 %, stroke ±20 % and inertia ±15 %, and reports the worst case and
   the range. Where the water column separates it also re-runs at half the time step, with quasi-steady friction and
   with ten times less free gas: the peak when a cavity collapses depends on these modelling choices (unsteady
   friction damps the spikes; most series codes use quasi-steady friction and give higher peaks), so quote the range.
6. **Scenarios:** keep variants side by side (with/without a vessel, closure times, one or two pumps…), under Operate →
   Scenarios. *Overview* is the tree, with what each scenario changes from the one it builds on. *Alternatives* shows which
   scenarios work with the same demands, pumps, protection and so on: the same letter is the same data, and a click gives a
   scenario the data of another. *Active elements* ticks what is in use in which scenario. *Results* compares them after a
   run, which uses the spare processor cores. A **child** keeps only its own changes: a correction made later in its parent
   flows into it unless the child changed that same property. The scenario being edited is chosen in the title bar.

> **Worked examples** on abokhatwa.com, each with a Script console run and the numbers it prints: [which scenario governs](https://abokhatwa.com/surge-scenarios-pump-stations.html), [wave speed](https://abokhatwa.com/wave-speed-surge-analysis.html), [pump trip data](https://abokhatwa.com/pump-trip-data-inertia-specific-speed.html), [time step and convergence](https://abokhatwa.com/surge-model-time-step-convergence.html), [sizing a vessel](https://abokhatwa.com/surge-vessel.html), [air valves](https://abokhatwa.com/air-admission-networks.html), [choosing protection](https://abokhatwa.com/choosing-surge-protection.html), [sensitivity and uncertainty](https://abokhatwa.com/surge-sensitivity-uncertainty.html), [pressure limits](https://abokhatwa.com/surge-envelope-pipe-pressure-limits.html). The whole reading order is the [surge analysis course](https://abokhatwa.com/surge-course.html).

### Surge events, checks and protection
- **Operate → Surge events:** the cases a surge study normally covers for your system. Run them all to get one table of
  lowest and highest pressure, cavities and the result; *Open* sets one in the model.
- **Checks:** what fails comes first, with **why** it happened (from the figures of the run), **Show me** (the place and
  the moment) and the usual cure.
- **Protect → Compare options:** air vessel, air valves, both, flywheels, feed tank and slower closures are designed,
  tested against every case, costed with your unit costs and compared. Pick a card to see it against the unprotected
  line, then *Use this design*. The designs are searched with wave speeds adjusted by up to 2 %; the recommended one is
  confirmed at the model's own accuracy.
- **Air in the pipes** (Run & Results). For each air valve that let air in: how much, how far the water drew back, and whether the
  design flow leaves the air there or carries it off, and to where. "What if the air moves" runs the operation again with the air
  going along with the water, also with the pumps started again after a time you give. Run Setup chooses whether the water
  surface is followed down the pipe (default) or the air is taken to stand at its valve.
- **Lines that empty by gravity.** When the highest point of a line is above its outlet, the water runs out after a stop
  whatever air vessel is fitted. SurgeSpace says so, leaves out the closed air vessel and compares what lets air in where
  it does no harm.
- **Dipping-tube tank:** Properties of an air vessel → *Dipping tube, open to the air*. When the water falls below the
  tube, outside air enters and the tank feeds the line at atmospheric pressure; when it rises, the air above the tube
  end is trapped and cushions the return. No compressor.
- **Tank filled from the top:** Properties of a tank → *The pipe fills this tank from the top*, with the inlet level.
- **Water balance:** every run compares the water that entered and left with what the pipes, tanks and air pockets hold;
  the difference is one of the checks.
- **Protect → What if:** one input changes step by step (vessel volume, inertia, stroke time, diameter, a water level…)
  and the lowest and highest pressures are drawn against it, if you like for three values of a second input. The panel
  says from where every check passes; click a point to use its value.
- **Time histories:** pressures, flows, speeds and forces stacked over one time axis. *Keep this run to compare* draws
  the next run beside this one; scenarios of the project can be added too.
- **Pressure map:** distance across, time up, colour for the change of pressure: every wave is a slanted band.
- **Pipe forces:** the axial force on each straight section over time and its frequency content; export the histories
  for a stress program.
- **Operate → Fill and drain:** how long filling takes, how high the air pressure climbs, how hard the water strikes when
  each air pocket closes, and the vacuum while draining. A slow, rigid-column calculation, not a surge run.
- **Report:** the report itself, following the model, with PDF, print, Word and web page, and a page for the client that
  plays the surge in any browser.

## 5. Daily operation (extended period) and water quality

Results dock → Daily operation.
- **Tanks:** place a Tank (key G) or set the type of a reservoir to Tank. Its form has the levels, the diameter or a table of volumes, the overflow, and a filling pipe of its own: into the water or from above, with or without a float valve.
- **Electricity:** price of a kWh, prices by the hour, the charge for the highest power and the efficiency of each pump by its flow give the energy and the cost of a day and a year.
- **Patterns:** demand multipliers per step (a typical residential day is offered); assign them to junctions or set
  a default pattern.
- **Controls:** switch pumps, pipes and valves at a time, every day at a clock time, or when a tank level or a node
  pressure passes a value; rule-based controls (IF / AND / OR / THEN / ELSE / PRIORITY) in EPANET syntax.
- **Quality:** water age, trace from a source, or a reacting chemical (chlorine: bulk and wall decay; boosters).
- **Results:** tank levels, pump flows, pressures and quality at selected nodes, energy per pump, events; the map
  coloured by pressure, demand or quality at any hour; **Surge run from this hour** creates a case with the levels,
  demands and pump states of that hour.

> **Worked example:** [reservoir, tank or demand at the downstream end](https://abokhatwa.com/boundary-conditions-reservoir-tank.html) shows how much the end condition of a surge run moves the peak.

## 6. Live and field data

Results dock → Live data.
- **Live:** an MQTT broker over WebSocket, or the SurgeSpace data bridge (`bridge/`) for OPC UA servers and Modbus
  TCP devices. Read only: SurgeSpace never writes to the plant.
- **Tag mapping:** link each tag to an element and quantity, with scale and offset to SI.
- **Set model to live state:** source and tank levels, pumps running and speeds from the latest values.
- **Historian CSV:** compare the daily-operation model with field records (bias, RMS, correlation), use a measured
  level as a source's head during a surge run, and calibrate roughness (all pipes or per material) and demand.

> **Worked examples:** [surge and SCADA](https://abokhatwa.com/transient-analysis-scada.html) (what a historian records of a pump trip, and the vessel air alarm) and [field validation of a surge model](https://abokhatwa.com/surge-model-field-validation.html).

### Drawings and maps under the model
The **Maps** tab of the left panel takes DWG, DXF, shapefiles (with .dbf and .prj, or a zip), GeoJSON, Google Earth files (KML, KMZ), pictures and PDF sheets. Each can be shown or hidden, layer by layer, in one colour or in its own. A drawing lies where its coordinates say; one that lies elsewhere is put over the model and can be lined up with two points. Drawings belong to the project, not to a scenario, and change no result.

### Several scenarios
- A scenario can leave elements and devices out of use: they stay on the drawing, faint, and nothing is calculated with them (*Active elements*, right-click, or *In use* at the top of Properties).
- *Combine* makes a scenario from parts of others (the demands of one, the protection of another). A shared part follows its source until it is edited.
- A model database is opened with all its scenarios.
- Parts that no source reaches in a scenario are left out of the calculation, and the checks name them.
- The route button above the long section keeps several routes; ticked ones are shown side by side or on one chart, and printed in the report.

## 7. Reports and exchange

- **Data sheets** list every element type, and “· all fields” sheets show every field of pipes, pumps and valves
  (drives, starters, four-quadrant, creep, set points); with several elements selected, Properties → Set any field
  on the selection changes one field on all of them.
- **Detailed report** (File or ribbon): title page, AI-assisted narrative (optional), summary, input data, results
  by node and pipe, pipe forces, protection devices and slams, checks, time histories; English or Arabic; print to
  PDF or save as HTML.
- **Export:** EPANET .inp (with daily-operation data), GeoJSON with results, DXF with result layers, Excel workbook
  with all tables and time histories, envelope CSV.
- **Plug-ins** (`plugins/`): QGIS, ArcGIS Pro (Python toolbox), AutoCAD/BricsCAD (AutoLISP); MicroStation through DXF.

> **Worked example:** [the surge study report and its review checklist](https://abokhatwa.com/surge-study-report-review-checklist.html).

## 8. AI copilot

AI → AI accounts: connect your own account (Anthropic, OpenAI, Google, Azure, Mistral, DeepSeek, xAI, Groq,
OpenRouter, Together, or a free model on your computer with Ollama or LM Studio). Keys are encrypted on the device.
Nothing is sent until you ask. Replies appear as they are written. The copilot works only through SurgeSpace commands, so every change is an undo step
and every number comes from the engines. One-click tasks: explain the results, review the model, design the
protection, plan the air valves (plan_air_valves: locations, sizes and a surge test), review daily operation,
scope the surge cases, draft the report narrative. Speak instead of typing
where the system offers speech recognition.

## 9. Automation

Tools → Script console: JavaScript with `await ss.<command>({…})` for every command (see `docs/API.md`), `log()` and
`table()`. Example: a study of closure times in four lines.

## 10. Keyboard

| Key | Action |
|---|---|
| Ctrl+N / O / S | New, open, save |
| F5 or Ctrl+Enter | Run |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+A, Ctrl+D, Del | Select all, duplicate, delete |
| Ctrl+F | Find element |
| Ctrl+K | Command palette |
| S, H, F | Select, pan, zoom to fit |
| Space, ← → | Play / pause, step through the animation |
