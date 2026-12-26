# SurgeSpace: Microsoft Store listing

Store ID **9NFRBFGTQBSK** · Package identity `EngineeringWorkspace.SurgeSpace` · Publisher Engineering Workspace

Copy each block into Partner Center → SurgeSpace → Submission → the matching page.

---

## 1. Pricing and availability

| Field | Value |
|---|---|
| Markets | All markets |
| Visibility | Public audience; discoverable in the Store |
| Pricing | **Free** (licences are sold directly by Engineering Workspace) |
| Free trial | No trial (the app has its own 14-day evaluation) |
| Sale | None |
| Release | As soon as it passes certification (or a date you choose) |

## 2. Properties

| Field | Value |
|---|---|
| Category | **Productivity** |
| Subcategory | (none) |
| Privacy policy URL | https://surgespace-licences.engspace.app/privacy |
| Website | https://engspace.app |
| Support contact info | https://surgespace-licences.engspace.app/support (or support@engspace.app) |
| Game settings / Display mode | Not applicable |
| Product declarations | **Tick "This app allows users to make purchases, but does not use the Microsoft Store commerce system"** (required since Nov 2026: licences are sold on engspace.app; policy 10.8.2). Tick "tested to meet accessibility guidelines" only if you have checked it. **Keep "This product incorporates generative AI features" ticked** (the AI copilot and document reading generate text through the user's own AI account). Leave the others as they are |
| System requirements, minimum | Windows 10 version 1809 or later, 64-bit; 8 GB RAM; DirectX 9 graphics; 1366×768 display; keyboard and mouse |
| System requirements, recommended | Windows 11, 16 GB RAM, 1920×1080 display |

## 3. Age ratings (IARC questionnaire)

- Category: **Productivity / utility** ("All other app types").
- Violence, sexual content, drugs, gambling, profanity: **No** to all.
- Does the app let users interact or exchange content with other users? **No.**
- Does the app share the user's location with others? **No.**
- Does it allow purchases of digital goods? **No.** (Licences are bought outside the app.)
- Does it collect personal information? **Yes, optional:** licence and contact details that the user chooses to send. This is covered by the privacy policy.
- Unrestricted internet access (web browser)? **No.**

Expected rating: **3+ / Everyone**.

## 4. Packages

Upload **`SurgeSpace_3.3.<n>.0.msix`** (the newest one; Partner Center needs a higher version than the last upload,
3.2.18.0). It is built by GitHub Actions → Desktop builds when the tag `v3.3.0` is pushed, saved as the artifact
**SurgeSpace-MicrosoftStore** and copied to the `store-builds` branch.

- Device family: **Windows 10/11 Desktop** only.
- Remove the older package from the submission so only 3.3 is offered.
- The package declares *runFullTrust* (a standard desktop app) and *internetClient* (licence checks and the AI
  account the user connects). If certification asks why, use the note in section 7.

## 5. Store listing: English (United States)

**Product name**
SurgeSpace

**Short title** (optional)
SurgeSpace: surge analysis

**Short description** (shown on the listing; up to 200 characters)
Water hammer and surge analysis for pipelines, pumping stations, hydropower and water networks, with daily operation and an AI copilot that builds models from your drawings.

**Description** (up to 10,000 characters)

SurgeSpace is a complete transient (water hammer) and network analysis workspace for engineers who design and operate pipelines, pumping stations, hydropower schemes and water distribution networks.

Draw the system, import it, or let the AI build it from your drawings. Define what happens (pumps trip, valves close, a turbine rejects its load) and SurgeSpace shows the pressure waves travelling through every pipe, the worst pressures, the vapour cavities and slams, and the protection that fixes them. Then run the system through the day: tank levels, pump switching, pressures and water quality.

NEW IN 3.3: EVERY SCENARIO OF ONE MODEL
• With and without protection, one pump or two, today and in twenty years: a scenario keeps only what it changes from the one it builds on. Run them together, compare them, and open the one you need on the drawing.
• Drawings under the model: DWG, DXF, shapefiles, GeoJSON, Google Earth files, pictures and PDF sheets, with their layers.
• Tanks and daily operation rebuilt: separate filling pipes, pump groups, controls and patterns, electricity use and cost.

RESULTS YOU CAN TRUST
• Every run is calculated a second time by a separate program, written with another method. The result then says plainly: Verified, Check this (with the reason and the place), or Outside what has been tested.
• Runs find their own length, prove their accuracy with half the time step, and balance the water that went in, out and into store.
• If you have the results of another program for the same model, they are compared pipe by pipe.

PROTECTION, DESIGNED AND COMPARED
• Air vessels, dipping-tube tanks, one-way tanks, air valves, flywheels and slower valves: each one sized, run in every surge case, costed and ranked, with the one to choose and why.
• The recommended design must also hold when wave speed, inertia and closing times are uncertain.
• You set the lowest pressure allowed in the project and the margin to keep above it.
• Several vessels where a network needs them, tanks on the hills of a long main, and every operating moment of an irrigation network checked.

AUTOPILOT
• Describe the system in your own words (English or Arabic) and drop the documents. SurgeSpace reads them, asks only what blocks the model, builds and checks it, runs every credible surge case, designs the protection and writes the report in your language.

IMPORT WITH A RECEIPT
• Open EPANET, WaterGEMS and KYPipe models, Excel schedules, and long sections from DWG (AutoCAD 2000 to today) or DXF drawings.
• A receipt lists what was read, what was assumed and what the file holds that was not read. Protection is designed only after you have confirmed it.

BUILD THE MODEL FROM YOUR DOCUMENTS
• Drop your drawings (PDF or images), long sections, pump data sheets, Excel schedules and CAD plans (DXF).
• Your own AI account reads them; every value is shown where it came from on the page, for you to accept, edit or reject.
• Spreadsheets of nodes, pipes, long sections and pump curves are read without AI. Pump curves on any graph can be digitised by hand.
• What the documents do not give is asked for; typical values are listed as assumptions in the report.
• Plan drawings become whole networks: pipes with their bends, levels and sizes from the texts, pumps, valves, air valves, tanks and reservoirs from the symbols, in metres or feet.
• The model is built, checked against the documents, and protected: an air valve plan by AWWA M51 practice (high points, grade changes, long runs, pump discharge, sized for draining and filling), tested in surge runs with anti-slam valves where they slam, and the air vessel sized for you.

AN AI COPILOT WITH YOUR OWN ACCOUNT
• Connect Anthropic, OpenAI, Google, Azure, Mistral, DeepSeek, xAI, Groq, OpenRouter, Together, or a free model on your computer (Ollama, LM Studio). Keys are encrypted on your device; nothing is sent until you ask.
• The copilot works through the same commands you use: it builds and edits the model, runs the engines and explains the results. Every change is an undo step and every number comes from the engines.
• One-click tasks: explain the results, review the model, design the protection, plan the air valves, scope the surge cases, review daily operation, draft the report narrative.

A FULL ENGINEERING WORKSPACE
• Five workflow stages (Build, Operate, Run & Results, Protect, Report), each with its own ribbon and results; a summary strip of every run; start page with your recent projects, a one-minute tour, command palette (Ctrl+K), Model Explorer, Properties panel, light or dark theme, English or Arabic.
• Undo and redo, find, data sheets with Excel paste, bulk edit, libraries of pumps, valves, air valves, vessels and pipe types.
• SI or US units. Model Health Check with one-click fixes before every run.

EVERY ELEMENT
• Junctions, fixed- and varying-level sources, storage tanks, pipes (including viscoelastic plastic pipes), pumps with inertia, four-quadrant characteristics, variable-speed drives and motor starters, submersible pumps in their wet well, control valves that work with the pump, speed and torque laws, hydro turbines with governors, line valves, non-return valves, pressure reducing, sustaining, breaking and flow control valves.
• Protection: air vessels, air valves (double-acting, three-stage anti-slam, vacuum breaker), surge tanks (simple, throttled, differential, variable area), feed tanks, anticipator and relief valves, blow-offs and burst discs.

TWO SURGE ENGINES, AND DAILY OPERATION
• Wave engine: method of characteristics with column separation (discrete gas cavity model) for every fast event.
• Rigid-column engine for slow operations and surge tank oscillation, for networks of thousands of pipes.
• Daily operation (extended period): demand patterns, controls and rules, leakage and pressure-driven demand, tank levels, energy, water age, source tracing and chlorine.

SEE THE SURGE
• Results sweep across the network after a run; the waves travel and reflect in the animated surge view; vapour cavities show where they form.
• Long sections with envelopes linked to the drawing, a map of pressure over distance and time, stacked graphs that compare runs, slams on the drawing, and the surge animation exported as a video.
• A live report beside its options (PDF, a true Word document, or a web page), and one page for the client that plays the surge in any browser.

DESIGN THE PROTECTION
• Automatic sizing of air vessels and dipping-tube tanks, air valve planning and sizing, filling and draining of the line, what-if studies, least-cost protection by genetic algorithm (vessels with their gas volume, air valves, pipe classes or diameters), uncertainty analysis with the range of collapse peaks, pipe forces for thrust blocks.
• Design checks against pipe class, minimum pressure, column separation, device limits and turbine overspeed.

WORKS WITH YOUR DATA
• EPANET .inp files, Excel and CSV, GIS (GeoJSON, QGIS and ArcGIS Pro plug-ins), CAD (DXF, AutoCAD plug-in), street and satellite maps with terrain levels.
• Live plant data over MQTT, OPC UA and Modbus, historian files, and calibration to field data.
• A complete report in your units, with the basis of the model and every assumption.

AN ENGINE YOU CAN TRUST
• A second, separate calculation of every run, and thousands of random systems held to rules that must always be true.
• Checked against EPANET 2.2, published benchmarks, TSNet and independent ODE solutions; plan reading checked on a real 1,156-pipe distribution network. Validation summary in the theory manual.

FREE AND LICENSED
SurgeSpace is free to download. The Free plan runs all built-in examples and your own models up to 25 pipes, including the air valve plan tested in surge runs. A 14-day evaluation unlocks everything. Licences (personal or company) are available from Engineering Workspace at engspace.app; request one from inside the app. AI features use your own AI account and are billed by your AI provider.

**What's new in this version** (up to 1,500 characters)

SurgeSpace 3.3: every scenario of one model.
• Scenarios: each keeps only what it changes from the one it builds on. Run them together and compare; elements can be out of use in one scenario. All scenarios of a WaterGEMS model open with it.
• Drawings under the model: DWG, DXF, shapefiles, GeoJSON, Google Earth, pictures and PDF sheets, with layers. Pick a route or a point on the drawing.
• Tanks and daily operation rebuilt: filling pipes, float valves, pump groups, controls and patterns, electricity use and cost in the report.
• Air valves: the water surface is followed down the pipe and the report says where the air goes. Relief valves with opening and closing times.
• Reports: a true Word document with charts, headings and page numbers. Save goes back to the same file.
• The interface gone through page by page: one layout for every element, failing checks first, names that never overlap, more in Arabic.
• Corrected: air left behind when a line is filled; the collapse of a vapour cavity with a fine time step; air valve curves from model databases; the range given by a what-if study.

**Product features** (up to 20, each up to 200 characters)
1. Every run calculated twice by two separate programs, with a plain verdict: Verified, Check this, or Outside what has been tested
2. Protection designs sized, tested in every case, costed and compared, with the one to choose and why
3. Autopilot: describe the system and drop the documents; it builds, checks, runs every case, designs the protection and writes the report
4. Import with a receipt: what was read, what was assumed and what was left out
5. Scenarios of one model, each keeping only what it changes, run together and compared; runs find their own length and prove their accuracy
6. Model from your drawings, long sections, data sheets, Excel and CAD plans with AI, every value checked against the page
7. Air vessels, dipping-tube tanks, one-way tanks and surge tanks, sized for you
8. Air valve plan by AWWA M51 practice, tested in surge runs, with anti-slam valves where they slam
9. AI copilot with your own AI account: builds, runs, explains and designs the protection
10. Pressure waves, vapour cavities and slams travelling through the network
11. Pressure map over distance and time, several long sections with envelopes, stacked graphs, drawings and maps under the model
12. Pumps with inertia, four-quadrant data, drives, motor starters, submersible pumps and control valves
13. Hydro turbines with governors and runner characteristics
14. Two surge engines: wave (column separation) and rigid column for large networks
15. Filling and draining, pipe forces, what-if and uncertainty studies
16. Daily operation: tanks, patterns, controls, pump groups, leakage, electricity cost and water quality
17. EPANET, WaterGEMS and KYPipe models, Excel, GIS (QGIS, ArcGIS Pro) and CAD (DWG, DXF, AutoCAD) exchange
18. Live plant data (MQTT, OPC UA, Modbus) and calibration to field data
19. Live report in PDF, Word or web page, and a client page that plays the surge
20. English and Arabic, SI and US units, light and dark

**Screenshots** (upload in this order; each is 1920×1080; caption for each; remove the old ones). Files in `store/images/v33/` (the 3.3 interface).
1. `12-verified.png`: "Every result is calculated twice, by two separate programs, and says plainly whether it is verified"
2. `13-protection.png`: "Protection designs sized, tested in every case, costed and compared, with the one to choose and why"
3. `02-network-surge.png`: "Watch the pressure waves travel through the network after the pumps trip, with vapour cavities shown where they form"
4. `16-scenarios.png`: "Scenarios of one model, each keeping only what it changes, run together and compared"
5. `05-documents-review.png`: "Build the model from your drawings: every value the AI reads is shown where it came from"
6. `03-waterfall.png`: "Pressure over distance and time in one map, with the long section and its envelopes"
7. `14-report.png`: "The engineering report, live beside its options, in English or Arabic"
8. `15-import-receipt.png`: "After an import: what was read, what was assumed, and what was left out"
9. `09-daily-operation.png`: "Daily operation: tank levels, pump switching, pressures through the day and water quality"
10. `10-arabic.png`: "English or Arabic, with the interface, panels and report right to left"

An existing picture is replaced in its own slot (its caption stays).

Keep the existing artwork: `store-logo-300x300.png`, `box-art-2160x2160.png`, `poster-art-1440x2160.png`, `hero-3840x2160.png`.

## 6. Submission options

Publishing hold options: "Publish as soon as possible" (or manual, if you want to check the listing first).

## 7. Notes for certification

> SurgeSpace is a free engineering desktop app (Tauri / WebView2). It needs runFullTrust as a standard desktop
> application. No sign-in is required: all features can be tested with the built-in examples (start page, or File → Open example). To test
> licensed features, press the plan badge at the top right of the window (it reads "Free"), then "Start 14-day evaluation". The app
> connects to surgespace-licences.engspace.app only for licence checks, the evaluation and optional messages.
> Licences are sold outside the app; there are no in-app purchases. AI features are optional: they use an AI
> account that the user connects with their own key (sent only to the provider the user chooses); the rest of the
> app works without them.
