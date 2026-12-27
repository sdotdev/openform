#!/usr/bin/env bash
# Fetches everything the trial needs into .cache. Needs no root.
#   scripts/setup.sh          everything (Linux, x64 or arm64)
#   scripts/setup.sh source   only the emulator's source, with our USB model added (any system)
# Each download here is pinned and checked. arduino-cli adds more on its first run, checked against
# Arduino's index instead of by us: that index and five helper tools. docs/findings/0.4.md lists them.
# Nothing is committed or redistributed.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache/downloads
cd .cache

# Espressif's own mirror of its GitHub releases.
ESP=https://dl.espressif.com/github_assets/espressif
ARDUINO_ESP32=4.0.0
ESP32SIM_COMMIT=142805d5399e0c3cf25995fe21ba524e75a2b3cb

fetch() { # url sha256
  local file="downloads/${1##*/}"
  if [ ! -f "$file" ]; then
    echo "downloading ${1##*/}" >&2
    # Called as $(fetch ...), where bash ignores "set -e", so failures must exit by hand.
    curl -fsSL --retry 3 -o "$file.partial" "$1" || exit 1
    echo "$2  $file.partial" | sha256sum --check --quiet >&2 || { rm -f "$file.partial"; exit 1; }
    mv "$file.partial" "$file"
  fi
  echo "$file"
}

unpack() { # url sha256 folder: contents land in $folder, without a lone top folder
  [ -e "$3" ] && return
  local file staging
  file=$(fetch "$1" "$2")
  staging=$(mktemp -d unpack.XXXXXX)
  case "$file" in
    *.zip) unzip -q "$file" -d "$staging" ;;
    *) tar -xf "$file" -C "$staging" ;;
  esac
  mkdir -p "$(dirname "$3")"
  if [ "$(ls "$staging" | wc -l)" = 1 ]; then
    mv "$staging"/* "$3"
    rmdir "$staging"
  else
    mv "$staging" "$3"
  fi
  rm "$file"
}

if [ ! -e esp32sim ]; then
  git init -q esp32sim
  git -C esp32sim config core.autocrlf false
  git -C esp32sim fetch -q --depth 1 https://github.com/Xorlev/esp32sim $ESP32SIM_COMMIT
  git -C esp32sim checkout -q FETCH_HEAD
fi
# Our USB model, added to the emulator. Safe to run again after editing the model.
git -C esp32sim checkout -q .
git -C esp32sim apply ../../usb-otg/wiring.patch
cp ../usb-otg/usb_otg.rs esp32sim/esp32s3/src/usb_otg.rs

[ "${1:-}" = source ] && exit

case "$(uname -m)" in
  x86_64)
    CLI=64bit CLI_SHA=dfc19ec8da960ac5ab8b527a8964ce1ba9252b29bf025971c496efc3294f24c4
    GCC=x86_64-linux-gnu GCC_SHA=25c88f84ec4a6538e370dfb9af11d2d67cb4cc698e1062272412dcab3be19b38
    ESPTOOL=amd64 ESPTOOL_SHA=e9cc641f8e4a0b644b52836d7a6b59f3c6d3261213c5ccc41f8f3c3035d06aa4 ;;
  aarch64)
    CLI=ARM64 CLI_SHA=99d1399218d0ff6979356c922a90758829537ca69835dc0cd85244cf6bb985c6
    GCC=aarch64-linux-gnu GCC_SHA=ed724a17824eea095055a43f9be6d802cdbc93b3f439352c2f8fd7b331f7ba7e
    ESPTOOL=aarch64 ESPTOOL_SHA=dd2613cdc8e73d1200a3daff2025ff51daa5bbdb3a352fe35d6b7377891aecc8 ;;
esac

unpack https://downloads.arduino.cc/arduino-cli/arduino-cli_1.6.1_Linux_$CLI.tar.gz $CLI_SHA \
  arduino-cli

HARDWARE=sketchbook/hardware/espressif/esp32
unpack $ESP/arduino-esp32/releases/download/$ARDUINO_ESP32/esp32-core-$ARDUINO_ESP32.zip \
  94529fbcec06457dc84f04ce7e5b374e8a82b51b2bdb23ca9a2a719874350d25 $HARDWARE
unpack $ESP/arduino-esp32/releases/download/$ARDUINO_ESP32/esp32s3-libs-$ARDUINO_ESP32.zip \
  a7b8bc581b75af1f671d9327f682357da9d8c728374fd296c41fd2e55236d0be $HARDWARE/tools/esp32s3-libs
unpack $ESP/crosstool-NG/releases/download/esp-15.2.0_20251204/xtensa-esp-elf-15.2.0_20251204-$GCC.tar.gz \
  $GCC_SHA $HARDWARE/tools/xtensa-esp-elf
unpack $ESP/esptool/releases/download/v5.3.1/esptool-v5.3.1-linux-$ESPTOOL.tar.gz \
  $ESPTOOL_SHA $HARDWARE/tools/esptool
unpack $ESP/esp-rom-elfs/releases/download/20260528/esp-rom-elfs-20260528.tar.gz \
  caa463d3cbef2430a5a35847c1d9f2f152403b17a802050927ff60c8da54fe46 roms

library() { unpack "https://downloads.arduino.cc/libraries/github.com/adafruit/$1.zip" "$2" "sketchbook/libraries/$1"; }
library Adafruit_BusIO-1.17.4 c7bab1b6c6eee64b50964c8e149b795719a01f1d9dfcdcef170b35daa696349b
library Adafruit_GFX_Library-2.0.1 335081ecf86f2c47b7f931c06480ebb0ef20e72e22722c8f255613eefa1f1ad2
library Adafruit_SSD1306-2.5.18 a10def273f62ebb915a4803c0280d64323f325b2d805efcba890983c1e0d4a9c
library Adafruit_ST7735_and_ST7789_Library-1.12.0 60a88b11a026559712154df97488cc7512b72d5ac1b8ec91c8cace9c2ef853a8

# Only for the comparison in scripts/try-qemu.sh.
if [ "$(uname -m)" = x86_64 ]; then
  unpack $ESP/qemu/releases/download/esp-develop-9.2.2-20260417/qemu-xtensa-softmmu-esp_develop_9.2.2_20260417-x86_64-linux-gnu.tar.xz \
    0eecb2a34a5586c0e59110f77b9343b7b336e82fdb0e1a30e1dc1bab8a547e35 qemu
fi
