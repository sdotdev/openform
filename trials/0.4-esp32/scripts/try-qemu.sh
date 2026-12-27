#!/usr/bin/env bash
# Compares Espressif's QEMU: which ESP32-S3 hardware it models, and what it boots.
# Needs the system packages libslirp0 and libsdl2-2.0-0.
set -euo pipefail
cd "$(dirname "$0")/.."
QEMU=.cache/qemu/bin/qemu-system-xtensa
FW=.cache/esp32sim/web/wasm/fw/public
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
$QEMU --version | head -1

image() { # output bootloader partitions app
  head -c 4194304 /dev/zero | tr '\0' '\377' > "$1"
  dd if="$2" of="$1" conv=notrunc status=none
  dd if="$3" of="$1" bs=4096 seek=8 conv=notrunc status=none
  dd if="$4" of="$1" bs=4096 seek=16 conv=notrunc status=none
}
run() { # image seconds
  timeout "$2" $QEMU -nographic -machine esp32s3 -drive "file=$1,if=mtd,format=raw" < /dev/null > "$work/out" 2>&1 || true
  tr -d '\r' < "$work/out"
}

image "$work/hello" $FW/hello-bootloader.bin $FW/hello-ptable.bin $FW/hello_world.bin
image "$work/serial" build/serial/serial.ino.{bootloader,partitions}.bin build/serial/serial.ino.bin

{ echo "info mtree"; sleep 1; echo quit; } |
  timeout 20 $QEMU -display none -serial null -monitor stdio -machine esp32s3 -drive "file=$work/hello,if=mtd,format=raw" > "$work/map" 2>&1 || true
grep -q '0000000060000000-.*uart' "$work/map" || { echo "could not read QEMU's memory map"; exit 1; }
for block in "60004000 GPIO" "60038000 USB serial" "60013000 I2C (screens)" "60024000 SPI2 (screens)" "60080000 USB-OTG (keyboard)"; do
  if grep -q "00000000${block%% *}-" "$work/map"; then state=modelled; else state="not modelled"; fi
  printf '%-28s %s\n' "${block#* }" "$state"
done

run "$work/hello" 6 | grep -m1 'Hello world!' | sed 's/^/ESP-IDF 5.5 hello_world prints: /' || echo "ESP-IDF 5.5 hello_world: no output"
run "$work/serial" 12 > "$work/serial.txt"
if grep -q 'uart count' "$work/serial.txt"; then echo "our Arduino serial sketch: runs"
else echo "our Arduino serial sketch: does not run. First error:"; grep -m1 -E 'assert|panic' "$work/serial.txt" || echo "(none printed)"; fi
