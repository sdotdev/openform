# Trial 0.2: one layer for Codex and ACP agents

Throwaway code. The answer is in [docs/findings/0.2.md](../../docs/findings/0.2.md).

Needs Rust 1.88 or later. Running the programs also needs Node 22.

```sh
cargo test                                     # replay the recordings; no network or account
npm ci                                         # download the pinned Codex and OpenCode
cargo run -- run codex --scripted              # the real Codex against a stand-in model
cargo run -- run opencode --scripted
cargo run -- run opencode                      # real replies from OpenCode's free models
python3 scripts/measure.py                     # start time and memory, on Linux
cargo run -- run codex --own --record recordings   # your own signed-in Codex
```

`--scripted` uses `src/scripted_model.rs`, a small local server that follows a fixed script. It is not an AI, and nothing it says counts as a real reply. Prompts sent to OpenCode's free models may be kept by their makers, so the trial only sends the harmless ones in `src/scenario.rs`.

| File | What it does |
| --- | --- |
| `src/event.rs` | The proposed shared shape |
| `src/codex.rs`, `src/acp.rs` | One adapter each. No processes, files or clocks |
| `src/session.rs` | Starts, reads, stops and ends a program |
| `src/recording.rs` | Removes private data, saves and replays |
| `src/codex_types.rs` | Generated from the official schema. Do not edit |
| `recordings/` | `live` means the provider's real service, `scripted` means our stand-in |

After changing the shared shape on purpose, `cargo run -- update-events recordings/*.jsonl` works out the events again and leaves the real messages alone.

To regenerate the Codex types after changing the pinned version (`cargo install cargo-typify@0.11.0 --locked`):

```sh
npx codex app-server generate-json-schema --out /tmp/codex-schema
python3 scripts/subset-codex-schema.py /tmp/codex-schema schema/codex-app-server-0.180.0.subset.json 0.180.0
cargo typify --no-builder --output src/codex_types.rs schema/codex-app-server-0.180.0.subset.json
```
