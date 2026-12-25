# SurgeSpace: handover

Everything a new conversation (or developer) needs to continue SurgeSpace. No secrets are in this file.

## 1. What it is

SurgeSpace is a **water hammer / pressure surge (transient) analysis** app for pipelines and water networks, aimed at
engineers who would otherwise use the established commercial transient tools. It runs in the browser and as a desktop app
(Windows from the **Microsoft Store only**, and Mac). The owner's other engineering app is *Engineering Workspace*
(engspace.app); SurgeSpace lives on the same domain but is **kept completely separate** (own licence server, database,
hostname). Never mix the two.

- Repository: `github.com/mohamed-abokhatwa/SurgeSpace` (branch `main`)
- Owner / commit identity: `git -c user.email=mohamed.abokhatwa@hotmail.com -c user.name="Mohamed"`
- Version: **3.2.0** (tag `v3.2.0`, 25 Dec 2026: two calculations, protection compared, import receipt, KYPipe and AutoCAD 2007 files; screenshots in `store/images/v32`, Desktop builds run 18 → `SurgeSpace_3.2.18.0.msix`; Store Submission 5 sent for certification 25 Dec 2026); 3.1.0 (tag `v3.1.0`, Dec 2026); 3.0.0 on `main` (tag `v3.0.0`, 12 Nov 2026; MSIX builds are `<major>.<minor>.<run>.0`). The 3.0 Store package is
  **SurgeSpace_3.0.12.0.msix** (Desktop builds run 12, on the `store-builds` branch). Listing text and screenshots for 3.0:
  `store/microsoft-store-listing.md`, `store/images/v3/` (made by `scripts/store-shots.mjs`). Last version in the Store before
  it: 2.0.11.0.

## 1a. Version 2 workspace (branch `v2-workspace`)

The single-page app was rebuilt into a full desktop-style workspace. Engine results are unchanged (all 344 baseline
values identical; Tnet0 benchmark exact).

- **Shell**: menu bar (File, Edit, View, Model, Analysis, Results, Tools, Help), tool ribbon, Model Explorer +
  Operations (left), Properties (right), results dock (Profile, Graphs, Design checks, Data sheets, Cases, Protection
  sizing, Uncertainty, Run log), status bar with live coordinates, units and run state. Light / dark themes.
- **Drawing canvas** (`src/ui/Canvas.tsx`): real map coordinates, world grid, snap, scale bar, north arrow,
  background picture (site plan / aerial). Tools for every element: draw pipes node-to-node with bends (Shift+click),
  click a pipe to split it or insert a pump / valve / device, drag nodes and bends, box select (Shift+drag),
  double-click a pipe to add a bend, right-click menus, undo / redo, duplicate, find.
- **Elements** (`src/app/elements.ts`, own names): Junction, Fixed-Level Source, Varying-Level Source (sine or time
  table), Pipe, Pump, Line Valve, Non-Return Valve, Pressure Reducer, Pressure Sustainer, Flow Limiter, Inline Orifice,
  Air Vessel, Air Valve, Open Standpipe, Feed Tank, Anticipator Valve, Relief Valve, Timed Blow-off, Burst Disc.
- **Operations**: any number per run (`Network.extraEvents`), each with its own pumps / valves and timing.
- **Cases**: named full-copy variants in the project file; run all and compare side by side.
- **Data sheets**: every element type and node / pipe results; sort, filter, edit, paste from Excel, CSV export.
- **Units**: SI / US with flow and pressure unit choice (`src/app/units.ts`); the model is always stored in SI.
- **Run Setup**: liquids catalogue (water 0–100 °C, sea water, brine, fuels) and site elevation feed the engine
  (`applyFluid` in `types.ts` sets density, vapour pressure, viscosity and atmospheric head per solve);
  design limits (max pressure cap), animation frames, element defaults.
- **Catalogues**: pipe materials, liquids, wave speed calculator (Korteweg with restraint, thick-wall correction).
- **Model Health Check** (`src/app/health.ts`) before every run; **Graph builder** for any element variable.
- **Hydro turbine** (`Valve.turbine`, `turbineSpeeds` / `turbineK` in `analysis.ts`): modelled through its wicket
  gates (a valve sized to pass the rated flow at the rated head); runner speed from the power balance after a load
  rejection (windage ~1 % rated); overspeed design check; example "Hydropower plant · load rejection".
- **Contours** (`src/app/contours.ts`): IDW grid masked to the network, marching squares (View → Contours).
- **Report in display units** (`ReportOptions.units`); device detail rows stay in SI.
- **Store builds**: the Windows job also force-pushes the MSIX to the `store-builds` branch, so it can be fetched
  with git when the Actions API is not reachable.
