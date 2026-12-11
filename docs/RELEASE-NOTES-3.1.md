# SurgeSpace 3.1 — release notes

## For the Store listing ("What's new in this version")

SurgeSpace 3.1:
• Autopilot: describe the system in your own words (English or Arabic) and drop the documents. SurgeSpace reads them, asks only what blocks the model, builds and checks it, runs every credible surge case, designs and ranks the protection by cost, and writes the report in your language.
• A new, calmer workspace: five stages (Build, Operate, Run & Results, Protect, Report), a ribbon for each stage, a results summary strip, a File screen, and clearer pressure colours.
• Runs check themselves and lengthen until the surge has settled (a vessel's return swing, air leaving the high points), so late low pressures are no longer missed. Vessel sizing, the optimiser and the Autopilot use these runs.
• Least-cost protection also chooses each vessel's starting gas volume.
• Pressure control valves hold their set point down to zero flow; pipe forces from every time step; collapse peaks reported as a range.
• Free plan: test the air valve plan in surge runs on your own models up to 25 pipes.
• Clearer pressure-class units when reading documents; more settings available to the copilot and scripts.

## In full

### Autopilot
- Describe the system in any language and drop the drawings, long sections, data sheets and schedules. SurgeSpace
  reads them with your AI account, asks only what blocks the model, builds it, checks it against the documents, runs
  the standard surge cases (power failure of all and of one pump, controlled stop, pump start, valve closures and
  openings, turbine load rejection), designs the protection (air valves, vessels, flywheels, feed tanks, slower
  closures, stronger pipe class), ranks the options by cost with editable unit rates, checks the choice against
  uncertain inputs, and writes the report (English or Arabic; print to PDF or Word). The result opens as a project
  with a case for every surge case. Part of SurgeSpace Pro and the 14-day evaluation.

### Interface
- Five workflow stages with their own tools and result tabs; a summary strip of the run (highest and lowest
  pressure, vapour cavities, slams, design checks); a File screen; the project overview with the next step.
- Selection in blue, the brand orange only on Run; pressure colours that read at a glance (blue to 90 % of the
  pipe class, then amber and red; below zero amber to red); labels that avoid each other; light, dark and Arabic.

### Engine and analysis
- Run length: every run checks that it was long enough — extremes still growing, a vessel or tank that has not swung
  out and back, or air still moving at an air valve — and lengthens itself (up to 30 minutes of simulated time).
  The run log says by how much; set that length in Run Setup to keep it.
- Vessel sizing searches quickly, then checks the answer on a run long enough for the slow swings and grows it if
  needed. The optimiser chooses each vessel's starting gas fraction (25–80 %) and keeps refining until no device can
  be removed or made smaller.
- Pressure reducing and sustaining valves acting in the surge run hold their set point as the flow falls to zero.
- Pipe forces are taken at every time step, so short pulses are not missed.
- Where the water column separates, the uncertainty analysis adds half the time step, quasi-steady friction and ten
  times less free gas, and reports the collapse peak as a range.

### Examples
- Rising main: now 500 L/s at the pumps' 74 m duty point as its description says, a 240 s run, and a 50 m³ vessel
  (the earlier 30 m³ was too small once the run covers the air leaving the high point). Town supply: 160 s.

### Documents, copilot and scripts
- Pressure class: the unit comes from the field or the text (PN16, 16 bar, 160 m); a bare number is read as bar
  only when it is a standard PN rating, and the model notes say so. CSV import takes the unit from the column header.
- New settings: control valve type, acting in the surge run, response and stroke time; non-return valve dynamic
  curve, delays and bore; demands following pressure in the surge run; free gas; "surge run from" a time of the day.
- The manual and tutorials link to worked surge examples.

### Plans
- Free plan: the air valve plan can be tested in surge runs on your own models up to 25 pipes (examples at any size).
  Vessel sizing, automatic air valve sizing, the optimiser and the Autopilot remain in Pro and the evaluation.
