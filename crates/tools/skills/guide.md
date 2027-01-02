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
- Order matters. Bring out a part only in the step that first connects it, never earlier, and have no step that only looks for or looks at a part. Every step has `pieces`, `wires`, `computer` or `action`, so that there is something to see.
- Build the product for good, in one run of steps. A breadboard practice is a last resort: add it only when the user asks for it or says they are unsure, or when the circuit is a guess that a solder joint would be costly to undo. Its steps have `"breadboard": true` and come first: name what goes in in `pieces` and the jumper wires in `wires`, one or two at a time, then load the program and test it, then take it apart. openform draws the breadboard and picks the holes, so name no holes or rows.
- The order that works: print; cut all wires, strip all; then for each thing, solder its wires, feed them through any hole, and only then fit it. Load the program, power it, try it, and finish by tidying the wires.
- Every join must be possible in the real object. Say how each thing is held (screw, glue, press, clip) and how a hand reaches it. A wire that ends inside a body needs a hole and an opening: say which side it is on and to turn the product to it. A plug or part goes through a hole only if it fits; otherwise solder after threading.
- The steps assemble the whole product, not only its wires. Each piece has a step that says how it goes in and what holds it there: slide it into a slot, clip or press it in, screw it, tape it or glue it. Name the faces that the tape or glue goes between, and put the tape, glue or screwdriver in `tools`. A lid, cover, window or button cap is a step too.
- Build to the user's goal. Read the brief and `decisions.md`; if neither says whether this is a personal project or a finished product to give or sell, ask and wait for the answer before you design how it is held or write a step, and add the answer to `decisions.md`. For a personal project, tape and hot glue are fine. For a finished product, design screws, clips or slots into the shapes, show no tape or glue, and let a part that wears out or breaks be taken out again.
- The last step shows the finished product, closed up as it will be used. Never end at loose wiring.
- `action` is what hands do: `{ "do": "cut", "cm": 15 }` (how long to cut each wire, with some to spare, from where the parts sit; leave `cm` out if you cannot tell), `{ "do": "strip" }`, `{ "do": "solder", "at": "<piece id>" }` with the one wire in `wires`, `{ "do": "cover" }`, `{ "do": "plug", "into": "<board's piece id>" }` for the USB cable and `{ "do": "unplug", "from": "<board's piece id>" }` to take it out, and `{ "do": "test" }`. A pin that takes a jumper, such as a board's socket, is not soldered.
- On the computer, leave no click out: the web address before a download button, the board and then the port before Upload. Paste into an emptied editor.
- The words must agree with the picture: name pins as the project names them, and give no other way of doing it.
- A small product takes 20 to 30 steps. Cut all the wires in one step and strip them in one. The solder picture already shows the heat-shrink going onto the wire first, so it needs no step of its own.
- `tools` names them. `caution` warns of one real danger in this step. `check` says what the user should see before going on.

Write for somebody who has never built anything. Use everyday words, explain a term such as "header pin" where it first appears, and say which way round a thing goes. Cover everything from the printed or bought parts to the first time it is switched on, including soldering, plugging in and loading the firmware when the product needs them.

Start from the ready-made steps at the end of this skill: copy one, fill in the {…} words and its `pieces` and `wires`, and change its words only where your product differs. Write your own only for what none of them covers.

Keep steps small: one action each. Write no time, difficulty, torque or rating that nobody has given you. openform adds its own warnings for hot tools, blades, lithium cells and mains voltage, so do not rely on it to find others.

After writing, run `check`. It says which pieces, wires and parts no step puts in. Repair that. openform does not check that the steps are right or safe, and neither have you: say so.

Ticks, notes and photos are the user's. You cannot set them.