- Tests: `tests/workspace.test.ts` (33 tests: multi-operation runs, fluid/site, head schedule, editing operations,
  units, wave speed, health check).

## 1b. Version 3 program (branch `v3-program`)
Plan and status: `docs/MASTER-PLAN.md` (agreed 11 Nov 2026). Slice 1 delivered the command layer, field schema, project
file versions and AI release 1 (bring-your-own AI account with 13 providers, copilot, one-click tasks, document reading,
report narrative). AI keys never leave the device except to the provider the user chose. Slice 2 added the extended-period
and water-quality engines (validated against EPANET 2.2), the rigid-column engine, four-quadrant pumps, variable-speed
drives, pipe forces, skeletonisation, protection optimisation, live SCADA data (MQTT; OPC UA and Modbus through `bridge/`),
GIS/CAD exchange and plug-ins (`plugins/`). Later slices added: differential surge tanks, motor start-up torque curves,
turbine runner characteristics, pipe class / diameter optimisation, child cases stored as differences, streaming copilot
replies, the New model wizard, Arabic panel contents, schema-driven data sheets and bulk edit, a Playwright click-through
test, the QGIS plug-in tested inside QGIS 3.34, and the DXF audited by ezdxf (all in CI). Status: `docs/MASTER-PLAN.md`.
Hardening: tests on every push, a results baseline for the examples, emitters and pressure-driven demand (validated
against EPANET 2.2), a sparse rigid-column solver for large models, independent ODE checks, and an end-to-end test of
the real desktop app (`tests/desktop-e2e.mjs`). Version 3.0.0; release notes in `docs/RELEASE-NOTES-3.0.md`.
Demo/preview builds: `npm run build:demo` (licence rules inside the app) — never edit the public key out of the source.
Open: ArcGIS Pro and AutoCAD plug-ins need testing inside those programs; shared cloud projects need a hosted service;
an Arabic-speaking engineer should review the Arabic terms; the copilot has been tested against simulated providers
and a local server, not live accounts; the v3 Store release has not been made (`v3-program` not yet merged or tagged).

## 1c. Big-app finish and AI from documents (v3-program, 11 Nov 2026)
- **Start-up and workspace**: launch screen in `index.html` (inline, kept at least 0.7 s, `src/app/boot.ts`), start page
  (`src/ui/StartPage.tsx`; recent projects in IndexedDB via `src/app/recent.ts`), tour (`src/ui/Tour.tsx`), command
  palette Ctrl+K (`src/ui/Palette.tsx`), run screen fed by progress from the engine workers (`src/ui/RunScreen.tsx`).
- **Visuals**: results sweep, vapour bubbles, drawing–profile probe (`Canvas.tsx`, `ProfileView.tsx`), waterfall
  (`Waterfall.tsx`), video export (File menu, MediaRecorder), Play the day in Daily operation.
- **Model from documents**: `src/app/intake.ts` (reading files: pdf.js renders pages and their text layer, images,
  Excel/CSV, DXF layers/blocks/texts; header rules for spreadsheets; evidence and gaps; basis with trace; build via the
  wizard; checks against the documents), `src/ai/intakeAI.ts` (one tool, `record_evidence`, per page: whole page plus
  four quadrants and the exact PDF text), `src/ui/IntakeWorkspace.tsx` (Documents → Review → Missing data → Build and
  check → Protection). The basis is stored as `Network.sources` and printed in the report (3.6).
- **Air valve plan**: `src/app/airValvePlan.ts` (AWWA M51 locations, sizes for draining and filling, apply by
  splitting pipes, surge test with anti-slam conversion), worker job `avPlan`, copilot command `plan_air_valves`.
- Tests: `tests/intake.test.ts`, `tests/avplan.test.ts`, `tests/ui-intake.mjs` (interface end to end with a stand-in
  AI server; fixture `tests/fixtures/long-section.pdf` from `make-long-section.py`), desktop end to end extended
  (launch screen under the CSP, PDF through pdf.js in the desktop app, page read by the AI through the native client).
- **Networks from plan drawings**: `src/app/planNetwork.ts` (`planToNetwork`: DXF pipe layers to pipes, tees
  joined, symbol blocks to devices, level and DN texts, levels filled from neighbours; `finishPlanNetwork`: ends as
  sources, demands or closed, operation and run length; `verifyNetwork`). Symbols and pipe layers come from the AI
  (note items with `block`/`layer` and `kind`) or from name guesses. Pump curves from data sheets: `fitPumpCurve`.
  The protection step sizes an air vessel (worker job `sizeVessel`) with the air valve plan in place.
