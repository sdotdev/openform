# 0036: Firmware is built by openform from the project's sketch

**Date:** 28 December 2026. **Status:** decided.

## Decision

- **The compiler is an engine.** It is fetched from Arduino's own server at the user's press, with pinned sizes and SHA-256 sums, and trimmed while it is unpacked to what trial 0.7 showed an Uno build needs: about 96 MB to fetch and 62 MB on disk. openform hosts and ships none of it. The licence texts are written into its folder.
- **The sketch is the project's `firmware` folder:** every `.ino`, `.cpp`, `.c` and `.h` file directly in it. As arduino-cli does, openform joins the `.ino` tabs, includes `Arduino.h` and declares the functions. `#line` keeps each mistake at the file and line that was written.
- **The libraries are those that come with it:** Servo, Wire, SPI, EEPROM and SoftwareSerial.
- **`build_firmware` builds and saves.** A good build is the next version of the result `firmware`, with the sketch's files as its sources, so it shows as out of date when one changes. A bad build saves nothing and lists each mistake.
- **One record for one build.** The gate records the press once and allows only programs inside the engine's folder (`Gate::engine_by_hand`). The yes to the download said that they are run later.
- **A build copies no other file of the computer into the project, and shows none.** Agents write sketches, and can read what is built.
  - Only a copy of the sketch, in openform's own folder, is compiled. It is read from the project without following a link.
  - Each file of the sketch is compiled to assembler text, that text is checked (`.incbin` and the other names that could copy a file or spell that word, in any case), and exactly that text is assembled. So the sketch gets no link-time optimisation, and hand-written code for it is refused. The compiler's own files keep it.
  - The assembler lists each file that it opened, and a build that opened another one than the sketch's or the compiler's is refused. When it fails it lists nothing, so only its mistakes about the checked text are told.
  - openform's own empty header is included first in each file of the sketch, so that gcc loads no prepared header (`.gch`).
  - An include, `__has_include` or `GCC dependency` that is written as a path from the top of this or another computer is refused before the compiler runs. One made by a macro is opened before it is refused, which on Windows can contact another computer: only a box around the compiler closes that.
  - What gcc and the assembler say they opened is judged by its name alone, read as bytes: it is UTF-8, starts with a folder that openform passed, and holds no `..`. openform does not look the name up, where a link could lead to another file than was opened. A list that is cut off refuses the build.
  - The compiler's own files cannot include from the sketch's folder.
  - A mistake is the compiler's words only, never a line of a file.
- **A build has limits:** 200 files and 1 MB of sketch, a minute a step and five minutes in all, 2 GB of memory for each program (none on a Mac) and 256 MB for each file written (not on Windows). There is no limit for the disk as a whole. The caps are set before each program runs; the file cap now holds on a Mac too. The user can stop a build.
- **An agent may not build without a press until the compiler has a sandbox.**
- **The word list is not a sandbox.** Running the compiler where it can read only its own folder and the build folder would be stronger, and is not built. `__has_include` can still tell a sketch whether a file exists, though not what it holds.
- **An agent asks, and the user builds.** An agent hands over `{"kind":"build"}` in an `openform` block (0034), and the chat shows a card with the button. The press is the user's, so the gate is as above and openform's tool server stays read-only. The agent is told the mistakes only when the user sends them, and they are marked as the project's text. An agent that builds by itself would need its own way through the gate.

## Limits

- On Windows the compiler cannot read a folder name with letters outside the system's code page, so openform gives it Windows's short names. Where those are turned off, such a user cannot build.
- A sketch that puts bytes in a section of its own can be measured as smaller than it is.
- The Arduino Uno (ATmega328P) only. No flashing, serial monitor or Code tab.
- A function with a default value in an `.ino` file must be declared by the user before it is used.
- Other libraries cannot be added.
- On an Apple silicon Mac the compiler needs Apple's Rosetta, because Arduino publishes no other. Trial 0.7's own build would remove that, and needs openform to host it, which waits for the owner.
- The firmware has not been tried on a real board.

## The ESP32-S3

Built in the same way, and step 4 of [0037](0037-esp32-s3-twin.md).

- **Which board.** An ESP32-S3 when the design holds one and no Uno, and else an Uno.
- **The engine** takes gcc, the Arduino core 3.3.13, the chip's prebuilt libraries and esptool from Espressif's server: about 366 MB to fetch and 260 to 300 MB on disk. openform hosts none of it. arduino-cli, ctags and Python are not needed. Debug information stays in the prebuilt libraries, as openform starts no program while it installs.
- **The build** follows the core's `platform.txt` and the libraries' `flags` files for "ESP32S3 Dev Module" with USB Mode "USB-OTG": 4 MB of flash, no PSRAM, Serial on the UART pins. The result is one `.bin` of the flash. The partition table is Arduino's default, and a sketch's own `partitions.csv` is not read.
- **The same checks** as for the Uno. The firmware holds no folder of this computer.
- **Compared once** with arduino-cli 1.6.1 on a USB keyboard: the bootloader and the partition table are the same byte for byte, the memory use is the same, and the program is 344 bytes smaller, as file paths in it are shorter.
- **Libraries** are those that come with the core. Matter, Zigbee, OpenThread, ESP_SR, RainMaker and Insights are left out.
- **Not tried:** a build on Windows and on a Mac (the engine unpacks for all three, measured on Linux), and a real board.
