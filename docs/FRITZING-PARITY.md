# Fritzing feature parity

Checked against Fritzing 1.0.7 (installed on this Mac). "Verified" = exercised by `node test/run.js`, the in-app
self-test (`/?selftest`), a live headless Claude Code agent session, or by hand in the app.

| Fritzing feature | Benchtop | Verified |
|---|---|---|
| Breadboard view: realistic parts, legs snap into holes, strips/rails connected | ✓ (+ hover a hole to light its strip, green landing preview) | self-test, tests |
| Bendable (rubber-band) legs | ✓ drag leg end, double-click to straighten | tests, by hand |
| Jumper wires: draw, bend points, colours, junctions | ✓ (+ auto red/black for power/ground) | self-test |
| Schematic view: symbols, wires, net labels, power/ground symbols | ✓ | self-test, tests |
| PCB view: footprints, 1–2 copper layers, traces, vias, board outline, silkscreen text | ✓ | self-test |
| Ratsnest across views + routing status | ✓ (tab badges, status bar) | tests |
| Autorouter (schematic, PCB) | ✓ (+ breadboard jumper autoroute) | self-test, tests |
| Design rules check | ✓ | tests |
| Ground / copper fill | ✓ (fill net selectable) | tests, by hand |
| Gerber + Excellon export | ✓ | tests |
| Export PNG / SVG / PDF (print) / BOM / netlist / SPICE | ✓ | self-test (19/19) |
| Parts bin with search and categories | ✓ 89 built-in parts | by hand |
| Fritzing parts library (core/contrib/user, ~2,100 parts) with original artwork | ✓ search in parts bin, `search_fritzing_parts` | by hand, agent |
| Parts editor (make new parts) | ✓ module / DIP / two-lead / header, picture, pins | self-test |
| Mystery part / generic IC / pin headers | ✓ | tests |
| Open Fritzing sketches (.fzz/.fz) | ✓ parts, breadboard layout, wires, schematic, PCB, code | tests (12 examples, all fully connected) |
| Code view: edit, compile, upload (arduino-cli) | ✓ | by hand (compiled Blink) |
| Simulator: DC + transient (LEDs, motors, meters, oscilloscope) | ✓ (+ runs the Arduino sketch) | self-test, tests |
| Notes, part labels, rotate/flip, align, copy/paste, undo/redo | ✓ | self-test (19/19) |
| Examples / starter projects | ✓ 6 templates + every Fritzing example via import | tests |
| Agent / scripting API | ✓ MCP (32 tools) + CLI + HTTP — not in Fritzing | live agent run |

Library scan (core parts): 1,763 load with Fritzing's own artwork (1,381 in all three views, the rest in the views
Fritzing gives them). 30 don't load — all breadboards, shield board outlines or mechanical items (stand-offs,
heatsink, magnet, trackball outlines); Benchtop has its own breadboards and PCB outline. 126 components have pins at
a pitch other than 0.1″ in Fritzing's own artwork (e.g. 0.156″ connectors), so they don't sit in breadboard holes —
in Fritzing either. Fritzing's online Fab ordering service is not reproduced (export Gerbers instead).
