# Benchtop

A visual, beginner-friendly circuit builder in the spirit of Fritzing — breadboard, schematic and PCB views, a parts
library, live DC simulation, Arduino code upload — that AI agents (Claude Code, Codex…) can drive too.

![views](web/icon.svg)

## Run it

- **Mac app**: `~/Applications/Benchtop.app` (build with `./mac/build.sh`). It starts the local server and opens the editor.
- **Browser**: `node server/server.js --open` → http://localhost:47820
- Projects live in `~/Documents/Benchtop/*.benchtop.json` (deleted ones go to `.trash/`).

## What's in it

| | |
|---|---|
| **Breadboard view** | Realistic breadboards (full/half/mini, perfboard, stripboard). Legs snap into holes (green preview squares while dragging). Hover a hole to light up its connected strip. Drag from any pin/hole to draw jumper wires (auto red/black for power/GND), drag wires to bend, recolour, Alt-drag to branch. Dragging a breadboard carries everything plugged into it. |
| **Schematic view** | Standard symbols, ground/power symbols and net labels (same name = connected), junction dots, right-angle wiring, **Arrange**, **Tidy wires**, **Autoroute**. |
| **PCB view** | Footprints, board outline, two copper layers, vias, traces with width/layer, **Autoroute** (A* maze router with vias), **ground fill**, DRC, **Gerber + Excellon export**. Arduino projects become shields automatically. |
| **Ratsnest** | A connection made in any view shows as a dashed line in the others until it's wired there — just like Fritzing. Tabs show how many connections are still unrouted. |
| **Code view** | Arduino sketch editor with highlighting; Verify / Upload through `arduino-cli`, board + port pickers. |
| **Simulate** | DC solver (MNA + Newton, source stepping): LEDs glow by current, burn out with a 💥 and an explanation, motors spin, buzzers sound, meters read, Arduino pins can be set HIGH/LOW/INPUT and show `analogRead` values. Click buttons/switches while simulating; hover any pin for its voltage. |
| **Check** | Plain-English problems: LED without resistor, shorts, reversed parts, unconnected pins, mixed supply voltages, unrouted connections, PCB clearance, parts off the board. |
| **Parts** | 86 parts: passives, LEDs (incl. RGB, IR), switches, transistors/MOSFETs, regulators, batteries/supplies, motors/servo/stepper, displays (LCD, OLED, 7-segment), sensors (ultrasonic, DHT, PIR, IMU, BME280…), radio (HC-05, nRF24, RFID, GPS), ICs (555, 595, L293D, ATmega328P…), boards (Uno, Nano, Mega, ESP32, Pico, D1 mini), plus **Generic IC** and **Custom Module** for anything else. |
| **Export** | PNG/SVG of each view, Gerber zip, BOM CSV, netlist JSON, SPICE, `.ino`, project file. |
| **Editing** | Undo/redo (shared with agents), copy/paste/duplicate, rotate/flip, multi-select, notes, keyboard shortcuts (`?`). |

## For AI agents

See **[AGENTS.md](AGENTS.md)**. Quick start:

```bash
claude mcp add benchtop -s user -- node ~/Benchtop/mcp/mcp.js   # MCP (26 tools)
benchtop help                                                   # CLI (symlink of cli/benchtop.js)
```

Agents' edits stream into the open editor live, labelled in a toast, and are undoable.

## Develop

```bash
node test/run.js        # engine, simulator, router, exports, MCP protocol
./mac/build.sh          # rebuild + install the Mac app
```

Code map: `core/` (shared by browser and server: parts library, model/ops, netlist, simulator, autorouter, render,
Gerber), `web/` (UI, no build step), `server/` (HTTP + SSE + exports + arduino-cli), `mcp/` (MCP server + client),
`cli/`, `mac/` (Swift WKWebView shell).
