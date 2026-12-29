# Code from others in these projects

`v3/firmware/arm.hex`, and the same file under `v3/artifacts/files` and in `v2`, is `arm.ino` built for an Arduino Uno. The build holds code from:

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| Arduino AVR core | 1.8.6 | LGPL-2.1 or later | https://github.com/arduino/ArduinoCore-avr/tree/1.8.6 |
| Arduino Servo | 1.3.0 | LGPL-2.1 or later | https://github.com/arduino-libraries/Servo/tree/1.3.0 |
| avr-libc | with avr-gcc 7.3.0-atmel3.6.1-arduino7 | Modified BSD | https://github.com/avrdudes/avr-libc |

To build it again, also with a changed library, compile `arm.ino` for `arduino:avr:uno` with those versions. Line endings in the file here are LF.

# Shapes for the desk arm

`v3-shapes` holds only what is added to `v3`: copy it on top of a copy of `v3`. The base, the arm, the lid, the Uno, the servo, the button, the light and the resistor are then parts made by code, with the files as the core and the CAD engine write them, the last three have places beside the base, and the base and the lid have the weight figures of their shapes. `v3` itself has none, because other tests count on that.

`apps/desktop/src/cad/example.test.ts` checks that every file is what the code gives, and makes them again when it is asked to. Its first lines say how. `packages/twin/tests/desk-arm.test.ts` checks that these shapes have one clash.

The Uno and the servo are drawn here from published figures. No drawing or shape of anyone else is copied. All were read on 28 December 2026.

| Figures | From | Licence |
| --- | --- | --- |
| The Uno's outline, pins and cable sockets | KiCad's footprint `Arduino_UNO_R3`, version 20260206, at [18227ee](https://gitlab.com/kicad/libraries/kicad-footprints/-/blob/18227ee1af2680cab46c6ed908dd53e9272a6116/Module.pretty/Arduino_UNO_R3.kicad_mod) | CC-BY-SA 4.0 with KiCad's exception, which lets its data be used in products, also closed and commercial ones |
| Which pad is which pin | KiCad's symbol `Arduino_UNO_R3`, at [485804a](https://gitlab.com/kicad/libraries/kicad-symbols/-/blob/485804ab03b415f530dd88224c9b7aafad892de4/MCU_Module.kicad_symdir/Arduino_UNO_R3.kicad_sym) | The same |
| The servo's sizes | <https://dac70r.github.io/ELEC3300/Labs/SG90.pdf> | None named. Only sizes were taken |

Arduino's own data sheet A000066, page 10 (<https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf>), prints the same length of 66.04 mm for the main part of the board and shows the same outline. It does not say where the pins are. KiCad's stand 2.54 mm apart, with the wider step between 7 and 8 that the board is known for.

These are not from a drawing: the board is 1.6 mm thick and its pin headers are 8.5 mm high, which are the usual figures.
