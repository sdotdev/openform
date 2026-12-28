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
  "count": 2,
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
    }
  ],
  "joined_pins": [],
  "shared_limits": [],
  "settings": {}
}
```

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

A wire from one pin of a piece to another, `wires/w1.json`. Both pieces and both pins must exist.

```json file=wires/w1.json
{
  "id": "w1",
  "from": { "instance_id": "switch-1", "pin_id": "a" },
  "to": { "instance_id": "switch-2", "pin_id": "a" },
  "colour": "black"
}
```

```json file=instances/switch-2.json
{
  "id": "switch-2",
  "part_id": "switch",
  "name": "Key 2",
  "place": { "state": "unknown", "reason": "Not placed yet." },
  "held": false
}
```

## A board

Some pins of an Arduino Uno, `parts/uno.json`. Give a board every pin that the wiring uses. A pin's `can` says what else it does: `analog_in`, `analog_out`, `pwm`, `i2c_data`, `i2c_clock`, `spi_data`, `spi_clock`, `spi_select`, `serial_send`, `serial_receive` or `interrupt`. Fill in volts and amps only from the board's own datasheet, with it as the source.

```json file=parts/uno.json
{
  "id": "uno",
  "name": "Arduino Uno",
  "count": 1,
  "mass": {
    "from": "supplied",
    "mass": {
      "state": "unknown",
      "reason": "Not weighed yet."
    },
    "centre_of_gravity": {
      "state": "unknown",
      "reason": "Not measured yet."
    },
    "inertia": {
      "state": "unknown",
      "reason": "Not measured yet."
    }
  },
  "pins": [
    {
      "id": "5v",
      "label": "5V",
      "role": "source",
      "can": [],
      "volts": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "max_amps": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "place": {
        "state": "unknown",
        "reason": "Not measured yet."
      }
    },
    {
      "id": "gnd-1",
      "label": "GND",
      "role": "ground",
      "can": [],
      "volts": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "max_amps": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "place": {
        "state": "unknown",
        "reason": "Not measured yet."
      }
    },
    {
      "id": "d2",
      "label": "2",
      "role": "input_or_output",
      "can": [
        "interrupt"
      ],
      "volts": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "max_amps": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "place": {
        "state": "unknown",
        "reason": "Not measured yet."
      }
    },
    {
      "id": "d9",
      "label": "~9",
      "role": "input_or_output",
      "can": [
        "pwm"
      ],
      "volts": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "max_amps": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "place": {
        "state": "unknown",
        "reason": "Not measured yet."
      }
    },
    {
      "id": "a4",
      "label": "A4",
      "role": "input_or_output",
      "can": [
        "analog_in",
        "i2c_data"
      ],
      "volts": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "max_amps": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "place": {
        "state": "unknown",
        "reason": "Not measured yet."
      }
    },
    {
      "id": "a5",
      "label": "A5",
      "role": "input_or_output",
      "can": [
        "analog_in",
        "i2c_clock"
      ],
      "volts": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "max_amps": {
        "state": "unknown",
        "reason": "Not taken from a datasheet yet."
      },
      "place": {
        "state": "unknown",
        "reason": "Not measured yet."
      }
    }
  ],
  "joined_pins": [],
  "shared_limits": [],
  "settings": {}
}
```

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

## Firmware

A sketch is an ordinary file, such as `firmware/pad/pad.ino`. Write it for the board in the project and the pins that are wired. Writing it does not build it or try it, so say that it is untried.
