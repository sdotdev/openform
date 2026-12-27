# Test firmware

Each `.hex` file is the `.ino` beside it, built for an Arduino Uno. The builds hold code from:

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| Arduino AVR core, with Wire | 1.8.6 | LGPL-2.1 or later | https://github.com/arduino/ArduinoCore-avr/tree/1.8.6 |
| avr-libc | with avr-gcc 7.3.0-atmel3.6.1-arduino7 | Modified BSD | https://github.com/avrdudes/avr-libc |

To build one again, also with a changed library, compile it for `arduino:avr:uno` with those versions.
