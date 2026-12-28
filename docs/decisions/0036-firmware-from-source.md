# 0036: Firmware is built by openform from the project's sketch

**Date:** 28 December 2026. **Status:** decided.

## Decision

- **The compiler is an engine.** It is fetched from Arduino's own server at the user's press, with pinned sizes and SHA-256 sums, and trimmed while it is unpacked to what trial 0.7 showed an Uno build needs: about 96 MB to fetch and 62 MB on disk. openform hosts and ships none of it. The licence texts are written into its folder.
- **The sketch is the project's `firmware` folder:** every `.ino`, `.cpp`, `.c` and `.h` file directly in it. As arduino-cli does, openform joins the `.ino` tabs, includes `Arduino.h` and declares the functions. `#line` keeps each mistake at the file and line that was written.
- **The libraries are those that come with it:** Servo, Wire, SPI, EEPROM and SoftwareSerial.
- **`build_firmware` builds and saves.** A good build is the next version of the result `firmware`, with the sketch's files as its sources, so it shows as out of date when one changes. A bad build saves nothing and lists each mistake.
- **One record for one build.** The gate records the press once and allows only programs inside the engine's folder (`Gate::engine_by_hand`). The yes to the download said that they are run later.
- **A build copies no other file of the computer into the project.** A sketch that includes a file outside its own folder and the compiler's, or whose assembler text could copy a file (`.incbin` and what can spell it), is not built. Agents write sketches, and can read what is built.

## Limits

- The Arduino Uno (ATmega328P) only. No flashing, serial monitor or Code tab.
- A function with a default value in an `.ino` file must be declared by the user before it is used.
- Other libraries cannot be added.
- On an Apple silicon Mac the compiler needs Apple's Rosetta, because Arduino publishes no other. Trial 0.7's own build would remove that, and needs openform to host it, which waits for the owner.
- The firmware has not been tried on a real board.
