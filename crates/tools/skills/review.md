# Checking a design

1. Run `check`. Repair each problem it names, then run it again. It stops at the first rule that the records break, so one repair can show the next.
   Repair what it lists under `not_drawn` and `in_brief_only` too: the user sees a product with those missing. Look at each shape with `shape`, and go through the sketch in the brief form by form. Say what is still missing.
2. Run `weight` and `costs`. Name what they list as unknown or unpriced, and do not fill it with a guess.
3. Compare the requirements with the parts: for each `must`, say which part or file meets it, or that nothing does yet.
4. Look at the whole product with `look`, cut open with `cut` where something is inside. Run `wiring` and `fit`, and `run` once there is firmware. Pass on what each lists as not checked: no tool says that the product works or is safe.
5. Check it as a mechanic would, with `look` and `verify`: nothing floats; every moving piece is carried by something it touches; one motor turns one shaft; what follows it has gears or a link you can see; a vehicle has every wheel it stands on; what is launched or lifted has something that pushes or pulls it; and each part looks like what its name says. Repair what fails before you answer.
