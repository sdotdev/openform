# The living twin

Runs a product before it is built. The real compiled firmware runs on a simulated Arduino Uno, ESP32-S3, ESP32-C3 or Raspberry Pi Pico, its pins drive simulated parts through the project's own wires, and the joints move under their load. It finds wiring mistakes, places where pieces touch, and motors that are too weak.

Everything here is simulated. Only an event whose source is `live` comes from a real board, and this package never makes one. Show `Frame.limits` beside every result, because it says what was left out.

## Using it

```ts
import { TwinClient } from "@openform/twin";

const worker = new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" });
const twin = new TwinClient(worker, {
  frame(frame, pace) {}, // draw it, and show pace.text
  failed(message) {}, // show it
});
twin.open({ project, simulation, firmware: { [board]: hexText }, shapes, weights });
twin.run(1); // real time. Then pause, step, setSpeed, give, reset and save
```

- **Drawing:** `frame.places` holds the place and turn of every placed piece, in the product's own space.
- **On macOS:** call `Awake.drawn` from the function that draws. It keeps the frame rate up, as [decision 0001](../../docs/decisions/0001-desktop-shell.md) explains. Never time anything here with a page timer.
- **Hidden pages:** the run waits while nobody can see the page, and then goes on.
- **Speed:** `pace` says how fast the run really goes. When a computer cannot keep up, the run slows down and says so. It never skips time.
- **Without a page:** use `Twin` directly, after `await loadContact()`.
- **Saving:** `save` gives a `Simulation` record. The same project, firmware, shapes and record give exactly the same result.

`shapes` holds simple solids for each part: boxes, or hulls around points. A part with dents must be cut into several. A piece without a shape or a place is listed as not checked.

`closeness` says how far those solids are from the real part, by part id. It takes what `contactPieces` in the materials package gives. When either figure is above 0.2 mm, or missing, the run says that the part's contacts are not to be trusted. That limit is openform's own, about what a home 3D printer is off. `frame.contact_unsure` lists those pieces, and the ones without a shape or a place. Never say "no clash" for them.

`weights` holds the mass, centre of gravity and inertia of each part, by part id. The package that works them out from shape and material fills it in. A part that it leaves out counts with the figures that a user supplied in its record. A mass that the record only calls calculated is unknown here.

A package that imports this one needs `allowImportingTsExtensions` in its `tsconfig.json`, because it gets the TypeScript source.

## The wiring without a run

`checkWires(project)` finds the mistakes in the wiring that a run would name at its start, by the same rules. It needs no worker and no firmware. `problems` holds the mistakes, each with its pins, and `limits` says what could not be checked. No mistake found does not mean that the wiring is right, so never say that it is. With several boards it looks from each of them. `used_twice` is about a pin of the board that two parts use, or two pins of the board that are joined. The first can be meant, as with two servos that move together, and the text says so. The keys of a grid share their pins by design, so together they count as one.

## The ESP32-S3

