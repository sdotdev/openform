# The files of a project

Each record is one JSON file, and its `id` is the name of the file: letters, digits, hyphens and underscores. A field that openform does not know makes it pass over the file, so add none. Run `check` after you write.

A requirement, `requirements/r1.json`. `priority` is `must`, `should` or `could`.

```json file=requirements/r1.json
{ "id": "r1", "text": "Six keys that send shortcuts over USB", "priority": "must" }
```

A part, `parts/switch.json`. `count` is how many the product uses. A figure that nobody has measured or published is `unknown`, with the reason. A pin's `role` is `ground`, `source` (gives power), `supply` (takes power), `output`, `input`, `input_or_output` or `passive`.

```json file=parts/switch.json
{
  "id": "switch",
  "name": "Key switch",
  "count": 1,
  "twin_model": "key-switch",
  "mass": {
    "from": "supplied",
    "mass": { "state": "unknown", "reason": "Not weighed yet." },
    "centre_of_gravity": { "state": "unknown", "reason": "Not measured yet." },
    "inertia": { "state": "unknown", "reason": "Not measured yet." }
  },
  "pins": [
    {
      "id": "a",
      "label": "A",
      "role": "passive",
      "can": [],
      "volts": { "state": "unknown", "reason": "It takes what its circuit gives it." },
      "max_amps": { "state": "unknown", "reason": "No datasheet yet." },
      "place": { "state": "unknown", "reason": "Not measured yet." }
    },
    {
      "id": "b",
      "label": "B",
      "role": "passive",
      "can": [],
      "volts": { "state": "unknown", "reason": "It takes what its circuit gives it." },
      "max_amps": { "state": "unknown", "reason": "No datasheet yet." },
      "place": { "state": "unknown", "reason": "Not measured yet." }
    }
  ],
  "joined_pins": [],
  "shared_limits": [],
  "settings": {}
}
```

Before you write a part that `known_parts` does not have, read its datasheet or maker's page for what it does, its pins, voltages, currents and size, and put the address in `"settings": { "source": { "kind": "word", "value": "https://…" } }`. A part that has one needs no second search. With none to be had, write `guess: ` and why.

One piece of a part in the product, `instances/switch-1.json`. Wires go between pieces, not parts.

```json file=instances/switch-1.json
{
  "id": "switch-1",
  "part_id": "switch",
  "name": "Key 1",
  "place": { "state": "unknown", "reason": "Not placed yet." },
  "held": false
}
```

A wire from one pin of a piece to another, `wires/w1.json`. Both pieces and both pins must exist. This one and the next join the key to the board below.

```json file=wires/w1.json
{
  "id": "w1",
  "from": { "instance_id": "switch-1", "pin_id": "a" },
  "to": { "instance_id": "uno-1", "pin_id": "d2" },
  "colour": "yellow"
}
```

```json file=wires/w2.json
{
  "id": "w2",
  "from": { "instance_id": "switch-1", "pin_id": "b" },
  "to": { "instance_id": "uno-1", "pin_id": "gnd-1" },
  "colour": "black"
}
```

## A board

An Arduino Uno with two of its pins, `parts/uno.json`. Write every other pin that the wiring uses in the same way. A pin's `can` says what else it does: `analog_in`, `analog_out`, `pwm`, `i2c_data`, `i2c_clock`, `spi_data`, `spi_clock`, `spi_select`, `serial_send`, `serial_receive` or `interrupt`. Fill in volts and amps only from the board's own datasheet, with it as the source.

```json file=parts/uno.json
{
  "id": "uno",
  "name": "Arduino Uno",
  "count": 1,
  "twin_model": "uno-r3",
  "mass": {
    "from": "supplied",
    "mass": { "state": "unknown", "reason": "Not weighed yet." },
    "centre_of_gravity": { "state": "unknown", "reason": "Not measured yet." },
    "inertia": { "state": "unknown", "reason": "Not measured yet." }
  },
  "pins": [
    {
      "id": "gnd-1",
      "label": "GND",
      "role": "ground",
      "can": [],
      "volts": { "state": "unknown", "reason": "Not taken from a datasheet yet." },
      "max_amps": { "state": "unknown", "reason": "Not taken from a datasheet yet." },
      "place": { "state": "unknown", "reason": "Not measured yet." }
    },
    {
      "id": "d2",
      "label": "2",
      "role": "input_or_output",
      "can": ["interrupt"],
      "volts": { "state": "unknown", "reason": "Not taken from a datasheet yet." },
      "max_amps": { "state": "unknown", "reason": "Not taken from a datasheet yet." },
      "place": { "state": "unknown", "reason": "Not measured yet." }
    }
  ],
  "joined_pins": [],
  "shared_limits": [],
  "settings": {}
}
```

