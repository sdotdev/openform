#!/usr/bin/env bash
# Times esp32sim's WebAssembly build on the busy serial sketch, with esp32sim's own build and test tools.
# Needs Node, and Rust installed with rustup. Run setup.sh and build-firmware.sh first.
set -euo pipefail
cd "$(dirname "$0")/.."
sim=.cache/esp32sim
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
$sim/tools/wasm-build.sh
module=$sim/web/wasm/esp32sim.wasm
echo "module: $(wc -c < $module) bytes, $(gzip -c $module | wc -c) gzipped. Node $(node --version)"

cp build/serial/serial.ino{,.bootloader,.partitions}.bin "$work"
cat > "$work/serial.json" <<'JSON'
{"board": "none", "flash_mb": 4, "psram_mb": 0, "seconds": 5, "expect": "uart count 3",
 "files": {"rom": "esp32s3_rev0_rom.elf", "bootloader": "serial.ino.bootloader.bin",
           "ptable": "serial.ino.partitions.bin", "app": "serial.ino.bin"}}
JSON
export FW_DIR="$work" ESP32SIM_ROM_DIR="$PWD/.cache/roms"
for run in 1 2 3; do node $sim/tools/wasm-test.mjs serial; done
echo "== generated code off"
ESP32SIM_NO_WASM_JIT=1 node $sim/tools/wasm-test.mjs serial
