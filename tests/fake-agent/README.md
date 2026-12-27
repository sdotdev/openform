# The fake agent

A scripted stand-in for an AI agent, run as a real separate program. It is **not an AI**.
Whatever openform records from it must be marked `test` (`openform_fake_agent::SOURCE`).

```sh
openform-fake-agent app-server   # speaks as Codex's app-server
openform-fake-agent acp          # speaks as an ACP agent
```

A prompt chooses the script by holding `fake:name`, so it also works when typed into
the app. Without one it plays `reply`. Nothing is ever run through a shell: an
allowed tool only writes the file its script names, inside the session's folder,
and may start this program again to stand for a command that is still running.

| Option | What it does |
| --- | --- |
| `--script NAME`, `--script-file PATH` | What to play when the prompt names nothing |
| `--account signed-in \| signed-out \| not-needed` | What it says about the account |
| `--state DIR` | Where sessions are kept, so that a new process can resume one |
| `--log FILE` | Keeps every line openform sent |
| `--start hang \| exit \| garbage` | A program that does not start properly |

## From another package's tests

Add `openform-fake-agent` as a dev-dependency, then:

```rust
let program = openform_fake_agent::build()?;            // builds it, returns its path
for script in openform_fake_agent::script::all()? { … } // every script
```

Each script's `expect` says what openform should report for each thing the person
can do (`wait`, `allow`, `refuse`, `stop`, `allow_then_stop`): how the turn ends (absent if it never
does), each tool's outcome, each approval's outcome and the kind of problem. It is
written in the contract's own words. Where `agent_lies` is true, the wire says
something openform must not believe, such as a stopped command that "completed".

Two things `expect` asks of an adapter go beyond trial 0.2's adapters:

- A tool stopped while its question is open is `withdrawn`, not `stopped`.
- A tool that runs without asking means stopping the agent. Its outcome, and the
  turn's, is `failed`, with a problem that tells the person it ran unasked
  (`stopped` is only for a person pressing Stop).

A line that is not JSON, or not UTF-8, is reported as unknown and the session
goes on.

`Script` also says what `expect` cannot hold: `reply(protocol, action)` is the
exact reply to show, `asked(action)` the tools to put to the person with their
target, reason and choices, `unknown(protocol)` the messages to report as not
understood, and `ignored(protocol)` the ones to report as understood and left
out. A script's `after_stop` still arrives after Stop: a question there is
cancelled without being shown.

A tool never replaces a file that is already in the session's folder.

## Scripts

`scripts/*.json`, one each, with a line in `about`. A new one also needs its name in
`built_in!` in `src/script.rs`; a test checks that.

`schema/` holds the part of Codex 0.180.0's schema that the tests check against
(Apache-2.0, OpenAI).