## What the simulation runs

A part runs in openform only when `twin_model` names a simulation and its pins have the ids that the simulation expects, or when it has a `behaviour` of its own (read the `behaviour` skill, or `add-sensor`, `add-display` or `add-motor`). A part without either is only shown. Some also need figures, such as the ohms of a resistor; the Wiring tab says which.

| `twin_model` | Pin ids |
| --- | --- |
| `uno-r3` (board) | `d0` to `d13`, `a0` to `a5` |
| `nano-v3` (board) | `d0` to `d13`, `a0` to `a5` |
| `esp32-s3` (board) | `io0` to `io21`, `io33` to `io48` |
| `esp32-c3` (board) | `io0` to `io10`, `io18` to `io21` |
| `pico` (board) | `gp0` to `gp22`, `gp26` to `gp28` |
| `push-button` | `a1`, `a2`, `b1`, `b2`; `a1` and `a2` are one side |
| `key-switch` | `a`, `b` |
| `resistor` | `a`, `b` |
| `light` | `plus`, `minus`; a module with its own resistor also gives the setting `resistance` |
| `mosfet` | `gate`, `drain`, `source`; an N-channel one, as a switch |
| `npn` | `base`, `collector`, `emitter`; a transistor as a switch |
| `dial` | `end_1`, `wiper`, `end_2` |
| `rotary-encoder` | `a`, `common`, `b`, `press_1`, `press_2` |
| `servo` | `signal`, `power`, `ground` |
| `dc-motor` | `a`, `b` |
| `motor-driver` | `in_1`, `in_2`, `enable`, `out_1`, `out_2` (both `output`), `motor_power`, `power`, `ground` |
| `motor-driver-2` | two channels: `in_1`, `in_2`, `enable_a`, `out_1`, `out_2`, `in_3`, `in_4`, `enable_b`, `out_3`, `out_4` (the four outs `output`), `motor_power`, `power`, `ground` |
| `ultrasonic` | `vcc`, `trig`, `echo` (`output`), `ground`; it looks along its x axis |
| `ir-obstacle` | `vcc`, `out` (`output`), `ground`; it looks along its x axis |
| `buzzer` | `plus`, `minus`; passive, for tone() |
| `analog-sensor` | `end_1` (ground), `wiper` (signal), `end_2` (supply); a run sets the level |
| `sensor-resistor` | `a`, `b`; light or heat changes it |
| `tilt-switch` | `a`, `b` |
| `slide-switch` | `a`, `common`, `b` |
| `power-switch` | `in`, `out`, listed in `joined_pins`; off, it cuts all power |
| `rgb-light` | `red`, `common` (minus), `green`, `blue` |
| `seven-segment` | `a`, `b`, `c`, `d`, `e`, `f`, `g`, `dp`, `common` (minus) |
| `motion-sensor` | `vcc`, `out`, `ground` |
| `relay` | `signal`, `vcc`, `ground`, `no`, `com`, `nc`; on at a high signal |
| `shift-register` | `data`, `clock`, `latch`, `clear`, `enable`, `power`, `ground`, `q0`, `q1`, `q2`, `q3`, `q4`, `q5`, `q6`, `q7`, `next` (QH') |
| `four-digits` | `a`, `b`, `c`, `d`, `e`, `f`, `g`, `dp`, `digit_1`, `digit_2`, `digit_3`, `digit_4` (each its digit's minus) |
| `led-matrix` | `vcc`, `ground`, `data`, `select`, `clock`; a MAX7219 |
| `stepper` | `in1`, `in2`, `in3`, `in4`, `vcc`, `ground`; a 28BYJ-48 with a ULN2003, give it an `actuator` to turn a joint |
| `clock` | `data`, `clock`, `power`, `ground`; a DS1307 |
| `motion-chip` | `data`, `clock`, `power`, `ground`; an MPU-6050 |
| `dht11` | `vcc`, `data`, `ground` |
| `keypad` | `r1` to `r4`, `c1` to `c4`; 4 by 4 keys |
| `ir-receiver` | `vcc`, `signal`, `ground`; its NEC remote comes with it |
| `card-reader` | `select`, `clock`, `data`, `reply`, `irq`, `reset`, `power`, `ground`; an MFRC522 |
| `joystick` | `ground`, `power`, `x`, `y`, `press` |

A part with a `wheel_radius` setting (mm) on a joint that a motor turns is a wheel, and a product with wheels drives over the floor in a simulation.
| `character-screen` | `data`, `clock`, `power`, `ground` |
| `ssd1306` | `data`, `clock`, `power`, `ground` |
| `st7789` | `data`, `clock`, `command`, `reset`, `power`, `ground` |

## Physics: what is simulated, and what you must design for

A run is physical. Build every mechanism so that it would work on a desk: nothing floats, and whatever moves something touches it through a joint, a gear, a band or a string.

- Weight: a motor must hold what it moves (a stall is reported). A product whose weight is outside what it stands on tips, and a printed part bent past its material's strength breaks. Give every part a mass.
- Falling: a piece that is not `held`, has no joint and no wire falls, and can be pushed or launched, such as a ball. Everything that should stay put needs a joint.
- A joint with no motor swings under gravity and lines, between its limits.
- Gears, belts and racks: a joint with `follows` and `ratio`, which also passes the load to the motor. Model the teeth or pulleys that do it.
- Rubber bands, strings and springs: a part with `twin_model` `rubber-band`, `string` or `spring`, no pins, and the settings `stiffness` (N/mm), `free_length` (mm) and `breaks_at` (N), each measured. Its instance has `strung`: `path`, two or more `{"instance_id", "at_mm"}` spots (`at_mm` in that part's own space) that it runs through, such as over pulleys; `winds` `{"joint_id", "radius_mm"}` when a motor reels it in (a winch or lift); `lets_go` `{"joint_id", "position"}` when a trigger frees its last end, which fires a band. A spot in the middle on a loose piece launches that piece, as a slingshot does.
- Test it: a run input `{"input":"weigh","instance_id":…,"grams":…}` puts a weight on a piece. A run's checks can read `tension_n` and `flew_mm` of a line, and `moved_mm` and `rose_mm` of a loose piece.

## Where things stand

A piece that has a place, `instances/uno-1.json`. `at_mm` is in mm and `turn` is a quaternion `[x, y, z, w]`. Which way is up is in `openform.json`. `held` is true for what something outside the product holds still, such as a base on a desk.

```json file=instances/uno-1.json
{
  "id": "uno-1",
  "part_id": "uno",
  "name": "Uno",
  "place": {
    "state": "known",
    "at_mm": [
      0,
      0,
      0
    ],
    "turn": [
      0,
      0,
      0,
      1
    ]
  },
  "held": true
}
```

How two pieces are joined, `joints/j1.json`: `fixed` for screwed or glued. A piece that turns or slides has `"motion": "turns"` or `"slides"` with its axis and limits.

```json file=joints/j1.json
{
  "id": "j1",
  "name": "Key 1 on the board",
  "parent": "uno-1",
  "child": "switch-1",
  "moves": {
    "motion": "fixed"
  }
}
```

Gears, belts, links that move together: one joint follows another with `"follows": { "joint": "j1", "ratio": -0.5 }`. It is then at ratio × that joint, both zero as drawn. Meshing gears of 20 and 40 teeth: on the 40-tooth joint, `-0.5`. A rack on a pinion is a `slides` joint that follows the turning one, ratio in mm for each degree. A motor drives only the joint that is followed. Gear teeth are not checked for meshing, and closed linkages (rings of joints, such as a four-bar) cannot be said.

A joint moves by itself in a run only when a motor drives it: `"driven_by": { "motor": "servo-1", "ratio": 1, "offset": 0, "efficiency": { "state": "unknown", "reason": "Not measured." } }`, where `motor` is a piece whose part has an `actuator`, and the joint is at ratio × the motor + offset. Known servos and motors have theirs: take the record from `known_parts`. One motor drives one joint, because it has one shaft; anything else that moves with it `follows` that joint, and is drawn with the gears or link that make it so.

Before you say that something moves, go along it piece by piece: the motor is fixed to something that stays put, its shaft or horn touches the piece it turns, and each further piece touches the one that carries it. Draw the shaft, horn, axle, hinge pin or gear that does the carrying. `verify` fails on pieces that float and on joints whose pieces stand apart.

## A material

`materials/pla.json`. `family` is `metal`, `wood`, `masonry`, `glass`, `plastic`, `rubber`, `filament`, `resin` or `other`. Every figure needs its source, so leave what you do not have as unknown.

```json file=materials/pla.json
{
  "id": "pla",
  "name": "PLA",
  "family": "filament",
  "properties": {
    "density": [
      {
        "value": {
          "state": "unknown",
          "reason": "No datasheet of the filament yet."
        }
      }
    ]
  }
}
```

## What to buy

`buying.json` holds what to buy, where, and what selling costs. Only write what you saw on a page: the shop, the link, the price and the day. `part` is the id of a part of the project. Money is in millionths, so 4.50 is 4500000. An offer of yours is a proposal until the user takes it.

```json file=buying.json
{
  "format": 1,
  "currency": "GBP",
  "country": "GB",
  "units": 1,
  "items": [
    {
      "id": "switch",
      "name": "Key switch",
      "each": 1,
      "supply": { "by": "bought" },
      "offers": [
        {
          "id": "switch-shop",
          "shop": "Example shop",
          "link": "https://example.com/switch",
          "price": { "millionths": 4500000, "currency": "GBP" },
          "pack": 10,
          "min_packs": 1,
          "price_steps": [],
          "tax": "unknown",
          "seen": "2026-12-30",
          "brought_by": { "who": "agent", "name": "research" }
        }
      ]
    }
  ],
  "selling": {
    "batches": [100],
    "costs": [
      {
        "id": "packaging",
        "kind": "packaging",
        "how": { "how": "each", "amount": { "millionths": 300000, "currency": "GBP" } },
        "note": "Quoted by the shop",
        "link": "https://example.com/box",
        "seen": "2026-12-30"
      }
    ]
  }
}
```

## A simulated run

`simulations/s1.json` says what happens in a run: which buttons are pressed and when. `boards` names the built firmware that a board runs. You cannot make built firmware by writing a file, so leave `boards` empty unless the project already has it, and say that the run has no program yet.

```json file=simulations/s1.json
{
  "id": "s1",
  "name": "Press key 1",
  "boards": [],
  "start": [],
  "contact": "is_reported",
  "inputs": [
    {
      "at_seconds": 0.5,
      "input": {
        "input": "press",
        "instance_id": "switch-1"
      }
    },
    {
      "at_seconds": 1.0,
      "input": {
        "input": "let_go",
        "instance_id": "switch-1"
      }
    }
  ],
  "seconds": 2.0
}
```

A `press` and a `let_go` may name a `key`: one of `1234567890ABCD*#` on a keypad; on an infrared receiver a key of its
remote (`power`, `vol+`, `func`, `prev`, `play`, `next`, `down`, `vol-`, `up`, `eq`, `st`, `0` to `9`); on a card reader
`card` or `fob`, which `press` holds to it.

### Checking a requirement

A requirement that a run can show gets `checks` in a saved run. Each says what must be so at one moment: a piece's reading (`instance_id`, its `field`, and `equals`, `min`, `max` or `contains`), or only `contains`, for what the board has printed by then. The fields are those that the tool `run` answers in `parts_at_the_end`, such as `lit` ("yes" or "no") of a light, `hz` of a buzzer, `rows` of a character display or `position` of a servo.

```json
"checks": [
  { "requirement_id": "r1", "at_seconds": 0.8, "instance_id": "led-1", "field": "lit", "equals": "yes" },
  { "requirement_id": "r1", "at_seconds": 1.8, "instance_id": "led-1", "field": "lit", "equals": "no" }
]
```

The requirement is shown as passed only when every one of its checks is met in a saved run of the design as it is, so call `run` on it, without `talk`, after you write it. Check what would differ if it did not work, such as off before and on after. Add checks only for what the run really shows, and never change what a check wants to make it pass. A requirement that a run cannot show, such as how it feels, gets none.

## Firmware

A sketch is an ordinary file, such as `firmware/pad/pad.ino`. Write it for the board in the project and the pins that are wired. Writing it does not build it or try it, so say that it is untried.
