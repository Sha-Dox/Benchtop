# Benchtop for AI agents

Benchtop is a visual circuit editor (breadboard, schematic, PCB, Arduino code). Agents edit circuits through the
same operations the UI uses, and the user watches every change appear live in the app (with an "Agent editing…"
badge and a toast per edit). Everything is undoable by the user.

## Connecting

**MCP (preferred)** — stdio server, auto-starts the Benchtop server if needed:

```bash
claude mcp add benchtop -s user -- node ~/Benchtop/mcp/mcp.js
```

**CLI** — `node ~/Benchtop/cli/benchtop.js <command>` (or `benchtop` if linked). Run `benchtop help`.

**HTTP** — `http://localhost:47820/api/…` (see `server/server.js`). Send header `x-benchtop-source: agent`.

## Concepts

- **Project**: parts + wires + notes + Arduino sketch. Stored as JSON in `~/Documents/Benchtop/<id>.benchtop.json`.
  Tools default to the project currently open in the app.
- **Parts** have a label (`R1`, `LED1`, `U1`, `BB1`), a type (`resistor`, `led`, `arduino-uno`, `breadboard-half` …)
  and props (`resistance`, `color`, …). Use `search_parts` / `part_info` to find types, props and pin ids.
- **Views**: `bb` (breadboard), `sch` (schematic), `pcb`. A part appears in every view its type supports.
  Breadboards are bb-only; ground/power/net-label symbols are sch-only; PCB outline/vias are pcb-only.
- **Wires** live in one view. A connection made in any view is part of the circuit; other views show it as a dashed
  *ratsnest* line until it's drawn there too. `autoroute` draws them for `sch` and `pcb`.
- **Pin references**: `LABEL.PIN` — pin id or name, case-insensitive: `R1.1`, `LED1.anode`, `U1.D13`, `U1.GND`,
  `BAT1.+`, `Q1.B`, `BB1.e12`.
- **Breadboard holes**: `a1`…`j63` (columns 1–63 full, 1–30 half, 1–17 mini). Holes `a–e` of one column are joined,
  `f–j` likewise; the middle gap separates them. Rails: `TP#`/`TN#` top +/−, `BP#`/`BN#` bottom +/− (`#` = column;
  rails exist in groups of 5).
- **Boards that straddle the gap** (Nano, Pico, DIP chips): put a *top-row* pin in row d/e and the other row lands below the gap (e.g. Nano: `place U1 d3 --pin D12` → D13 row lands in h). `place` warns when legs end up shorted in one strip or rail.
- **Units**: 0.01 inch. Breadboard/schematic grid = 10 (0.1"). Positions are usually automatic.

## Recipes

Schematic-first (fastest, cleanest):
```
create_project("LED blinker")
add_part("arduino-uno", label="U1")
add_part("resistor", props={"resistance":"220Ω"})      → R1
add_part("led", props={"color":"Green"})                → LED1
add_part("ground")                                       → GND1 (schematic symbol)
connect("U1.D13","R1.1"); connect("R1.2","LED1.anode"); connect("LED1.cathode","GND1.1"); connect("U1.GND1","GND1.1")
arrange_schematic()          # tidy layout + re-routed wires
check(); render("sch")
```

Breadboard build (what a beginner would wire on the bench):
```
add_part("breadboard-half")                              → BB1
add_part("led", breadboard_hole="e14", pin="cathode")    # anode lands in e15
add_part("resistor", breadboard_hole="a15", pin="1")     # spans a15–a19
connect("U1.D13","BB1.c19", view="bb", color="orange")
connect("BB1.a14","BB1.TN14", view="bb")                 # cathode column → top − rail (auto black)
connect("U1.GND3","BB1.TN3", view="bb")
get_project()   # "breadboard" section shows the hole of every pin
```

PCB:
```
add_part("pcb-board", props={"width":60,"height":40})    # mm
move_part(...) to lay footprints inside the outline, then autoroute("pcb"); check(); export("gerber.zip")
```

Simulation (DC): set microcontroller outputs with `update_part("U1", props={"io":{"D13":"HIGH"}})` (modes HIGH, LOW,
INPUT, INPUT_PULLUP), press buttons with `{"pressed":true}`, turn pots with `{"position":75}`, then `simulate()`.
Results include net voltages, LED brightness/current, meter readings and plain-English warnings
(burnt LED, short circuit, pin overload…).

Code: `set_code(code, fqbn="arduino:avr:uno")`, `compile_code()`. When the user presses Simulate in the app, the sketch
runs inside the simulator (time-based: capacitors, 555 timers and an `oscilloscope` part work too).

Other tools:
- `bend_leg(part, pin, to)` — stretch a resistor/LED/capacitor/diode/transistor leg into another hole.
- `create_part_type(title, package, pins[…])` — parts editor: make a part that isn't in the library
  (package module | dip | two-lead | header). Then `add_part(type)` with the returned `custom-…` type.
- `import_fritzing(path)` — open a Fritzing `.fzz` as a new project (parts, breadboard, wires, schematic, code).

## Tips
- Read `get_project()` before editing an existing circuit; keep existing labels.
- Prefer `ground`/`power-label` symbols in schematics instead of long GND wires.
- After moving many schematic parts, call `tidy_wires("sch")`.
- `render(view, simulate=true)` returns a PNG — look at it to verify your work.
- Raw batch edits: `apply_ops([...])` — ops: addPart, updatePart, movePart, removePart, addWire, updateWire,
  removeWire, addNote, updateNote, removeNote, setCode, rename.