- Plan reading checked on a real network: `tests/plan-ky4.test.ts` (KY4 drawn as a DXF by `validation/plan-dxf.ts`,
  read back and compared item by item, solved against an independent model, then air valve plan, surge test and
  vessel sizing); in the interface `tests/ui-plan-large.mjs`. Schedules and scanned plans: `networkFromItems`
  (`tests/items.test.ts`, Net3 exact). Pump curves by hand: `src/ui/CurveDigitizer.tsx` (`tests/ui-digitise.mjs`).
  Pumps on plans are turned to lift from the lower source; NRVs follow the flow.
- Open: the AI reading has been tested with stand-in AI servers only (the request format, images, text layer and
  tool replies), not yet with a live provider on real project drawings — try it with an account.

## 1e. Review fixes (27 Nov 2026)
- **"-45 m" lowest pressure**: caused by a source whose water level was below its own bottom (pressure at that end =
  level − bottom). `health.ts` now makes it a run-blocking error with a one-click fix; raising a source's bottom past
  its water carries the water up (`schema.ts` elevation setter and the Properties field). Engine unchanged (correct).
- **Playback**: a run started by Run/F5 auto-plays from t = 0 in the Surge view (`run(n, strict, play)` in App.tsx);
  the long section hides the final envelopes until the end (`scaleOnly` series in Chart.tsx hold the axes) and shows
  the building peak/lowest; graphs draw up to tNow while playing; no decorative sweep in surge views; finer frames
  (1,500 frames ≤ 200 pipes in jobs.ts; up to 121 samples per pipe on small models in transient.ts).
- **Placement** (`edit.ts`): `replaceNodeWithLink` (pump/turbine/valve on a junction: junction = inlet, new outlet
  takes the downstream pipes by steady flow or drawing direction), `placeLinkStandalone` (inlet/outlet nodes, no
  pipes), `nodeToSource`; Canvas click rules and a live hint of what a click does; Shift+click = node-to-node.
