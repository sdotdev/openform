# Checking a design

1. Run `check`. Repair each problem it names, then run it again. It stops at the first rule that the records break, so one repair can show the next.
2. Run `weight` and `costs`. Name what they list as unknown or unpriced, and do not fill it with a guess.
3. Compare the requirements with the parts: for each `must`, say which part or file meets it, or that nothing does yet.
4. Say what these tools cannot check: the electrical rules of the wiring, the shapes and how they fit, and whether the firmware works. openform checks wiring and fit in its own tabs, and the user runs the simulation there. You cannot see those results through these tools.
