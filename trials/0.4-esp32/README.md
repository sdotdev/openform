# ESP32-S3 trial

Throwaway trial code. Results are in [docs/findings/0.4.md](../../docs/findings/0.4.md).

On Linux, with Rust, Python 3 and unzip installed:

```sh
scripts/setup.sh            # about 570 MB of downloads, 1.7 GB unpacked, in .cache
scripts/build-firmware.sh
cd runner && cargo test     # the support table, as tests
cargo run --release         # speed, output and screenshots
cd .. && scripts/try-wasm.sh   # WebAssembly speed, needs Node and rustup
```

- `firmware/`: five Arduino sketches
- `runner/`: our board with a button, an LED and two screens
- `usb-otg/`: our USB model, which `setup.sh` adds to a local copy of esp32sim
