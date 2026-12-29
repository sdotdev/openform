# 0053: openform puts the firmware on a real Uno and listens to it

**Date:** 28 December 2026. **Status:** decided. **Not tried on a real board.**

## Decision

- **openform writes the board itself.** The Uno's bootloader speaks a small part of STK500 version 1 at 115,200 baud, and `crates/core/src/board` speaks it. No avrdude: it would be another GPL program to host, fetch and start.
- **Only at the user's press, on a button that names the port.** The gate records the port first (`Gate::device_by_hand`). No tool of an agent can list, open or write a port.
- **Only a listed USB port is opened**, never a path from elsewhere.
- **Only an Uno.** Nothing is written unless the chip gives the signature of an ATmega328P or 328PB. What is written is read back and compared. The bootloader and the fuses cannot be changed this way, so a write that fails can be done again.
- **Only the saved result "firmware"**, the version that the button names.
- **What a board prints is data.** openform keeps the last 64 KB in memory, shows it beside what the simulation printed, and saves none of it. It reaches an agent only if the user copies it into the chat.
- **The crate is `serialport`** (MPL-2.0), without libudev. It tells each port's USB numbers, which `serial2` does not.

## What was looked at

- avrdude's [`arduino` programmer](https://github.com/avrdudes/avrdude/blob/main/src/arduino.c), for the restart through DTR and RTS, and Atmel's note AVR061 for the protocol. Facts only, no code.
- Arduino's [boards.txt](https://github.com/arduino/ArduinoCore-avr/blob/master/boards.txt) for the speed and the room.

## Limits

- No ESP32-S3, no Nano with the old bootloader (57,600), no Uno R4.
- openform cannot send text to the board.
- Some Windows computers need the maker's driver for a copy with a CH340 chip.
- On Linux the user must be in the group that owns the port, mostly `dialout`.