`esp32-s3/build.mjs` makes it: [esp32sim](https://github.com/mikroverk/esp32sim) at a pinned commit, `emulator.patch`, our model of its USB controller and a thin layer, as WebAssembly. The first build needs Rust from rustup and the network. The tests and the app's build start it, and it does nothing when nothing changed. To change the emulator, edit it in `.cache/esp32sim` and write the patch again with `git diff`.

- **A board** has `twin_model: "esp32-s3"`, pins with the ids `io0` to `io21` and `io33` to `io48`, and as `firmware` the bytes of the merged `.bin` of its whole flash.
- **`frame.usb`** is there once the board is a USB device such as a keyboard. Never show it without its warning: openform wrote both ends of that cable. [Decision 0037](../../docs/decisions/0037-esp32-s3-twin.md) says what is missing.

## Clashes and fixes

`clashes(project, frame)` says in words what hit what, when, at which angle, where, and how far. `client.findFixes(pieces, today)` then looks for changes that keep the two apart:

- **Moving a piece that stands still,** the shortest way along x, y or z that has 1 mm of room for the whole run.
- **Stopping the joint** at the last place with that room.
- **Another size of a part,** when somebody can make its shape. `client.lookAtSize(pieces, resized)` says from the geometry alone whether a size is enough, so many can be asked. `client.trySize(pieces, resized)` then tries one in a whole run. `records` is empty, because a new size also takes a new shape.

Each change is tried in a whole new run. `works` is true only when the two stay apart and that run has no contact and no problem that was not there before. A move that would end inside another piece that stands still is left out before that, because no run sees two pieces that do not move past each other. A change that is not enough stays in the list, with `why_not`. Always show `look_at`: it says what nobody checked, such as whether a moved lid still fits where it is fixed.

It changes nothing. `records` holds the whole records to write, and `withRecords` gives the project as it would be. The search takes a few runs' time and the worker answers nothing else meanwhile, so give it a client of its own. A third argument hears what it does before each run. Closing that client stops it. [How it goes](../../docs/findings/3.2.md) has the reasons.

## Parts

A part model sees the voltage on its own pins, the time, and what a person does to it. It never sees the firmware. The name goes in a part's `twin_model`, and the part's pins must have these ids. A setting that is missing is unknown, and the twin says what it cannot tell without it.

A part with no `twin_model` of openform's can carry its own code in `behaviour`, written by an AI from a datasheet. `src/parts/made.ts` runs it in QuickJS compiled to WebAssembly, tests it against the datasheet figures in the record, and says "AI-made, not checked" on the run until they pass. The `behaviour` skill in `crates/tools/skills` says what the code may use.

| `twin_model` | Pins | Settings | Current |
| --- | --- | --- | --- |
| `push-button` | `a1`, `a2`, `b1`, `b2` | None | Whatever the circuit gives |
| `key-switch` | `a`, `b` | None | Whatever the circuit gives |
| `resistor` | `a`, `b` | `resistance` | Voltage divided by resistance |
| `light` | `plus`, `minus` | `forward_voltage`, `max_current`, `colour`, `resistance` (built into a module) | Set by the rest of the circuit, once it is above its forward voltage |
| `mosfet` | `gate`, `drain`, `source` | `on_voltage` | Drain and source are joined while the gate is high enough. N-channel, as a switch |
| `npn` | `base`, `collector`, `emitter` | None | The base takes off 0.7 V; collector and emitter are joined while current flows into it |
| `dial` | `end_1`, `wiper`, `end_2` | `resistance` | Two resistors in a row |
| `rotary-encoder` | `a`, `common`, `b`, `press_1`, `press_2` | `pulses_per_turn`, `clicks_per_turn` | Whatever the circuit gives |
| `servo` | `signal`, `power`, `ground` | None. It reads the part's `actuator` | Its free current while it moves and its idle current at rest, and more in proportion to the share of its strength in use |
| `dc-motor` | `a`, `b` | None. It reads the part's `actuator` | The voltage across it, less what it makes itself while it turns, divided by the resistance of its winding |
| `motor-driver` | `in_1`, `in_2`, `enable`, `out_1`, `out_2`, `motor_power`, `power`, `ground` | `voltage_drop` | What its motor takes. Its own, and what it takes from its supplies, only at worst |
| `motor-driver-2` | `in_1`, `in_2`, `enable_a`, `out_1`, `out_2`, `in_3`, `in_4`, `enable_b`, `out_3`, `out_4`, `motor_power`, `power`, `ground` | `voltage_drop` | As `motor-driver`, for two motors |
| `seven-segment` | `a`, `b`, `c`, `d`, `e`, `f`, `g`, `dp`, `common` (minus) | `forward_voltage`, `max_current` | As `light`, for each bar |
| `motion-sensor` | `vcc`, `out`, `ground` | None. A press is movement | Next to nothing |
| `relay` | `signal`, `vcc`, `ground`, `no`, `com`, `nc`. On at a high signal | None | 70 Ω across its supply while on |
| `shift-register` | `data`, `clock`, `latch`, `clear`, `enable`, `power`, `ground`, `q0`, `q1`, `q2`, `q3`, `q4`, `q5`, `q6`, `q7`, `next` | None | What the circuit takes from its outputs |
| `four-digits` | `a`, `b`, `c`, `d`, `e`, `f`, `g`, `dp`, `digit_1`, `digit_2`, `digit_3`, `digit_4` | `forward_voltage`, `max_current` | As a light, for each bar |
| `led-matrix` | `vcc`, `ground`, `data`, `select`, `clock` | None | Not worked out |
| `clock` | `data`, `clock`, `power`, `ground` | None | Not worked out |
| `motion-chip` | `data`, `clock`, `power`, `ground` | None | Not worked out |
| `dht11` | `vcc`, `data`, `ground` | None | Its pull-up |
| `keypad` | `r1`, `r2`, `r3`, `r4`, `c1`, `c2`, `c3`, `c4`. A press or let_go names a `key` | None | What the circuit gives it |
| `ir-receiver` | `vcc`, `signal`, `ground`. A press names a `key` of the remote, and sends its NEC code. Uno and Nano only | None | Its pull-up |
| `card-reader` | `select`, `clock`, `data`, `reply`, `irq`, `reset`, `power`, `ground`; an MFRC522. A press holds a `card` or a `fob` to it. Uno and Nano only | None | Not worked out |
| `stepper` | `in1`, `in2`, `in3`, `in4`, `vcc`, `ground` | None | The most its record says it draws |
| `ultrasonic` | `vcc`, `trig`, `echo`, `ground` | None | What its record says at worst. Echo follows the HC-SR04: 58 µs for each cm, to the wall ahead or to a distance set by hand. Uno and Nano only |
| `ir-obstacle` | `vcc`, `out`, `ground`. A press puts a hand in front | None | What its record says at worst. Output low within 150 mm of a wall, on an Uno only |
| `buzzer` | `plus`, `minus` | None | Next to nothing. It says the note at which its voltage goes up and down |
| `analog-sensor` | `end_1`, `wiper`, `end_2` | `resistance` | Two resistors in a row, between ground (`end_1`) and supply (`end_2`). A run sets the level |
| `sensor-resistor` | `a`, `b` | `at_rest`, `at_full` | A resistor whose value a run sets, from `at_rest` to `at_full` |
| `tilt-switch` | `a`, `b` | None | Whatever the circuit gives |
| `slide-switch` | `a`, `common`, `b` | None | Whatever the circuit gives. A press moves the middle from `a` to `b` |
| `power-switch` | `in`, `out` | None | Whatever the circuit gives. Let go, it cuts every supply; a press gives them back |
| `rgb-light` | `red`, `common`, `green`, `blue` | `red_forward_voltage`, `green_forward_voltage`, `blue_forward_voltage`, `max_current` | Three lights with a common minus side, each as a `light` |
| `joystick` | `ground`, `power`, `x`, `y`, `press` | `resistance` | Two dials and a button to ground. A run moves both axes at once |
| `character-screen` | `data`, `clock`, `power`, `ground` | `address`, `columns`, `rows` | Only what its record says |
| `ssd1306` | `data`, `clock`, `power`, `ground` | `address`, `width`, `height` | Only what its record says |
| `st7789` | `data`, `clock`, `command`, `reset`, `power`, `ground`, and `select` and `backlight` when it has them | `width`, `height`, `inverted_glass` | Only what its record says |

The board itself is `uno-r3`, with pins `d0` to `d13` and `a0` to `a5`. Its power and ground pins can have any id, because their `role` says what they are. The two screens on I2C need `i2c_data` and `i2c_clock` in their pins' `can`, so that swapped wires are found. The `st7789` can be on any pins, because a sketch can move them itself, so only a run finds a wrong wire there. A supply needs a pin with the role `source` and one with the role `ground`. An input pin needs a range in its `volts`, and the low end is where it starts to count as high.

`MODELS` gives the same facts to the app, with what each model leaves out.

## Load

Each motor feels what hangs on it, through its joints:

- **Weight:** the mass and centre of gravity of every piece that its joints carry, wherever they are at that moment, against the project's `up`.
- **Friction:** what it takes to start a joint and to keep it moving, and what the gears lose (`efficiency`).
- **Inertia:** of those pieces about the joint, and of the motor's own moving parts.

A motor's strength falls in a straight line from its stall strength, when it stands still, to nothing at its free speed. A load above what it gives stalls it. The `stalled` problem then says what it needs, what it gives, and which piece weighs most. `effort` in the reading of a motor holds the same two figures while it runs. A motor that pushes against a stop or another piece is stalled too, and so is one that only creeps to the place where its load balances it.

What gears lose makes a lift harder: the motor needs the load divided by their `efficiency`. When the load drives them back, it arrives as the load times their `efficiency`. A motor that could not hold its load without that help gets a `stalled` problem that says so, and `effort.gears_hold`. A servo or motor that lets a load down must hold it back. When that is more than it gives, the problem says that the load can fall, and `effort.runs_away` is there. A servo rests once it is within its dead band. When its record gives none, it rests within 5 µs of its target, and a dead band below 2 µs counts as 2 µs, because the pulses of an Uno differ by up to 1.2 µs from one to the next. Both figures are openform's own, and `limits` says when one is used.

A mass with a range counts with its middle. When the heavy end would stall the motor, the problem says that it may stall, and `effort.needs_most` holds the figure.

A plain motor is part of the circuit: a resistance behind the voltage that it makes itself. Both come from its first rating that has a voltage, a free speed and a stall current.

`tests/load.test.ts` compares this with calculations by hand. Each servo and motor is checked 1% below and 1% above its calculated stall load. Its parts are made up.

`tests/real-view.test.ts` weighs an arm from its CAD shape with `weighParts` and runs it 1% below and 1% above its stall load. It keeps both runs in `tests/files/stall.json`, and `tests/app/specs/stall.spec.mjs` runs the same two inside the real app.

## What nobody knows

A figure that is not known is never filled in. The run goes on, and `problems` or `limits` says what cannot be told without it. A light is then `lit: "unknown"`, and a current or speed is absent. Without the mass or the centre of a piece, its motor moves as if nothing were attached, and stall is not checked. Without a friction or an efficiency, `effort.sure` is false, and the motor needs at least that much. `frame.estimates` names the figures that are only somebody's estimate, so that the screen can mark what rests on them. `tests/every-figure.test.ts` checks this for every figure that a run uses. A figure in a wrong unit, or below zero where that cannot be, stops the run with a message.

## What it leaves out

- **Pushes between joints:** what a moving joint does to the next one, and what pieces do to each other when they touch. Each motor counts what it carries as one stiff body.
- **Servos that give way:** one that is too weak stays where it came to a stop, also when it lets go. It does not overshoot either.
- **The winding's inductance, and heat:** a chopped enable pin turns a plain motor a little faster than a real one.
- **Joints without a motor:** they stay where a hand puts them.
- **Inside chips and supplies:** pins and supplies have no resistance, so currents come out slightly high and warnings slightly early.
- **Contact between pieces that a joint joins directly,** because they touch there by design.
- **A little of `analogWrite` on pins 5 and 6:** avr8js keeps the pin on for 1 part in 256 less than a real Uno does.
- **A motor without a stall current:** it turns at the speed of its voltage, and behind a resistor its speed is not known. The twin says so and leaves it still.
- **Parts that get their power through a switch or a resistor,** such as a servo behind a button. The twin says so and leaves them off.
- **Supplies that meet in several places without a shared ground or plus side.** The twin says so, and the voltages around them are not known.
- **Pins with no wire:** a real one reads chance. The twin says so when the sketch measures the voltage on one. It cannot see which digital pins a sketch reads.
- **What the board's pins give** is not added to what its 5 V pin gives.
- **Several boards in one run,** and boards other than the Uno and the ESP32-S3.

## Tests

`pnpm --filter @openform/twin test` runs them all. `pnpm --filter @openform/twin hour` runs one simulated hour and watches the memory. That takes about 20 minutes.

[tests/firmware](tests/firmware/NOTICE.md) holds the built sketches that the tests run.

## Code from others

| Package | Version | Licence |
| --- | --- | --- |
| [avr8js](https://github.com/wokwi/avr8js) | 0.21.2 | [MIT](licences/avr8js-0.21.2.txt) |
| [Rapier](https://github.com/dimforge/rapier.js) (`rapier3d-compat`) | 0.21.0 | [Apache-2.0](licences/rapier3d-0.21.0.txt) |

The datasheets behind the models are named in the source files. No code comes from them.

## Driving

A product drives when a motor turns a joint whose moving piece has a part with a `wheel_radius` setting, in mm. The product then rolls over a flat floor with walls 750 mm from where it started, without slipping, by the turning of all its wheels (`src/drive.ts`).
