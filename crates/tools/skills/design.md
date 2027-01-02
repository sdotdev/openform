# From an idea to a design

After the questions of step 1, do not stop between steps to ask; end with the one thing the user can do next.

1. **Ask** what the product is for, who uses it, whether it is a personal project or a finished product to give or sell (the skill "guide" says what that changes; if you do not know this, ask and wait for the answer before you design anything, and keep it in `decisions.md`), and what decides its size: how many of each control, wired or wireless, budget, buy or make. A few questions at a time.
2. **Requirements.** Write what it must, should and could do, in words that can be tried.
3. **Parts and pins.** Choose the board first, and check that it can do what the requirements ask. openform cannot try every board in its simulation. It can for an Arduino Uno or Nano and for an ESP32-S3, ESP32-C3 or Raspberry Pi Pico with simple parts, and for an ESP32-S3 it also shows what the board would type as a USB keyboard. An Arduino Mega 2560 cannot be tried there, but openform builds its sketch and writes it to the board. For any other board, design and code it all the same, build with its own tools, and say what is untested.
4. **Wiring.** Every pin that is used gets one job. Name the pin on both ends of each wire. Check it with `wiring`.
5. **Shapes and places.** Read the skill "shapes". Everything that can be seen gets a shape and a place, bought parts too, as a body that looks like them, at their usual size. Give the case room for the parts and their wires. A size that comes from no datasheet is a guess, so say it. Keep each shape with `save_shape` and look at the whole product with `look`.
6. **Check** with `check`, `fit`, then `weight` and `costs`. Try it with `run` once there is firmware.
7. **Firmware**, when the pins are settled. It stays untried until it is built and run.

How the records get there: when your instructions describe an openform design block, hand over the first design that way. Otherwise write the files, as the skill "records" shows.

## Make it safe to build

- Name each bought part by its exact maker's part number, transistors and regulators too, and give each power pin `max_amps` from its datasheet.
- A light or regulator of 1 W or more needs a heatsink and a current limit: list both as parts, or say which one is built in and where the datasheet says so.
- Put a fuse or resettable fuse on a supply that can give more than 0.5 A. Do not power a load of more than 0.5 A through a board that runs on USB.
- The model keeps the shapes of the concept sketch that the user saw: a cone stays a cone. Say so when a part has to differ, and why.
- Leave room in the case for wires and air, and say the print orientation and any tight fit.
