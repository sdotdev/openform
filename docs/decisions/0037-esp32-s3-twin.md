# 0037: The ESP32-S3 twin

28 December 2026. **Status:** proposed, waits for the lead. It is package 2.12.

## What trial 0.4 proved

Real, unchanged firmware runs in [esp32sim](https://github.com/Xorlev/esp32sim) (MIT). Serial, buttons, an I2C screen and an SPI colour screen work. A USB keyboard works only with a model of the USB controller that we wrote, and nobody has compared that with a real chip. Our pinned commit 142805d is still the newest one on 28 December 2026.

## Proposal

- **One twin, two chips.** The ESP32-S3 becomes a second `Chip` in `packages/twin`, beside the Uno. The wires, buttons, screens, motors, clashes, saved runs and "Find a fix" stay as they are, because they only speak to a chip through its pins. The part record says `twin_model: "esp32-s3"`.
- **It runs in the same web worker,** as WebAssembly. The trial measured 1.0 MB compressed for esp32sim's own module. We build a smaller one from the pinned commit, with our USB model and a thin layer that tells the twin of each pin change and I2C byte. Its licence goes into the app's list. No program of its own, no port, and nothing new for the gate.
- **Keys.** They are buttons on pins, or a grid of them. A dial that turns without end (a rotary encoder) needs a new part model.
- **Screens.** The SSD1306 model that the Uno uses serves both chips. An ST7789 colour screen needs SPI in the `Chip` interface and a part model.
- **What a USB keyboard shows.** A block "Typed over USB, in the simulation" lists the keys that a computer would receive, such as "Command + C". Beside it always stands: "openform's own model of USB, not compared with a real board. A real computer may refuse the device." It never types into the user's computer.
- **Firmware** is one merged `.bin` file, as `esptool` makes it (bootloader, partition table and sketch), so the rule of one file for each firmware result stays. An Uno keeps its `.hex`.
- **Slow sketches.** A loop without a `delay` ran at 0.2 to 0.5 of real time. The twin already says when it is slower than real time. It also says which one line helps.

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

1. **The chip:** blink, serial and a button from real firmware in the worker, in the browser tests and in the real app. Speed measured on a Windows machine of GitHub.
2. **The macropad:** keys, the SSD1306 screen, and the USB block. The test is S's own product: a macropad with keys and a screen, from an empty project to a run that shows what it types.
3. **The parts:** rotary encoder and ST7789.
4. **The compiler,** by the owner of 2.11.

Until step 4, only firmware that somebody has built elsewhere can run, and the list of what is missing says so.

## What it will not show

Wi-Fi, Bluetooth, sound, sleep, power use and exact timing. Each run lists them under what the simulation leaves out.

## Questions for the lead

1. Is our own model of USB fit to show, with the words above beside it? **Proposed: yes.** Without it a macropad shows its screen and keys and never what it types.
2. The module needs Rust's `wasm32-unknown-unknown` target in our checks and installers. **Proposed: build it there from the pinned commit,** and keep only our own layer and the USB model in the repository.
