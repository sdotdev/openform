# Memory of the agent programs

**Date:** 27 December 2026. For 2.3 and 2.5. Codex 0.180.0 and OpenCode 1.19.6, unmodified, on Linux (4 cores, 16 GB, no swap). The model was a script on the same computer, so no account and no AI took part.

Each agent had a folder and a user account folder of its own. It did 12 turns: read a file of 100 kB, write one of 10 kB, and answer in 2,400 letters. All agents worked at the same time.

| Program | Agents | Open and idle | At work, the most | After the work | For each agent at work |
| --- | --- | --- | --- | --- | --- |
| Codex | 1 | 73 to 124 MB | 188 to 193 MB | 174 to 179 MB | 188 to 193 MB |
| Codex | 3 | 159 to 161 MB | 269 to 284 MB | 256 to 263 MB | 89 to 94 MB |
| Codex | 5 | 195 to 197 MB | 345 to 374 MB | 333 to 345 MB | 69 to 74 MB |
| OpenCode | 1 | 321 to 363 MB | 558 to 608 MB | 499 to 546 MB | 558 to 608 MB |
| OpenCode | 3 | 842 to 916 MB | 1,536 to 1,639 MB | 1,362 to 1,473 MB | 512 to 546 MB |
| OpenCode | 5 | 1,343 to 1,430 MB | 2,422 to 2,689 MB | 2,224 to 2,410 MB | 484 to 537 MB |

The lowest and the highest of eight runs. What several programs share is split between them, so the sums are what the computer gives. The programs that openform puts between itself and each agent take about half a megabyte each and are counted. openform itself is not.

## What follows

- **Three at once, the default, fits a computer with 8 GB,** also with OpenCode at 1.6 GB. Five OpenCode agents take up to 2.7 GB, which does not leave enough on 8 GB beside a CAD engine and a browser.
- **Codex shares most of its memory between agents, OpenCode almost nothing.** One more Codex costs about 45 MB, one more OpenCode about 500 MB.
- **A new agent waits when the computer is short of memory.** openform asks for 200 MB free for a Codex and 600 MB for any other, besides 1 GB that it keeps for its engines, and says which task waits and why (0023).
- **Neither gives memory back after its work.** An agent that waits for long is cheaper ended, and its session opened again.

## Codex downloads 122 MB of plugins

At its first start in a user account, Codex 0.180.0 fetches `github.com/openai/plugins` into `~/.codex/.tmp`, also without an account and before any prompt. It took 122 MB on disk here. With `--config features.plugins=false` it did not, and the folder stayed at 1.5 MB. That also switches off the plugins that a user has put into Codex, so it is a choice to make and nothing is changed here.

## One fault without an explanation

A ninth run, the first, stopped because one turn did not end within 30 seconds after its question had got a yes. By the wording of that question it was OpenCode's. It did not happen again in the eight runs after it, and what led to it is not known, because that run kept no log. **Since then each run with the real programs keeps one** in `target/tmp/agent-logs`: every event with its time, what the model was asked, and the program's own log. A run that failed has `FAILED` in the name of its folder. In the app, a turn that is silent for long is shown as silent, and the user can stop it.

## Limits

- Linux only. macOS and Windows count memory in another way.
- A real model gives longer answers and a session can go on for hours, and then both take more. These are the least that openform has to expect.
- The commands that agents run, such as a compiler, come on top.

To measure again: `npm ci` in `crates/adapters/programs`, and `node unpack.mjs`, then `cargo test -p openform-adapters --test memory -- --ignored --nocapture`.
