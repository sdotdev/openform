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
