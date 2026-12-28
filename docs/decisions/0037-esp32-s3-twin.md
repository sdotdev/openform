# 0037: The ESP32-S3 twin

28 December 2026. **Status:** accepted, steps 1 to 3 are built. It is package 2.12.

## What trial 0.4 proved

Real, unchanged firmware runs in [esp32sim](https://github.com/Xorlev/esp32sim) (MIT). Serial, buttons, an I2C screen and an SPI colour screen work. A USB keyboard works only with a model of the USB controller that we wrote, and nobody has compared that with a real chip. Our pinned commit 142805d is still the newest one on 28 December 2026.

## Decision

- **One twin, two chips.** The ESP32-S3 becomes a second `Chip` in `packages/twin`, beside the Uno. The wires, buttons, screens, motors, clashes, saved runs and "Find a fix" stay as they are, because they only speak to a chip through its pins. The part record says `twin_model: "esp32-s3"`.
- **It runs in the same web worker,** as WebAssembly. openform builds it from the pinned commit, with our USB model and a thin layer (`packages/twin/esp32-s3`) that tells the twin of each pin change and of each byte on I2C and SPI. The app gets two files: the emulator (1.2 MB, 0.38 MB compressed) and the chip's own start-up code from Espressif (0.95 MB, 0.42 MB compressed). They are read only when a design has this chip. Their licences go into the app's list. No program of its own, no port, and nothing new for the gate.
- **Keys.** They are buttons on pins, or a grid of them. A dial that turns without end (a rotary encoder) has a part model of its own, with two contacts that open and close in turn and a switch under it. A run turns it up to one whole turn and back, in 24 clicks, because an input of a run has a place between 0 and 1 and no more.
- **Screens.** The SSD1306 model that the Uno uses serves both chips. So does the ST7789 colour screen (built). It hears whole bytes from the SPI hardware of either chip, and single bits when a sketch moves the wires itself. Nothing answers over SPI yet, so an SD card and other parts that do are missing.
- **What a USB keyboard shows.** A block "Typed over USB, in the simulation" lists the keys that a computer would receive, such as "Cmd/Win + C". Beside it always stands: "openform's own model of USB, not compared with a real board. A real computer may refuse the device." It never types into the user's computer. The letters are those of a US keyboard. Nothing goes back, so the light of Caps Lock and text over the same cable are missing. A device with more than one keyboard interface is written for and not tried with firmware.
- **Firmware** is one merged `.bin` file, as `esptool` makes it (bootloader, partition table and sketch), so the rule of one file for each firmware result stays. An Uno keeps its `.hex`.
- **What we change in esp32sim** is in one small patch: it asks for a voltage at the moment of measuring, says at once when a pull-up changes, lets a device follow the I2C wires to any pins, has our USB model, and keeps the chip's revision in the right word of its fuses. That last one is a mistake in esp32sim: with it, the start-up code pulled `io0` and `io8` low.
- **Slow sketches.** A sketch with a `delay` runs at about ten times real time here, and a loop without one at 0.35 to 0.4. The twin already says when it is slower than real time. It also says which one line helps.

## The compiler, without hosting anything

Measured in trial 0.7. "Trimmed" is what stays on disk.

| System | Download from the makers | Unpacked at the peak | Trimmed |
| --- | --- | --- | --- |
| Windows | 423 MB | 1,130 MB | 355 MB |
| macOS, Apple silicon | 355 MB | not recorded | 274 MB |
| Linux | 389 MB | 982 MB | 283 MB |

It comes from Espressif's and Arduino's own servers, at the user's press, with pinned checksums, in the same way as the Uno compiler (2.11, decision 0036). The screen shows both the download and the peak before the press. The trial trimmed with a Python script, which a user's computer may not have, so the engine manager has to do that itself. That work belongs beside 2.11 and not in the twin.

If S later lets openform host the trimmed set, the Windows download falls from 423 MB to 94 MB. That is S's decision, and nothing here waits for it.

## Order, each with its own proof

1. **The chip** (built): button, light, knob, a grid of keys, servo and serial, from real firmware in the worker, in the browser tests.
2. **The macropad** (built): keys, the SSD1306 screen on pins of the sketch's own choice, and the USB block. From a new project, one press runs it and shows "Hi!", "Cmd/Win + C", "Volume up" and "Shift + F13".
3. **The parts** (built): the rotary encoder, whose clicks turn the volume up and down in the USB block, and the ST7789.
4. **The compiler,** by the owner of 2.11.

Until step 4, only firmware that somebody has built elsewhere can run, and the list of what is missing says so.

## What it will not show

Wi-Fi, Bluetooth, sound, sleep, power use and exact timing. Each run lists them under what the simulation leaves out.

## Asked and answered

1. Our own model of USB may be shown, with the words above beside it, always. That holds on the screen and in what an agent is told. Without it a macropad would show its screen and keys and never what it types.
2. The module is built in our checks and installers, from the pinned commit, with Rust's `wasm32-unknown-unknown` target. The repository keeps only our own layer and the USB model.
