# The assembly guide

The user sees it under Build, Assembly: one step at a time, with a picture of the product up to that step. You write the steps as files, `steps/<id>.json`, one a step. The id is the file's name: letters, digits, hyphens and underscores.

Read the project first with `overview`. Every piece and wire you name must be there.

```json file=steps/fit-switch.json
{
  "title": "Fit the switch",
  "instruction": "Press the switch into the square hole until it clicks.",
  "more": "The two legs point towards the back.",
  "after": [],
  "pieces": [],
  "wires": [],
  "parts": [],
  "tools": [],
  "check": "The switch sits flat and presses down freely."
}
```

- `title` is at most 80 characters. `instruction` is one sentence, at most 240. Put anything longer in `more`, which is folded.
- `after` lists the ids of the steps that must be done first.
- `pieces` and `wires` are ids from the project. Put each piece in one step, and each wire in at least one: every step that works on a wire, such as soldering one of its ends, names it, so that the user sees where it goes.
- `parts` is for what is no piece of its own, such as screws: `[{ "part_id": "screw-m3", "count": 4 }]`.
- The user sees each step as a picture that moves, with very few words. It is drawn from what you name: `pieces` fly into place, `wires` are plugged from pin to pin, `parts` are counted out, `computer` is acted out. So a step needs at least one of them wherever it can, and `title` should say the action in a few words.
- `computer` is for what is done on a computer, such as loading the firmware: `[{ "do": "click", "on": "Upload" }]`. The others are `{ "do": "copy", "text": "…" }`, `{ "do": "paste", "into": "the empty sketch" }`, `{ "do": "press", "keys": ["Ctrl", "S"] }` and `{ "do": "type", "text": "…" }`. Name buttons as the program writes them, and give the real text to copy.
- `tools` names them. `caution` warns of one real danger in this step. `check` says what the user should see before going on.

Write for somebody who has never built anything. Use everyday words, explain a term such as "header pin" where it first appears, and say which way round a thing goes. Cover everything from the printed or bought parts to the first time it is switched on, including soldering, plugging in and loading the firmware when the product needs them.

Keep steps small: one action each. Write no time, difficulty, torque or rating that nobody has given you. openform adds its own warnings for hot tools, blades, lithium cells and mains voltage, so do not rely on it to find others.

After writing, run `check`. It says which pieces, wires and parts no step puts in. Repair that. openform does not check that the steps are right or safe, and neither have you: say so.

Ticks, notes and photos are the user's. You cannot set them.
