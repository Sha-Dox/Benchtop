# Benchtop

A visual, beginner-friendly circuit builder in the spirit of Fritzing — breadboard, schematic and PCB views, a parts
library, live DC simulation, Arduino code upload — that AI agents (Claude Code, Codex…) can drive too.

![Benchtop breadboard view — the F1 Reaction Game circuit](docs/screenshots/breadboard.png)

<details>
<summary>Schematic view of the same circuit</summary>

![Benchtop schematic view](docs/screenshots/schematic.png)

</details>

## About this project

Benchtop was built by **Mert Suntur** ([@Sha-Dox](https://github.com/Sha-Dox)) with the support of
**[Claude Code](https://claude.com/claude-code)**, for the **MCH 1003 Mechatronics** course. It was the tool we used to
design and document our course project, the **F1 Reaction Game** (Group 16): an Arduino Uno with a 74HC595 driving
eight LEDs, a TM1637 4-digit display, four buttons, an LDR, an RGB LED and a buzzer — the circuit in the screenshot above.

Most of the work happened at the end of November and the start of December 2026 (see the commit history). The
repository stayed private until the course project was submitted, because we wanted everything to be finished before
sharing it. It is public now so classmates can look at it, use it and reference it. The TM1637 display part was still in
development during that time, so it was committed later.

If you use it for your own coursework, a link back to this repository is appreciated.

## Run it

Needs [Node.js](https://nodejs.org) 18 or newer; no `npm install` is required. [`arduino-cli`](https://arduino.github.io/arduino-cli/)
is optional (for Verify / Upload).

- **Browser** (any OS): `node server/server.js`, then open http://localhost:47820 (on macOS, `--open` opens it for you)
- **Mac app**: `./mac/build.sh` builds and installs `~/Applications/Benchtop.app`. It starts the local server and opens the editor.
- Projects live in `~/Documents/Benchtop/*.benchtop.json` (deleted ones go to `.trash/`).

## What's in it

| | |
|---|---|
| **Breadboard view** | Realistic breadboards (full/half/mini, perfboard, stripboard). Legs snap into holes (green preview squares while dragging). Hover a hole to light up its connected strip. Drag from any pin/hole to draw jumper wires (auto red/black for power/GND), drag wires to bend, recolour, Alt-drag to branch. Dragging a breadboard carries everything plugged into it. |
| **Schematic view** | Standard symbols, ground/power symbols and net labels (same name = connected), junction dots, right-angle wiring, **Arrange**, **Tidy wires**, **Autoroute**. |
| **PCB view** | Footprints, board outline, two copper layers, vias, traces with width/layer, **Autoroute** (A* maze router with vias), **ground fill**, DRC, **Gerber + Excellon export**. Arduino projects become shields automatically. |
| **Ratsnest** | A connection made in any view shows as a dashed line in the others until it's wired there — just like Fritzing. Tabs show how many connections are still unrouted. |
| **Code view** | Arduino sketch editor with highlighting; Verify / Upload through `arduino-cli`, board + port pickers. |
| **Simulate** | Circuit solver (MNA + Newton, source stepping) with **time-based simulation**: capacitors charge, a 555 blinks, the **oscilloscope** part draws waveforms. LEDs glow by current and burn out with a 💥 and an explanation, motors spin, buzzers sound, meters read. **Your Arduino sketch runs in the simulator** (digitalWrite/Read, analogRead/Write, delay, millis, Serial monitor, Servo, LiquidCrystal, tone). Click buttons/switches while it runs; hover any pin for its voltage. |
| **Bendable legs** | Drag the leg end of a resistor, LED, capacitor, diode, transistor… to stretch it into another hole, like Fritzing's rubber-band legs. Double-click to straighten. |
| **Parts editor** | **+ New part**: name, pins, package (module / DIP chip / two-lead / header), colour and an optional picture → a reusable part in *My Parts* with breadboard, schematic and PCB views. |
| **Fritzing import** | Open `.fzz`/`.fz` sketches: parts are resolved through Fritzing's own part definitions (installed app + parts embedded in the file), mapped to Benchtop parts or turned into custom parts, then the breadboard layout (holes, bent legs, jumper wires), schematic, PCB and Arduino code are rebuilt. |
| **Check** | Plain-English problems: LED without resistor, shorts, reversed parts, unconnected pins, mixed supply voltages, unrouted connections, PCB clearance, parts off the board. |
| **Parts** | 89 built-in parts (plus your own): passives, LEDs (incl. RGB, IR), switches, transistors/MOSFETs, regulators, batteries/supplies, motors/servo/stepper, displays (LCD, OLED, 7-segment, TM1637 4-digit), sensors (ultrasonic, DHT, PIR, IMU, BME280…), radio (HC-05, nRF24, RFID, GPS), ICs (555, 595, L293D, ATmega328P…), boards (Uno, Nano, Mega, ESP32, Pico, D1 mini), plus **Generic IC** and **Custom Module** for anything else. |
| **Export** | PNG/SVG of each view, Gerber zip, BOM CSV, netlist JSON, SPICE, `.ino`, project file. |
| **Editing** | Undo/redo (shared with agents), copy/paste/duplicate, rotate/flip, multi-select, notes, keyboard shortcuts (`?`). |

## For AI agents

See **[AGENTS.md](AGENTS.md)** and the feature-by-feature **[Fritzing parity table](docs/FRITZING-PARITY.md)**. Quick start:

```bash
claude mcp add benchtop -s user -- node ~/Benchtop/mcp/mcp.js   # MCP (30 tools)
benchtop help                                                   # CLI (symlink of cli/benchtop.js)
```

Agents' edits stream into the open editor live, labelled in a toast, and are undoable.

## Develop

```bash
node test/run.js        # engine, simulator, router, exports, Fritzing import, MCP protocol
open 'http://localhost:47820/?selftest'   # end-to-end UI self-test (drives the real interface in a scratch project)
./mac/build.sh          # rebuild + install the Mac app
```

Code map: `core/` (shared by browser and server: parts library, model/ops, netlist, simulator, autorouter, render,
Gerber), `web/` (UI, no build step), `server/` (HTTP + SSE + exports + arduino-cli), `mcp/` (MCP server + client),
`cli/`, `mac/` (Swift WKWebView shell).

## License

[MIT](LICENSE) © 2026 Mert Suntur
