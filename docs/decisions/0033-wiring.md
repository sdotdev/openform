# 0033: The wiring, drawn and checked

28 December 2026. Package 4.2, part 1.

## Decided

- **The records are the only source.** The drawing, the list and the check all read the pins of the parts and the wires. Later the files for KiCad and the circuit board come from them too, never the other way round.
- **A tab "Wiring" of its own, after "Parts".** The work goes from the parts to what joins them.
- **openform draws it itself.** tscircuit draws schematics well, but it is 16.5 MB from 84 packages, and some of those have no licence text. It stays in question for the circuit board only.
- **One set of rules.** `checkWires` in `packages/twin` calls the same check that a run makes at its start, without firmware. So the tab and a run always say the same.
- **New in that check, so new in a run too:**
  1. Two parts that use one pin of the board. This can be meant, as with two servos that move together, so the text says what follows from it and does not call it wrong. Lights and resistors do not count, and neither do parts on the pins of a bus such as I2C.
  2. Two pins of the board that are joined. A run still names the moment in which they fight.
  3. Two outputs on one wire, and an output on a ground or a supply. The data pins of several parts on one SPI bus are meant to share a wire. For those the page says that only one may be selected at a time, and that this is not checked.
- **What openform cannot simulate is not a mistake.** It is under "What was not checked". So is a board other than the Uno, where a pin that is used twice is not found yet.
- **It never says "correct" or "safe".** With nothing found it says "No mistakes found in what was checked". What was not checked is always there to open.
- **A wire has the colour that its record gives,** so that the drawing looks like the real thing. One without a colour gets one from openform and a broken line, and the page says what that means. The list has every colour in words.
- **The keyboard uses the list.** The drawing is one picture for a screen reader, and the list under it holds the same in words. A click in the drawing picks what the list would.

## Changing the wires

- **A wire is chosen as two pins,** from two lists or by clicking them in the drawing, which then shows every pin. The lists are there for the keyboard and work alike for a screen reader.
- **What a wire would break is said before it is there.** The same check runs on the product with the new wire, and only new problems are named. The user can still add it.
- **A change is saved at once,** as a record of its own, like a size of a part. A wire that was taken away can be put back with one press, and is then the same record as before.
- **A colour is only a word in the record.** One that somebody wrote by hand stays until another is chosen.

## Not chosen

- **The symbols of a schematic,** such as the zigzag of a resistor. Boxes with the names that are printed on the parts are easier for somebody with the parts in their hands. The KiCad file will have the symbols.
- **Moving the boxes by hand.** The places would need a record of their own, and the drawing puts itself in order again after each change.
