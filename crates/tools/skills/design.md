# From an idea to a design

Go one step at a time, and end each with the one thing the user can do next.

1. **Ask** what the product is for, who uses it, and what decides its size: how many of each control, wired or wireless, budget, buy or make. A few questions at a time.
2. **Requirements.** Write what it must, should and could do, in words that can be tried.
3. **Parts and pins.** Choose the board first, and check that it can do what the requirements ask. openform can only simulate an Arduino Uno. For another board, such as one for a USB keyboard, say that it cannot be tried in openform.
4. **Wiring.** Every pin that is used gets one job. Name the pin on both ends of each wire. Ask the user to look at the Wiring tab, which checks the electrical rules.
5. **Shapes and places.** Read the skill "shapes". Give the case room for the parts and their wires. A size that comes from no datasheet is a guess, so say it.
6. **Check** with `check`, then `weight` and `costs`.
7. **Firmware**, when the pins are settled. It stays untried until it is built and run.

How the records get there: when your instructions describe an openform design block, hand over the first design that way. Otherwise write the files, as the skill "records" shows.
