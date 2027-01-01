# Test firmware

Each `.hex` file is the `.ino` beside it, built for an Arduino Uno. Those builds hold code from:

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| Arduino AVR core, with Wire and SPI | 1.8.6 | LGPL-2.1 or later | https://github.com/arduino/ArduinoCore-avr/tree/1.8.6 |
| avr-libc | with avr-gcc 7.3.0-atmel3.6.1-arduino7 | Modified BSD | https://github.com/avrdudes/avr-libc |
| Adafruit GFX, BusIO, ST7735 and ST7789 (colour) | 2.0.1, 1.17.4, 1.12.0 | BSD, MIT, MIT | https://github.com/adafruit |

`kit.hex` is `kit.c`, `display.hex` is `display.c`, `chips.hex` is `chips.c` and `handheld.hex` is `handheld.c`, each built with `avr-gcc -Os -mmcu=atmega328p` against avr-libc alone, without the Arduino core.

`colour-by-hand.hex` is `colour.ino` with `-DBY_HAND`.

`controls.bin.gz`, `macropad.bin.gz`, `colour.bin.gz` and `phone.bin.gz` are the sketches of those names, built for an ESP32-S3: the merged file of the
whole flash, without the empty end, compressed. The builds hold code from:

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| Arduino core for the ESP32 | 4.0.0 | LGPL-2.1 or later | https://github.com/espressif/arduino-esp32/tree/4.0.0 |
| ESP-IDF, with FreeRTOS (MIT), in `esp32s3-libs` | of that core | Apache-2.0 | https://github.com/espressif/esp-idf |
| newlib, libgcc and libstdc++ | with xtensa-esp-elf 15.2.0_20251204 | BSD and others; GPL-3.0 with the runtime exception | https://github.com/espressif/crosstool-NG |
| TinyUSB (macropad) | in `esp32s3-libs` | MIT | https://github.com/hathach/tinyusb |
| Adafruit GFX, SSD1306 and BusIO (macropad) | 2.0.1, 2.5.18, 1.17.4 | BSD, BSD, MIT | https://github.com/adafruit |
| Adafruit GFX, BusIO, ST7735 and ST7789 (colour) | 2.0.1, 1.17.4, 1.12.0 | BSD, MIT, MIT | https://github.com/adafruit |

`trials/0.4-esp32/scripts` fetches those versions and builds a sketch that is copied into the `firmware` folder there. The
macropad needs "USB Mode: USB-OTG (TinyUSB)" and CDC on boot off, as that script sets for `usb-keyboard`.

To build an Uno one again, also with a changed library, compile it for `arduino:avr:uno` with those versions.

`c3.bin.gz` is `c3.ino` and `phone-c3.bin.gz` is `phone.ino`, built the same way for an ESP32-C3 by openform's own build: the Arduino core 3.3.13 (LGPL-2.1 or later), ESP-IDF in `esp32c3-libs` (Apache-2.0), and newlib, libgcc and libstdc++ with riscv32-esp-elf 14.4.0_20261030.

`pico.bin.gz` is `pico.ino`, built for a Raspberry Pi Pico by openform's own build: arduino-pico 6.5.0 with Servo, SPI and
Wire (LGPL-2.1 or later), the Pico SDK (BSD-3-Clause), TinyUSB (MIT), and newlib, libgcc and libstdc++ with
arm-none-eabi-gcc 16.1.0.
