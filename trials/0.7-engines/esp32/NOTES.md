# ESP32-S3 build engine

Run with `python run.py` (Python 3.11.4 or later, standard library only, internet for the pinned downloads). `--no-compare` skips the untrimmed build.

## What is in it

- **arduino-esp32 3.3.13**, the ESP32-S3 parts only. People write Arduino sketches, so this compiles them as written, with the same libraries and board options. Plain ESP-IDF would also need Python, CMake and Ninja inside the app.
- **xtensa-esp-elf GCC 14.4.0**, **esptool 5.3.1**, **arduino-cli 1.6.1**, **ctags 5.8** (arduino-cli uses it to add function prototypes).
- 3.3.13 rather than the newer 4.0.0: 4.0.0 is a new major version on GCC 15, and its compiler download is over twice as large (334 MB against 144 MB on Linux, 408 MB against 198 MB on Windows). 4.0.0 was not tried.

## Measured (Linux x64 container, 4 cores, not a user's computer)

| | Bytes |
| --- | --- |
| Pinned downloads | 388.7 MB |
| Unpacked, S3 parts only, before trimming | 981.8 MB |
| Trimmed tree on disk | 282.8 MB |
| Trimmed tree as `.tar.xz` | 77.5 MB |

Trimmed parts: compiler 137 MB, S3 libraries 65 MB, arduino-cli 43 MB, esptool 19 MB, core 16 MB, ctags 1 MB. Windows and macOS sizes are in `docs/findings/0.7.md`.

The 77.5 MB figure is what openform could offer as its own download if it hosted the trimmed engine. Doing so makes openform a distributor of the GPL programs, with the source obligations that brings. Downloading from Espressif and Arduino and trimming on the user's computer costs the full 389 MB instead.

## Removed, and what each saved on Linux

| Cut | Saved |
| --- | --- |
| picolibc (the core uses newlib) | 119.1 MB |
| On-device AI and speech (`ESP_SR`, esp-dl, TFLite Micro) | 97.2 MB |
| Compiler libraries for ESP32 and ESP32-S2 | 92.7 MB |
| Debug info in the prebuilt libraries | 85.6 MB |
| `espefuse`, `espsecure`, `esp_rfc2217_server` | 65.9 MB |
| Other-chip launchers, gcov, gprof, objdump and other tools | 59.0 MB |
| Debugger files and OTA, signing and Insights helpers | 54.7 MB |
| Link-time optimiser, C++ module server, GCC plugin SDK | 41.9 MB |
| Matter | 38.3 MB |
| Zigbee | 16.3 MB |
| Default-CPU compiler libraries | 15.2 MB |
| Toolchain documentation | 3.7 MB |
| Pin files for boards with other chips | 3.4 MB |
| OpenThread | 3.0 MB |
| RainMaker and Insights | 2.9 MB |

gdb, OpenOCD, the RISC-V compiler, other chips' libraries, mkspiffs, mklittlefs and dfu-util are never downloaded.

### What a user loses

- Sketches cannot use `Matter`, `Zigbee`, `OpenThread`, `ESP_SR`, `RainMaker` or `Insights`, or the on-device AI components. The build fails with a missing header. Matter over Wi-Fi does work on an S3 with the full set, so this is a choice, not a hardware limit. These could become an optional add-on.
- Crash backtraces show function names, but not file and line, inside the prebuilt SDK libraries. The user's sketch and the Arduino core keep full debug info.
- No link-time optimisation (`-flto`), no gdb or JTAG debugging, no network (OTA) upload helper, no eFuse or signing tools.

## Checks

Every sketch in `sketches/` is compiled with the trimmed tree, a cleared PATH and environment, and a dead network proxy. The script fails if arduino-cli downloads anything.

