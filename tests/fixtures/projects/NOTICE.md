# Code from others in these projects

`v3/firmware/arm.hex`, and the same file under `v3/artifacts/files` and in `v2`, is `arm.ino` built for an Arduino Uno. The build holds code from:

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| Arduino AVR core | 1.8.6 | LGPL-2.1 or later | https://github.com/arduino/ArduinoCore-avr/tree/1.8.6 |
| Arduino Servo | 1.3.0 | LGPL-2.1 or later | https://github.com/arduino-libraries/Servo/tree/1.3.0 |
| avr-libc | with avr-gcc 7.3.0-atmel3.6.1-arduino7 | Modified BSD | https://github.com/avrdudes/avr-libc |

To build it again, also with a changed library, compile `arm.ino` for `arduino:avr:uno` with those versions. Line endings in the file here are LF.

# Shapes for the desk arm

`v3-shapes` holds only what is added to `v3`: copy it on top of a copy of `v3`. The base, the arm and the lid are then parts made by code, with the files as the core and the CAD engine wrote them, and the lid has the weight figures of its shape. `v3` itself has none, because other tests count on that. `packages/cad/tests/example.test.ts` checks that the code still gives these shapes.
