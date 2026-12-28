# Electronics studio (4.2)

Done when a person can see the wiring, change it, trust what is said about it, and take it to KiCad or a board maker. The vision has it in [beginning.md](../beginning.md), 5.3. Written on 28 December 2026.

## What is there

- **Parts** have pins with a role, voltages and currents, each with its source. **Wires** join two pins.
- **A run** checks the wiring at its start: shorts, a missing ground, wrong voltages and too much current.
- Nothing shows the wiring, and it is only checked by a run, which needs firmware.

## The pull requests, in order

Each is useful without the next.

1. **See and check it.** A tab "Wiring" with a drawing, what is joined, and the mistakes with their pins, without a run ([0033](../decisions/0033-wiring.md)).
2. **Change it.** Join two pins, take a wire away and give it a colour, by mouse and by keyboard. The check follows at once.
3. **A KiCad schematic,** written from the records by openform's own code, read back before it is kept, and saved as a result.
4. **KiCad's own checks,** with the copy that the user has installed. Where there is none, the screen says that they did not run.
5. **The circuit board,** with a brief of its own. tscircuit goes in only when the licence of each of its packages is traced.

## Rules

- A figure that nobody knows stays unknown, and what follows from it is "not checked".
- Never "correct" or "safe". Mains voltage is not something that openform checks.
- KiCad stays a program of its own. Nothing is downloaded before the user presses for it.

## Tests

- **Known mistakes,** each as small wiring with the one right answer, and the same wiring without the mistake.
- **The check and a run** say the same about the same wiring.
- **In the browser,** by mouse and by keyboard, with the words that a screen reader gets, in both themes.
- **In the real app** on Linux, once for each pull request.
