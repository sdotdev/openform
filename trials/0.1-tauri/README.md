# Trial 0.1: Tauri as the desktop shell

Throwaway code. What it found is in [docs/findings/0.1.md](../../docs/findings/0.1.md).

## Benchmark on your own computer

Needs Node 22.23.4 or newer, Rust, and [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
cd trials/0.1-tauri && npm install && npm run bench
```

It builds the app, then opens and closes its window by itself for about ten minutes. Leave the computer alone
while it runs, plugged in, with other heavy apps closed. On a Mac, close Safari too. Results print as a table and
are saved in `results/`. They hold the system version, processor, memory size and measurements, and no names,
paths or account details.

With the app already installed from a build, no tools are needed. In PowerShell:

```powershell
& "$env:LOCALAPPDATA\openform trial\openform-trial.exe" --bench --out "$HOME\openform-bench.json" | Out-Host
```

On a Mac:

```sh
"/Applications/openform trial.app/Contents/MacOS/openform-trial" --bench --out ~/openform-bench.json
```

## Layout

| Folder | What it is |
| --- | --- |
| `core/` | Paced event source. Has no dependency on Tauri, and CI checks that. |
| `src-tauri/` | The Tauri shell around the core |
| `meter/` | Launches the app, times it, and measures its whole process tree |
| `ui/` | The 3D desk arm and the in-page measurements |
| `e2e/` | WebdriverIO test that starts the real app and clicks it |
| `electron/` | The same page in Electron, for comparison only |

## Other commands

```sh
npm test                                  # page logic
cargo test -p openform-trial-core -p openform-trial-meter
npm run build                             # installers for this system
npm run build:e2e && npm run e2e          # click test
npm run bench -- --quick                  # shorter and less reliable
node scripts/show-events.mjs results/<file>.json   # every event run
```

## macOS frame rate test

Runs the arm for five minutes with the fix, then an idle test. Drop `OPENFORM_BENCH_KEEP` to see the rate fall to
30 after about a minute. `layer:20000` tries the native fix instead of the page one.

```sh
npx tauri build --no-bundle
OPENFORM_BENCH_KEEP="page dot:20000" target/release/openform-trial --bench --only hold,idle --out results/hold.json
node scripts/show-mac.mjs results/hold.json
```

To look for the cause again after a macOS update, build with `--features probe` and run `--only probe`. That build
uses undocumented macOS calls, so never ship it.