- **Properties**: hero card with key figures per element, card sections, unit chips, switches (index.css "Properties,
  refined"); `src/ui/CurveEditor.tsx` (live chart + table, Excel paste, presets) behind every PairsField and the air
  valve, surge tank area, motor torque, GPV and viscoelastic tables; pump curve from a duty point and the duty point
  of the last run on the chart.
- Store package with these fixes: Desktop builds run 14 → `SurgeSpace_3.0.14.0.msix` (store-builds branch). Upload
  that one instead of 3.0.12.0 in the draft submission (run 13 was cancelled).

## 1h. Engineer review and worked-example findings (Dec 2026)
- First review (753b711): active PRV/PSV with feed-forward + PI (no creep at zero flow); pipe forces from every time
  step (`env.force`); check valve fields in `schema.ts checkFields`; size-aware `cavityThreshold`; uncertainty adds
  half time step, quasi-steady friction and free gas ÷10 when the column separates (`tests/collapse.test.ts`).
- Run length (`transient.ts`): `settle` in the result (last growth of the extremes, device extremes, vessel/tank swing
  = two turning points or stopped moving, air left); `runTooShort`, `runSettled` (doubles up to 1800 s within 60 s of
  runtime), `withDuration` (only lengthens). Used by jobs (run, uncertainty, air valves), commands, airValvePlan,
  autopilot scenarios/protect, `sizeVessel`, `suggestAirValves`, `optimiseProtection`.
- Examples: rising main tank level 155 m → 499.5 L/s at the 74 m duty point (was 531.8 L/s), 240 s, and its vessel
  30 → 50 m³ (25 m³ gas): with a run long enough for the air at HP2600 to leave, 30 m³ gave −10 m at 130 s (the
  sizing finds 51.5 m³); town 160 s;
  hydro stays 120 s (lengthened to 960 s when run). Wizard / planner: pump trips at least 120 s.
- Pressure class: `intake.ts parseClass` (unit from the key or text; bare numbers read as PN only when a standard
  rating, with a trace note); CSV import takes the unit from the column header.
- Optimiser: `vesselGas` variable (GAS_FRACTIONS), settled runs with a growing run length, polish until no change
  (tries removal and one size down, every gas fraction), final re-check at the final length.
- Script fields: valve `control_type`, `control_active`, `control_response_s`, `control_stroke_s`; `check_valve_bore_mm`;
  `set_run_settings surge_pressure_dependent_demand, gas_fraction`; command `surge_from_time` (`app/cases.ts
  surgeFromTime`, also used by the EPS panel). PE100 catalogue note points to the viscoelastic wall.
- Speed: `runSettled` jumps straight to when the air should be gone (from its leaving rate) instead of doubling
  repeatedly; `sizeVessel` searches at the model's run length, then checks the answer on a settled run and grows it
  (×1.5, then narrows) if the slow part of the surge needs more.
- Free plan (agreed Dec 2026): the air valve plan tested in surge runs on own models up to 25 pipes (examples at any
  size) — `license/core.ts canTestAirValves`; vessel sizing, automatic air valve sizing, optimiser, Autopilot stay Pro.
- Tests: `tests/findings.test.ts`.
- **Version 3.1.0** (Dec 2026): release notes `docs/RELEASE-NOTES-3.1.md`; Store listing text updated
  (`store/microsoft-store-listing.md`: What's new, Autopilot in the description, features, certification note);
  screenshots of the new interface in `store/images/v31/` (`scripts/store-shots.mjs`, also the website shots and
  social card). Tag `v3.1.0` builds `SurgeSpace_3.1.<run>.0.msix` (Desktop builds → artifact and `store-builds`).
  Released 12 Dec 2026: pushed to `main`/`v3-program` (website live with 3.1), tag `v3.1.0` → Desktop builds run 15 →
  **SurgeSpace_3.1.15.0.msix** (also on `store-builds`) and an unsigned Mac DMG; copies in the owner's
  `SurgeSpace/release-3.1.0` folder. The Mac clone has a `github` remote (gh credentials) for pushing.
- Store: Submission 4 sent for certification on 12 Dec 2026 (3.1.15.0 replacing 3.0.12.0, the 3.1 listing text, the
  10 v31 screenshots with captions, certification notes updated under Additional Testing Information).
- Mac signing: the owner's Mac keychain holds a Developer ID Application certificate (team TV85G974U4). A signed
  universal build is made there with `APPLE_SIGNING_IDENTITY` set to that identity and
  `npx tauri build --target universal-apple-darwin --bundles app,dmg` (hardened runtime; copy in release-3.1.0/mac,
  installed in /Applications). Notarized 12 Dec 2026 with the keychain profile `surgespace` (the owner's
  app-specific password, stored by notarytool): `xcrun notarytool submit <dmg> --keychain-profile surgespace --wait`,
  then `xcrun stapler staple` on the DMG and the app; Gatekeeper: "Notarized Developer ID". Result:
  release-3.1.0/mac/SurgeSpace_3.1.0_universal_notarized.dmg. GitHub signing secrets are still empty (CI DMG unsigned).
- Open: the Autopilot takes several minutes on mains where the air valve plan splits pipes at arbitrary points —
  the exact-geometry time step then falls about twenty-fold. Snapping the valves to the surge grid was tried and
  reverted: it changed the cavity results (26 → 49 L on the rising main). A better fix is a time-step choice that
  tolerates short odd pieces (interpolation in those pipes only).

## 1i. First-use review: results view and drawing (23 Dec 2026)
From the owner's own session on the Mac (five comments with photos), replayed step by step in `tests/ui-draw.mjs`.
- Drawing: the start card shows only with the Select tool; after the first source the Pipe tool is picked; ribbon lists
  are drawn in a portal (`RibbonDrop`, `.rpop`) because `.ribbon-scroll` clips; `matchName` (edit.ts) renames automatic
  names when a node changes kind (J-n ↔ R-n) and `uniqueId` returns the first free number.
- Runs: `loads` ref counts opened models, so a run that ends after another model was opened is dropped (it used to give
  a blank model the example's results). Run with no operation opens the `whatHappens` dialog.
- Results: splitter and three layouts (`split`, `dock`), transport bar as its own row, `Fill` gives a chart its height,
  `ProfileView` head/pressure with call-outs and limit overlays, `PointHistory` beside it, `Chart` legend toggles and
  drag zoom, playback stops at `trace.fEnd`. The route is automatic until the user picks one (`routeByHand`).
- Checks: vapour pressure is named as such (`atVapour`), and a pump running beyond the end of its curve is a warning.
- Charts thin long series with `src/app/thin.ts` (lowest and highest of each pixel); taking every n-th point used to cut
  sharp peaks off the drawn lines (long section, histories, playback bar). Results and checks were never affected.
- Frames kept: 4000 up to 30 pipes (1500 before), so short pulses show in the histories.

## 1j. Easier, stronger, better looking: the 13 points (23 Dec 2026, branch `v3-program`)

Agreed with the owner ("do all the new 13 points and the previous 4"). Version still **3.1.0**; nothing released, website and Store unchanged.

- **Data state.** `guess?: string[]` on nodes, pipes, pumps, valves (engine/types.ts) lists the fields nobody entered; `app/guess.ts`
  counts, confirms and settles them (App `setNet` clears a flag when its value changes). Only elements drawn by hand are marked;
  imports, commands and the Autopilot mark nothing. Shown in `ui/KeyData.tsx`, asked once before the first run (dialog `data`),
  "Preliminary" in the stage row, the report and the client page.
- **Long section editor.** `app/section.ts`, `ui/SectionEditor.tsx` (Build, first tab; opens when the first line is drawn).
- **Protect = comparison.** `autopilot/protect.ts` split into studyBase / studyBranch / studyFinish; `client.ts runStudy` runs the
  branches in parallel workers; the Autopilot uses the same. Search at 2 % wave-speed adjustment (5 % for sizing a vessel
  with air valves in place), recommended design confirmed at the model's own accuracy. Each vessel is judged on its own
  side of the pumps (`pipesOnSide`); a long suction main that still fails gets its own vessel.
- **Cases to run** `ui/StandardCases.tsx`; **checks** with why / show / fix `app/diagnose.ts`, `ui/Checks.tsx` (no AI needed).
- **Report stage** `ui/ReportStage.tsx` (ReportDialog removed), `report/report.ts` options `include`, `preview`; **client page**
  `report/clientPage.ts` (one file, no external links). Free plan: preview shows the first pages, print/save is Pro.
- **Graphs** `ui/GraphsView.tsx` (stacked, compare with a kept run or other cases), **pressure map** `ui/PressureMap.tsx` (map and 3D).
- **What if** `app/parametric.ts`, `ui/WhatIf.tsx` (Pro); **pipe forces** `engine/forces.ts`, `ui/ForcesView.tsx`; **filling and draining**
  `engine/filling.ts` (rigid column, slow filling; not a surge run), `ui/FillView.tsx`.
- File page: exports behind one entry with cards; CSS sections appended at the end of `src/index.css`.
- Tests: `data`, `filling`, `study` (unit); `ui-draw.mjs` now does the whole job by hand (draw, enter data, run, cases, fill,
  report, compare protection, use the design).
- Known limits: unit costs are indicative defaults; cause texts are in English in the Arabic interface.

## 1k. Real projects by themselves (23–24 Dec 2026, branch `v3-program`)

After the test on a real project (three surveyed lines, 47 km). Version still **3.1.0**, nothing released.

- **Reading (no AI):** `app/intake.ts` `ruleEvidence(doc)` → `sheetEvidence` (all sheets), `sectionEvidence` (`app/longSection.ts`: rows of the
  table under a CAD profile), `textFacts` (`app/textFacts.ts`). `app/dwg.ts`: own DWG reader written from the published format (2000,
  2004, 2010–2018; 2007 is refused with advice); returns a small DXF. `app/stations.ts`. Do not bundle GPL DWG libraries.
- **Lines:** `surveyLines` (one line in two documents → `LineCheck`; a stretch in the middle of a line replaces it), `app/lines.ts`
  `linkLines`, `buildLines`. Points the AI reads off graphs are ignored when a table or drawing gives the lines.
- **Questions:** `Gap.hint` (level read from a graph), `Question.settled` (nearly all sources agree), `samePlace` compares names by consonants.
- **Model databases:** `app/sqliteRead.ts` (read-only SQLite), `app/modelDb.ts` (`.wtg.sqlite`, feet → SI); Import dialog.
- **Engine:** `series.ts`, `drain.ts`, dipping tube and `topInlet` in `transient.ts`, `result.balance`. `gate/isOpen` of an air pocket is decided once
  a step: solving and book-keeping must agree. Short pipes add `softS` storage to their end nodes.
- **Protection:** branches `dipTube`, `proposed`; `studyFinish` enlarges tanks until `check` holds; `autopilot/quality.ts` lists the checks of
  the calculation; `ui/BeforeAfter.tsx` is the figure of Protect and the Autopilot.
- **Tests:** `documents`, `realline` (unit); `real-autopilot.mjs` runs a folder of real documents for a person to judge, `CLAUDE=1` answers the app's
  AI requests through the developer's own Claude command-line sign-in (no key), `REPLAY=` repeats an earlier run. Client files are never committed.

## 1l. Results that prove themselves (24 Dec 2026)

Asked by the owner: runs were too short and could be optimistic; an accuracy option like the reference program, but smarter.
- `engine/watch.ts` (`SettleWatch`): when a run may stop. `RunOptions.until` (chooses its length, envelopes only) and `observe` (fixed length, watched).
  `runSettled` = watched run, then the same length with frames. `settle.watch`: `at`, `calm`, `seen`, `pending`, `beyond`.
- `engine/accuracy.ts`: levels, `previewLevels`, `runChecked` (what the Run button does). `gridOf` / `pickGrid` in `transient.ts` give the grid without a run.
  Settings: `runLength`, `maxDuration`, `accuracy`, `accuracyTarget`, `accuracyTime`, `timeStep`. No setting = automatic; own `maxAdjust` in older files = custom.
- `results.ts`: checks for length and time step, `verdictOpen` (a pass that could still turn). `ui/AccuracyTable.tsx`.
- Any change to `watch.ts` must pass `CACHE=/tmp/truth npx tsx validation/run-length.ts 100` (and another seed) with 0 misses.
  24 Dec 2026: 0 in 8 seeds (7, 555, 2026, 99, 4242, 31, 808, 12). Use a seed never used before to judge a change; the known ones only guard it.
- A run asked for while another is calculating replaces it (`replaceRun` in `ui/client.ts`).

## 1g. Interface redesign (4 Dec 2026)
Agreed after a review of the look ("not professional enough, not simple"): workflow stages, calm chrome, the drawing
first. Mockup first (Design canvas "SurgeSpace 4 interface"), then built:
- Tokens at the top of `src/index.css` (neutral surfaces, `--accent` orange only for Run and the brand, `--select`
  blue for selection and focus, green/amber/red for status) and the "SurgeSpace 4" sections at its end (title bar,
  stage row, ribbon, KPI strip, File screen, overview, start page). Fonts: Inter and IBM Plex Sans Arabic bundled
  (`@fontsource/inter`, `@fontsource/ibm-plex-sans-arabic`); IBM Plex Mono only for code.
- `App.tsx`: `Stage` ('build' | 'operate' | 'results' | 'protect' | 'report'), `DOCK_TABS` per stage, `goStage`,
  `openTab` (moves to the stage holding a tab), `nextStep` (the button in the stage row), a ribbon per stage with
  `RG` (group), `RS` (small stacked button) and `RibbonDrop` (`MenuBar.tsx`, a button with a short list), the KPI
  strip (`src/app/kpis.ts`), the File screen (`src/ui/Backstage.tsx`, items rendered as `.menu-item` so scripts and
  tests that click File menu items still work), the run log from the status bar, the tour invitation in the status bar.
- Drawing (`Canvas.tsx`): blue selection (`theme.sel`), wider pipes, labels with a halo that avoid each other,
  pressure scale `pressureColor(p, cls, dark)` in `ui/util.ts` (sequential blue to 90 % of class, amber, red; grey,
  amber, red below zero), change-from-steady blue–grey–orange, legend in the tool row, transport bar docked at the
  bottom, fit leaves room for the tool rows.
- Properties with nothing selected: `ModelSummary` is now the project overview with the five steps as links.
- Start page: greeting, Autopilot as the main card, five other starts, examples, licence/learn/tip.
- Tests: `tests/ui-visual.mjs` (every stage in light, dark, Arabic and at 1280 px: no sideways scroll, no overflow
  in the title bar or stage row, no overlays covering each other, contrast of the text colours, orange only on Run and
  the active stage; screenshots kept by CI as the artifact "interface-screenshots"); smoke test updated for stages.
- Version unchanged (3.0.x); the next Store package carries the new interface.

## 1f. Autopilot (Phase 7, agreed 3 Dec 2026)
The engineer describes the system (any language) and drops the documents; the app reads, asks only what blocks the
model, builds and verifies it, runs every credible case, designs and ranks the protection and writes the report in
the language of the description. Decisions: full auto, stopping only to ask; the full standard case set; ranking by
cost then margin with editable default rates; PDF (print) and Word reports.
- `src/app/autopilot/scenarios.ts`: `standardScenarios` (power failure all / one pump, controlled stop, pump start,
  closure and opening of the 3 largest valves, turbine load rejection; ≥ 10 wave round trips, ≤ 300 s),
  `runScenarios`, `summarise`.
- `src/app/autopilot/protect.ts` (+ `rates.ts`): `designProtection` tries air valves, vessel per station (sized on
  the governing case, grown ×1.5), vessel + air valves, flywheels 2/3/5×, feed tank, slower closures, vessel +
  flywheels, stronger class; ranks by cost, margin within 10 %; uncertainty check of the choice; `governingRun`.
- `src/app/autopilot/pipeline.ts`: `runAutopilot` conductor (brief → read → ask → build → cases → protect → report),
  deps injected (ai, ask, study, report, signal) so tests run it headless; `briefByRules`, `detectLanguage`,
  `conflicts` (5 %), triage of gaps into questions or assumptions.
- `src/app/autopilot/project.ts`: `autopilotProject` (recommended design on its governing case; every other case as
  a child case; the system without new protection for comparison).
- `src/ai/intakeAI.ts`: `briefAI` (record_brief tool), `extractDoc`, and the description as context in every
  extract call. `src/report/autopilotReport.ts`: English / Arabic (RTL) report, `toWordDoc`.
- `src/jobs.ts`: worker job `autopilot`. UI: `src/ui/AutopilotWorkspace.tsx` (start page card, File and AI menus;
  Pro / evaluation). Tests: `tests/autopilot.test.ts`, `tests/autopilot-pipeline.test.ts`, `tests/ui-autopilot.mjs`.
- Left: S7.8, trial on real projects with a live AI account and tuning of the reading.
- Type-check with `npx tsc -b` (the root tsconfig has references only, so `tsc -p .` checks nothing).

## 1d. Website (surgespace.engspace.app)
- Source in `website/` (see `website/README.md`): same design concept as engspace.app (Cormorant Garamond + Jost,
  champagne-gold foil, diamond ornaments) on SurgeSpace navy with the orange surge accent. Pages: home (live
  method-of-characteristics trace in `hero.js`), features, ai (model from drawings and copilot), proven, plans (no
  amounts: Free, 14-day evaluation, licence on request), download (+ what's new), docs (built from `docs/`: manual,
  tutorials, theory, API), support, privacy (includes the AI features), 404.
- Build `cd website && npm ci && node build.mjs`; check `node check.mjs` (also in the `tests.yml` ui job).
- Live since 12 Nov 2026. Hosting: GitHub Pages (source GitHub Actions) via `.github/workflows/pages.yml` (push to main touching website/ or docs/), custom domain
  from `dist/CNAME`. DNS in Cloudflare: `CNAME surgespace → mohamed-abokhatwa.github.io`, proxied (same as engspace.app).
- WhatsApp button and footer link use the founder's number, assembled in `site.js` (as on engspace.app).

## 2. Features

**Model and data**
- Network editor: nodes, pipes, pumps, valves; tables you can paste into from Excel; map with zoom and selection.
- Import: EPANET `.inp` (including check-valve pipes and PRV / PSV / FCV control valves), Excel/CSV tables,
  long-section profiles (chainage + level, nodes and air valves placed at high/low points), CAD DXF with levels.
- Export: EPANET `.inp`, envelopes as CSV, the detailed report (HTML/PDF), project files (`.surge.json`).
- Built-in examples (rising main with and without protection, gravity main, looped network, El-Hazek, BWSN-1 network).

**Events**
- Pump trip (power failure, inertia run-down), controlled stop (VFD ramp), **pump start** (speed ramp).
- Valve closure / opening by stroke time and law, or by an **operating curve** (time vs stroke, multi-stage closures).

**Engine** (`src/engine/transient.ts`, `steady.ts`)
- Steady state by the global gradient algorithm (as EPANET), including **control valves solved EPANET-style**
  (active / open / closed statuses inside one solve; 7 s on a 3,323-junction network).
- Method of characteristics on **exact geometry**: wave speeds adjusted ≤ 0.5 % ,
  very short pipes as rigid columns.
- Column separation by the discrete gas cavity model (closed form), unsteady friction (Brunone–Vítkovský, Vardy),
  gas start-up equilibrium, pressure-dependent demands, implicit device boundaries solved together per node cluster
  (Newton with a flow-space fallback).

**Protection devices** (`src/engine/devices.ts`, editors in `src/ui/DeviceEditors.tsx`, `ValveEditors.tsx`)
- Hydropneumatic tank: vertical / horizontal / sphere, gas volume or **bladder pre-charge**, dip tube, connection pipe
  inertia, separate in/out losses or check valve with bypass, polytropic gas.
- Air valves: double-acting, three-stage anti-slam, vacuum breaker, release only, manufacturer curves; every orifice
  size and Cd editable; **Treat as junction** (kept on the drawing, left out of the run).
- Open surge tank (overflow, emptying), one-way feed tank, surge anticipation valve, pressure relief valve (by size),
  **rupture disk** and **timed discharge to atmosphere**.
- **Check valves** on pumps, valves and pipes: ideal, delay + closing time, reverse velocity, or the manufacturer's
  dynamic characteristic. **Check-valve slam and air-valve slam** are detected (a·v/g, peak pressure after) and flash
  on the map; listed in Checks, history and the report.
- Valve characteristics: gate (standard table), globe, ball, butterfly, needle (typical), manufacturer curve.
- **PRV / PSV / FCV** control valves, locked at their steady opening or active with a response time.

**Results and design**
- Animated map (surge / pressure / max / min / steady), long-section profile with envelopes, timeline, time histories
  (nodes, pumps, vessels, tanks, check valves, valves, discharges, air), slam table.
- Design checks (pipe class, minimum pressure, cavities, devices, slams), uncertainty envelope (wave speed, stroke,
  inertia, time step), automatic surge vessel sizing and air valve sizing.
- **Detailed report** (Report button / Engine tab): title page, summary, profile, all inputs, results for every node and
  pipe, devices and slams, checks, time histories; print / Save as PDF or download HTML (`src/report/report.ts`).

## 3. Licensing (separate from Engineering Workspace)

- Cloudflare Worker **`surgespace-licence`**, D1 database **`surgespace-licences`**, custom domain
  **surgespace-licences.engspace.app** (admin page, privacy and support pages). Code in `licence-server/`.
- Engineering Workspace uses Worker `engspace-licences` on lic.engspace.app: **never touch it**.
- Ed25519-signed keys; the app checks in daily and a key runs 60 days ahead. Evaluations stored by one-way hash; the
  first "more time" request gets +7 days automatically. Plans: Free (examples + own models ≤ 25 pipes), evaluation
  (14 days), licensed (exports, sizing, uncertainty, report).
- App side: `src/license/` (`publicKey.ts` holds the public key and `LICENCE_API`). A **demo build** for previews: `npm run build:demo`
  (sets `VITE_LICENCE_DEMO=1`, output `dist-demo`); never blank or commit a blank `PUBLIC_KEY`.
- Secrets (`licence-server/.dev.vars`, private key) are never committed.

## 4. Desktop and stores

- Tauri 2 shell (`src-tauri/`, identifier `app.engspace.surgespace`).
- GitHub Actions `.github/workflows/desktop.yml` (manual: Actions → Desktop builds → Run workflow): runs the tests, then
  builds the **MSIX** (artifact `SurgeSpace-MicrosoftStore`) and the Mac universal DMG.
- Microsoft Store: Store ID **9NFRBFGTQBSK**, package identity `EngineeringWorkspace.SurgeSpace`, publisher
  `CN=7383AB48-1669-4729-94F1-696779C5DEAF` (Engineering Workspace). MSIX version must end in `.0`; each upload must be
  higher than the last. Listing text and screenshots: `store/microsoft-store-listing.md`, `store/images/`.
- Mac: notarization uses App Store Connect API-key secrets in GitHub (waiting for the owner's Apple Developer account).

## 5. Accuracy and tests

Run everything: `bash scripts/full-check.sh <baseline.json> <reference folder> <TSNet networks folder>`
(last run: three rounds, identical output).

| Check | Result |
|---|---|
| `tests/engine.test.ts` | 10 closed-form tests (Joukowsky 0.05 %, 2L/a, column separation, junctions) |
| `tests/devices.test.ts` | 49 device tests against theory and balances |
| `tests/valves.test.ts` | 43 tests: valve curves, PRV/PSV/FCV, operating curve, pump start, check valves and slam = a·v/g, air-valve slam, outlets |
| `tests/report.test.ts` | report builds for every example with the right numbers |
| `tests/license.test.ts` | 60 licensing tests |
| `tests/workspace.test.ts` | 33 tests: v2 workspace, engine additions, turbine, contours, US-unit report |
| Examples vs baseline | 344 values identical |
| Benchmarks Tnet0 / Tnet3 | exact / mean 1.6 m max, 0.8 m min, 92 % within 3 m |
| EPANET steady (Net3, ky4, Net6) | worst 0.012 m; control valves vs EPANET 0.005 m |
| TSNet Net3 | steady and first waves match |

Details and corrections made: `validation/README.md`.

## 6. Layout

```
src/engine/   types, hydraulics, steady (GGA + control valves), transient (MOC), devices, analysis (checks, sizing),
              prepare (pipe check valves, pump start), inp / importers, cases (examples)
src/ui/       map, profile, history, timeline, grids, device and valve editors, report dialog
src/report/   detailed report (HTML + SVG charts)
src/license/  licensing client, dialog, offline logic
licence-server/  Cloudflare Worker (licences, evaluations, admin)
src-tauri/    desktop shell
validation/   comparisons with published benchmarks, EPANET, TSNet
store/        Microsoft Store listing and images
```

Commands: `npm install`, `npm run dev`, `npx tsc -b`, `npx tsx tests/<name>.test.ts`.

## 7. Open items

- Microsoft Store 3.0 (12 Nov 2026): Submission 3 is in draft. Store listing (description, what's new, 20 features, the 10 v3
  screenshots with captions) and the certification notes (with the AI sentence) are filled in and saved. Left for the owner:
  tick the new "generative AI features" declaration in Properties, upload SurgeSpace_3.0.14.0.msix in Packages (it includes the 27 Nov review fixes; remove
  2.0.11.0), then Submit for certification.
- Microsoft Store: 2.0.10.0 failed certification on 9 Nov 2026 (policy 10.8.2: licences sold outside the Store need the "purchases without Store commerce" declaration in Properties). Fixed by ticking that declaration; all mentions of the competitor product name were removed from the app, listing and repo; resubmitted as 2.0.11.0.
- The GitHub token pasted in chat (Nov 2026) should be revoked and replaced.
- Mac: add the Apple secrets to GitHub, then run Desktop builds for a notarized DMG; decide where to host it.
- Optional: Resend key for licence e-mail alerts.
- The Cloudflare token pasted in an old chat should be revoked and replaced.
- The preview page for testing: https://claude.ai/artifact/NqHhkbwFeYWJ6RBU99zYVW (demo build: `npm run build:demo`, publish `dist-demo`).
