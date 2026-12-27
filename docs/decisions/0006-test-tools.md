# 0006 Test tools

27 December 2026.

## Decision

- **The fake agent is a Rust program** in `tests/fake-agent`. It needs no Node, so process and adapter tests can start it anywhere. Its scripts are JSON files that also say what openform should report, so every adapter is held to the same answers.
- **A fake tool never runs a shell.** It writes a named file in the session's folder, and may start the fake program again as a "command" that keeps running.
- **Damaged projects are made, not committed.**
- **Whole-app tests use WebdriverIO against a WebDriver server inside the app** (`tauri-plugin-wdio-webdriver`, behind the `e2e` feature), the same way on all three systems. The plan named WebdriverIO's Tauri service. We use its server but not the service: without a further plugin and a change to the app's page, it waits five seconds before every element it looks up.

## What follows

- Package 1.6 must build installers without the `e2e` and `smoke` features, and its check for a WebDriver server covers both the crate and the feature.
- The adapters (1.8) mark the fake agent's events `test`.
