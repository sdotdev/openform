# The living twin

Runs a product before it is built. The real compiled firmware runs on a simulated Arduino Uno, its pins drive simulated parts through the project's own wires, and the joints move. It finds wiring mistakes and places where pieces touch.

Everything here is simulated. Only an event whose source is `live` comes from a real board, and this package never makes one. Show `Frame.limits` beside every result, because it says what was left out.

## Using it

```ts
import { TwinClient } from "@openform/twin";

const worker = new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" });
const twin = new TwinClient(worker, {
  frame(frame, pace) {}, // draw it, and show pace.text
  failed(message) {}, // show it
});
twin.open({ project, simulation, firmware: { [board]: hexText }, shapes });
twin.run(1); // real time. Then pause, step, setSpeed, give, reset and save
```

- **Drawing:** `frame.places` holds the place and turn of every placed piece, in the product's own space.
- **On macOS:** call `Awake.drawn` from the function that draws. It keeps the frame rate up, as [decision 0001](../../docs/decisions/0001-desktop-shell.md) explains. Never time anything here with a page timer.
- **Hidden pages:** the run waits while nobody can see the page, and then goes on.
- **Speed:** `pace` says how fast the run really goes. When a computer cannot keep up, the run slows down and says so. It never skips time.
- **Without a page:** use `Twin` directly, after `await loadContact()`.
- **Saving:** `save` gives a `Simulation` record. The same project, firmware, shapes and record give exactly the same result.

`shapes` holds simple solids for each part: boxes, or hulls around points. A part with dents must be cut into several. A piece without a shape or a place is listed as not checked.

## Parts

A part model sees the voltage on its own pins, the time, and what a person does to it. It never sees the firmware. The name goes in a part's `twin_model`, and the part's pins must have these ids. A setting that is missing is unknown, and the twin says what it cannot tell without it.

| `twin_model` | Pins | Settings | Current |
| --- | --- | --- | --- |
| `push-button` | `a1`, `a2`, `b1`, `b2` | None | Whatever the circuit gives |
| `resistor` | `a`, `b` | `resistance` | Voltage divided by resistance |
| `light` | `plus`, `minus` | `forward_voltage`, `max_current`, `colour` | Set by the rest of the circuit, once it is above its forward voltage |
| `dial` | `end_1`, `wiper`, `end_2` | `resistance` | Two resistors in a row |
| `servo` | `signal`, `power`, `ground` | None. It reads the part's `actuator` | Worst case only, from its stall current |
| `dc-motor` | `a`, `b` | None. It reads the part's `actuator` | Worst case only, from its stall current |
| `motor-driver` | `in_1`, `in_2`, `enable`, `out_1`, `out_2`, `motor_power`, `power`, `ground` | `voltage_drop` | Not worked out |
| `character-screen` | `data`, `clock`, `power`, `ground` | `address`, `columns`, `rows` | Only what its record says |
| `ssd1306` | `data`, `clock`, `power`, `ground` | `address`, `width`, `height` | Only what its record says |

The board itself is `uno-r3`, with pins `d0` to `d13` and `a0` to `a5`. Its power and ground pins can have any id, because their `role` says what they are. The two screens need `i2c_data` and `i2c_clock` in their pins' `can`, so that swapped wires are found. A supply needs a pin with the role `source` and one with the role `ground`. An input pin needs a range in its `volts`, and the low end is where it starts to count as high.

`MODELS` gives the same facts to the app, with what each model leaves out.

## What nobody knows

A figure that is not known is never filled in. The run goes on, and `problems` or `limits` says what cannot be told without it. A light is then `lit: "unknown"`, and a current or speed is absent. `tests/every-figure.test.ts` checks this for every figure that a run uses. A figure in a wrong unit, or below zero where that cannot be, stops the run with a message.

## What it leaves out

- **Load:** weight, friction, inertia, stall and the current of motors. These come in package 2.6b.
- **Inside chips and supplies:** pins and supplies have no resistance, so currents come out slightly high and warnings slightly early.
- **Contact between pieces that a joint joins directly,** because they touch there by design.
- **A little of `analogWrite` on pins 5 and 6:** avr8js keeps the pin on for 1 part in 256 less than a real Uno does.
- **A motor behind a resistor:** its current is not worked out, so its speed is not known. The twin says so and leaves it still.
- **Parts that get their power through a switch or a resistor,** such as a servo behind a button. The twin says so and leaves them off.
- **Supplies that meet in several places without a shared ground or plus side.** The twin says so, and the voltages around them are not known.
- **Pins with no wire:** a real one reads chance. The twin says so when the sketch measures the voltage on one. It cannot see which digital pins a sketch reads.
- **What the board's pins give** is not added to what its 5 V pin gives.
- **Several boards in one run,** and boards other than the Uno.

## Tests

`pnpm --filter @openform/twin test` runs them all. `pnpm --filter @openform/twin hour` runs one simulated hour and watches the memory. That takes about 20 minutes.

[tests/firmware](tests/firmware/NOTICE.md) holds the built sketches that the tests run.

## Code from others

| Package | Version | Licence |
| --- | --- | --- |
| [avr8js](https://github.com/wokwi/avr8js) | 0.21.2 | [MIT](licences/avr8js-0.21.2.txt) |
| [Rapier](https://github.com/dimforge/rapier.js) (`rapier3d-compat`) | 0.21.0 | [Apache-2.0](licences/rapier3d-0.21.0.txt) |

The datasheets behind the models are named in the source files. No code comes from them.
