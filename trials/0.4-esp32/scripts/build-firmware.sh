#!/usr/bin/env bash
# Compiles every sketch with Arduino's own command line tool. Results land in build/<sketch>/.
set -euo pipefail
cd "$(dirname "$0")/.."
export ARDUINO_DIRECTORIES_USER="$PWD/.cache/sketchbook" ARDUINO_DIRECTORIES_DATA="$PWD/.cache/arduino-data"
export ARDUINO_UPDATER_ENABLE_NOTIFICATION=false ARDUINO_BUILD_CACHE_PATH="$PWD/.cache/build-cache"

# The package manager normally sets these paths. We unpacked the tools by hand.
tools="$PWD/.cache/sketchbook/hardware/espressif/esp32/tools"

for sketch in ${*:-serial button oled-i2c tft-spi usb-keyboard}; do
  mode=hwcdc cdc=cdc
  if [ "$sketch" = usb-keyboard ]; then mode=default cdc=default; fi
  echo "== $sketch"
  .cache/arduino-cli/arduino-cli compile --output-dir "${OUT:-build}/$sketch" \
    --build-property "runtime.tools.esp32s3-libs.path=$tools/esp32s3-libs" \
    --build-property "runtime.tools.esp-x32.path=$tools/xtensa-esp-elf" \
    --build-property "runtime.tools.esptool_py.path=$tools/esptool" \
    --fqbn "espressif:esp32:esp32s3:USBMode=$mode,CDCOnBoot=$cdc,FlashSize=4M,FlashMode=${FLASH_MODE:-qio},PSRAM=${PSRAM:-disabled}" "firmware/$sketch"
done
