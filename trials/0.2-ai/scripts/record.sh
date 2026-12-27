#!/usr/bin/env bash
# Records every step again, several at a time. Read the result before committing it.
# OpenCode's live runs send the harmless prompts in src/scenario.rs to its free models.
set -uo pipefail
cd "$(dirname "$0")/.."
cargo build -q || exit 1
run() { target/debug/openform-ai-trial run "$@" --record recordings; }
run codex reply approve refuse stop stop_waiting resume usage_limit --scripted &
run codex stop_command kill_command --scripted &
run codex close_command safe_command --scripted &
run codex no_account &
run opencode default_permissions silent_limit --scripted &
run opencode reply approve refuse &
run opencode stop stop_waiting resume &
run opencode stop_command kill_command &
run opencode close_command &
failed=0
for job in $(jobs -p); do wait "$job" || failed=1; done
exit $failed
