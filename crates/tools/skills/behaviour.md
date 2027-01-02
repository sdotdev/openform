# The behaviour of a new part

When no known part fits and no `twin_model` does what a part does, write its behaviour in its record, as `behaviour`. openform runs it in a sandbox in place of a model of its own.

Do this as its own step, from the part's datasheet, before or apart from the firmware. Give it to a teammate who does not write the firmware, or write it before you read any of the sketch. A model written to suit a sketch proves nothing about the sketch.

- `datasheet` is the web address of the exact part's datasheet. Without one the code is not run. Read it; do not work from memory. No datasheet, no behaviour.
- `code` is JavaScript, one line an item. It defines `function start(part)`, which returns the functions below, all of them optional.
- `tests` check the datasheet's figures, not what the code happens to do. Until they pass, each run says "AI-made, not checked". Each needs `name`, `from` (the page, table or figure) and `steps`.
- Mark every pin that the code sets as `output`. For I2C add `"i2c": { "address": 60, "data": "sda", "clock": "scl" }`, for SPI `"spi": { "data": "mosi", "clock": "sck", "select": "cs" }`, with your pin ids.

What the code returns: `changed()` when a voltage on a pin may have changed, `tick(seconds)` each simulated millisecond, `input(share)` when a person turns it (0 to 1), `i2cStart(write)`, `i2cWrite(byte)`, `i2cRead()`, `spiWrite(bytes)`, and `read()` for what the run shows: `{ kind: "text", text }`, `{ kind: "characters", rows }` or `{ kind: "pixels", width, height, bits }`, with `bits` one byte for eight pixels, highest bit first.

What `part` gives: `part.name`, `part.settings`, `part.seconds()`, `part.powered()`, `part.volts(pin)` (undefined when nothing drives it), `part.hold(pin, volts)` (null lets go), `part.after(seconds, fn)` (finer than a tick; not on every board), `part.problem(text)`, `part.solved()`, `part.unsure(text)` for what you leave out.

Radio: `part.transmit(text)` sends to every other part, which hears it in `receive(text)` a millisecond later, as a remote and its receiver do. Model what the datasheet's pair would do, and say with `part.unsure` that range and interference are left out. A transmitter and its receiver are two records, each with its own supply.

There is no other thing to call: no network, files, `Date` or `Math.random`. It has little memory and a short time for each call. A model that fails does nothing for the rest of the run, and the run says why.

A test's steps happen in order: `volts` (pins to volts, null takes it off), `powered`, `input`, `receive` (arrives by radio), `i2c_write`, `spi_write`, `wait` (seconds), then what must be so: `i2c_read` (the bytes), `expect_volts` with `within`, `expect_sent` (the texts sent since the step before), `expect_reading`.

A light with a lens that draws a shape on the ground, as a bicycle's turn signal does, is a light (`twin_model` `light`) with these settings besides its own: `throws` is the word `"double chevron"`, `throws_height` is how high above the ground it sits, `throws_x` and `throws_y` are where the shape lands from it along the product's x and y, and `throws_width` is how wide it is there, all in mm. The run shows it on the ground while the light is on, and the chevrons point away along x. To point them another way, give the setting `throws_points` as the word `"x"`, `"-x"`, `"y"` or `"-y"`. Lay a product out with x to its right and -y to its front, so that a bicycle light signals along x.

An analog temperature sensor, `parts/tmp36.json`:

```json file=parts/tmp36.json
{
  "id": "tmp36",
  "name": "TMP36 temperature sensor",
  "count": 1,
  "mass": {
    "from": "supplied",
    "mass": { "state": "unknown", "reason": "Not weighed yet." },
    "centre_of_gravity": { "state": "unknown", "reason": "Not measured yet." },
    "inertia": { "state": "unknown", "reason": "Not measured yet." }
  },
  "pins": [
    { "id": "supply", "label": "+Vs", "role": "supply", "can": [], "volts": { "state": "unknown", "reason": "Not filled in yet." }, "max_amps": { "state": "unknown", "reason": "Not filled in yet." }, "place": { "state": "unknown", "reason": "Not measured yet." } },
    { "id": "out", "label": "Vout", "role": "output", "can": [], "volts": { "state": "unknown", "reason": "It follows the temperature." }, "max_amps": { "state": "unknown", "reason": "Not filled in yet." }, "place": { "state": "unknown", "reason": "Not measured yet." } },
    { "id": "ground", "label": "GND", "role": "ground", "can": [], "volts": { "state": "unknown", "reason": "Ground." }, "max_amps": { "state": "unknown", "reason": "Not filled in yet." }, "place": { "state": "unknown", "reason": "Not measured yet." } }
  ],
  "joined_pins": [],
  "shared_limits": [],
  "settings": {},
  "behaviour": {
    "datasheet": "https://www.analog.com/media/en/technical-documentation/data-sheets/TMP35_36_37.pdf",
    "code": [
      "function start(part) {",
      "  let degrees = 25;",
      "  const set = () => part.hold('out', part.powered() ? 0.5 + degrees * 0.01 : null);",
      "  return {",
      "    changed: set,",
      "    input(share) { degrees = -40 + share * 165; set(); },",
      "    read: () => ({ kind: 'text', text: Math.round(degrees) + ' °C' }),",
      "  };",
      "}"
    ],
    "tests": [
      { "name": "750 mV at 25 °C", "from": "Table 4: TMP36, output voltage at 25 °C", "steps": [{ "volts": { "supply": 5 }, "expect_volts": { "out": 0.75 }, "within": 0.02 }] },
      { "name": "10 mV for each degree up to 125 °C", "from": "Table 4: TMP36, scale factor and range", "steps": [{ "volts": { "supply": 5 }, "input": 1, "expect_volts": { "out": 1.75 }, "expect_reading": { "text": "125 °C" } }] }
    ]
  }
}
```

After you write it, run the product and read what the run says about the part. Repair what fails in the code, not in the test, unless you read the datasheet wrongly. Tell the user that the behaviour is AI-made, what it leaves out, and that no one has checked it against the real part.
