# From an idea to a design

Do not stop between steps to ask; end with the one thing the user can do next.

1. **Ask** what the product is for, who uses it, and what decides its size: how many of each control, wired or wireless, budget, buy or make. A few questions at a time.
2. **Requirements.** Write what it must, should and could do, in words that can be tried.
3. **Parts and pins.** Choose the board first, and check that it can do what the requirements ask. openform cannot try every board in its simulation. It can for an Arduino Uno or Nano and for an ESP32-S3 with simple parts, and for an ESP32-S3 it also shows what the board would type as a USB keyboard. An Arduino Mega 2560 cannot be tried there, but openform builds its sketch and writes it to the board. For any other board, design and code it all the same, build with its own tools, and say what is untested.
4. **Wiring.** Every pin that is used gets one job. Name the pin on both ends of each wire. Check it with `wiring`.
5. **Shapes and places.** Read the skill "shapes". Everything that can be seen gets a shape and a place, bought parts too, as a plain body of their usual size. Give the case room for the parts and their wires. A size that comes from no datasheet is a guess, so say it. Keep each shape with `save_shape` and look at the whole product with `look`.
6. **Check** with `check`, `fit`, then `weight` and `costs`. Try it with `run` once there is firmware.
7. **Firmware**, when the pins are settled. It stays untried until it is built and run.

How the records get there: when your instructions describe an openform design block, hand over the first design that way. Otherwise write the files, as the skill "records" shows.