| Sketch | What it exercises |
| --- | --- |
| `blink` | Serial, GPIO, prototype generation |
| `usb_keyboard` | USB HID keyboard, Serial, Wire, SPI |
| `network` | Wi-Fi, web server, HTTPS, mDNS, OTA, BLE, Preferences, LittleFS, SD |
| `camera` | `esp32-camera` with octal PSRAM |
| `libraries` | Every bundled library that applies to the S3 |
| `excluded` | A removed library fails and names the header |
| `blink` on `heltec_capsule_sensor_V3`, `sensebox_eye`, `um_feathers3` (TinyUF2) | Boards whose partition table is not in `tools/partitions` |
| `custom_partitions` | A sketch's own table: builds on Windows, stops with a message elsewhere |

Each image is checked for magic byte `0xE9`, chip ID 9 and a clean `esptool image-info`.

Comparison with the untrimmed set: both builds run at the same paths with a fixed `SOURCE_DATE_EPOCH`. On Linux all five bootloaders and partition tables are byte-identical. All five apps have the same size and differ only in the embedded ELF SHA-256 and the checksums that cover it, because the ELF file holds less debug info. `run.py` zeroes exactly those fields before comparing and reports any other differing byte (there are none).

## Using it in the app

- Set `ARDUINO_DIRECTORIES_DATA`, `_DOWNLOADS`, `_USER` and `ARDUINO_BUILD_CACHE_PATH` to openform's own folders (see `compile_env`).
- Keep the two empty index files. Without them arduino-cli downloads about 65 MB of indexes and helper tools.
- arduino-cli prints `discovery builtin:serial-discovery not found` and the same for mdns. Builds are unaffected; openform should hide these lines.
- Flash by running `esptool` directly. On Linux and macOS the core's upload wrapper needs Python.
- Build folders are large (tens of MB per sketch, about 90 MB with every library), so they count against the temporary files limit.
- Longest path inside the engine is 163 characters. On Windows the engine folder's path must stay under about 95 characters unless long paths are enabled. The trial works in `C:\ofw` for this reason.

## Linux and macOS differences

The core's build steps there call `bash`, `cp`, `cmp` and `python3`. The first three are part of the system and are linked into a private PATH folder. Python is not guaranteed, so `run.py` turns every bundled partition table (in `tools/partitions` and in board variant folders) into its binary in advance and replaces that one step (`platform.local.txt`). The replacement picks the binary whose table matches the build's. A sketch's own `partitions.csv` therefore stops the build with a message on these systems. Windows uses the core's own `gen_esp32part.exe`.

## Licences and source

The engine's `licenses/` folder holds the licence texts that ship in the downloads and `SOURCES.txt` with these links. The programs run as separate processes.

| Part | Licence | Source |
| --- | --- | --- |
| GCC, binutils | GPL-3.0; runtime exception for libgcc and libstdc++ | https://github.com/espressif/crosstool-NG (tag `esp-14.4.0_20261030`) |
| newlib | BSD-style, mixed | https://github.com/espressif/newlib-esp32 |
| arduino-esp32 core | LGPL-2.1, some parts Apache-2.0 | https://github.com/espressif/arduino-esp32/tree/3.3.13 |
| ESP-IDF libraries | Apache-2.0 and others, some closed Wi-Fi and Bluetooth binaries | https://github.com/espressif/esp-idf |
| esptool | GPL-2.0-or-later | https://github.com/espressif/esptool/tree/v5.3.1 |
| arduino-cli | GPL-3.0 | https://github.com/arduino/arduino-cli/tree/v1.6.1 |
| ctags | GPL-2.0 | https://github.com/arduino/ctags |

The LGPL core is linked statically into the user's firmware. Someone who sells a product built with it has LGPL duties (letting recipients relink), which openform should say plainly. This is not legal advice and needs a proper review, as does the full list of third-party notices: the core archive ships without a licence file, and the ctags archive has none either.

## Not tested

- Windows and macOS pass on GitHub runners, but not on a clean computer.
- No firmware was flashed to a board or run in a simulator.
- Board options other than the defaults, `USBMode=default`, `PSRAM=opi` and `PartitionScheme=huge_app`.
- Third-party libraries from the Arduino library manager.
- Sketches with `build_opt.h` or a custom `partitions.csv`.
- Moving the finished engine to another folder or computer.
