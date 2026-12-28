# 0042: Wiring can come from a SKiDL script

28 December 2026. Package 2.17, the circuit half of [0041](0041-shapes-by-a-script.md).

## Decided

- **The language is SKiDL**, a Python library that describes circuits (MIT). It is one method among others. A few wires are as easy by hand or as records.
- **The wiring records stay the one source.** The script is not kept. It is read into parts, pins and wires, and openform shows what would change. Only the user's press writes it, as one change that one press takes back.
- **It runs in the sealed box of 0041**, with the same policy and limits, and with files of its own. The same rules hold for its answer: nothing is believed, and every piece and pin in it is looked up again. Its size has a limit too: 500 parts, 5,000 pins and nets, 20,000 joins.
- **A script gets the pieces of the project** as `Part("project", "Uno")`. Their pins are found by exactly what is printed beside them, or by their id.
- **A wire that the user has and the script does not stays**, unless the user ticks that it goes. A script about one corner of a circuit must not undo the rest.
- **A named part that is there already is that piece**, so that a script can be read again. If the script describes it otherwise, such as with 330 Ω instead of 220, the proposal says so and the project's part stays.
- **In the chat**, an agent hands a script over in an `openform` block of the kind `circuit` (0034), and the user gets the same proposal there. It can try the script before that with the check `wiring` (0040), which changes nothing.

## Why SKiDL

Six circuits, from a light with a button to a grid of keys, were written from the same words by fresh agents of a small and a middle size.

| | Right | Licence |
| --- | --- | --- |
| Plain list of wires | 12 of 12 | Ours |
| SKiDL | 12 of 12 | MIT |
| tscircuit | 1 or 2 of 6 | MIT |

tscircuit took two to three times longer. **The plain list did as well as SKiDL, so a script is no better at a small circuit.** It is for wiring that repeats or is calculated, for circuits that exist as a script already, and for agents that think in it.

A fresh agent then got only what openform tells every agent in the chat, and answered seven requests. The first three showed two faults: there was no transistor, and a button for a board that was there came as a new design, which would have added a second board. Both are repaired, and the next four were right.

## What openform changes in SKiDL

- **Its search for pins is replaced.** The original one ignores capitals, takes a part of a name and splits at spaces, so it can join a pin that nobody meant.
- **An error ends the script** with its line. SKiDL would log it and go on.
- **There are no part libraries.** Common parts (resistors, capacitors, diodes, transistors, buttons, connectors) have the names and pin numbers that KiCad gives them, written here by hand. A script describes any other part itself, and the message says how. No file of KiCad's libraries is shipped, so their licence does not come in.
- **Its simulator stays out:** InSpice is GPL. So do its drawings and its lists for board makers.

## What it costs

| | |
| --- | --- |
| Download and disk | 0.14 MB more, on top of 0041 |
| First script after a pause | 2.6 seconds |
| The next one | Less than 0.1 seconds |
| Memory while it is there | About 110 MB, gone 15 seconds after the last script |

Measured in Chromium on Linux.

## Limits

- **openform does not say that a circuit is right.** It shows which problems of its own checks (0033) would be new. SKiDL's own check is not used, because it knows less about the parts of the project.
- **A new part has pins and a name, and nothing else.** Weight, voltage and place stay unknown until someone gives them. A resistor also gets the resistance that the script says, marked as an estimate.
- **Only the pins that the part has in the project are there.** The message lists them.
- **Pin numbers of a common part are KiCad's**, and a real part can differ, above all a transistor.
- Several names on one net become one net, and a net becomes a chain or a star of wires, not the route of a real cable.

## Not chosen

- **Keeping the script as the source of the wiring.** Then a wire added by hand and the script would say different things.
- **The KiCad libraries.** They are large, and most of them are for boards, not for modules and wires.
