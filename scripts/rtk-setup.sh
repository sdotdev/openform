#!/usr/bin/env bash
# Installs rtk (https://github.com/rtk-ai/rtk, Apache-2.0 edition) for Claude Code cloud sessions.
# Run it from the cloud environment's setup script. It never fails: a session must start without rtk.
setup() {
  set -e
  [ "$(uname -sm)" = "Linux x86_64" ] || return 0
  local bin="${RTK_INSTALL_DIR:-/usr/local/bin}" tmp
  tmp=$(mktemp -d)
  curl -fsSL --max-time 60 -o "$tmp/rtk.tar.gz" \
    https://github.com/rtk-ai/rtk/releases/download/v1.4.0/rtk-oss-x86_64-unknown-linux-musl.tar.gz
  echo "73a40ba6c7a1c4d2dc92f59976dfb043203e52d714d20efc906297a254a7a838  $tmp/rtk.tar.gz" | sha256sum -c --quiet
  tar -xzf "$tmp/rtk.tar.gz" -C "$tmp" rtk
  install -m 755 "$tmp/rtk" "$bin/rtk"
  rm -rf "$tmp"

  # Left unfiltered, so checks, reviews and permission rules see the real thing.
  mkdir -p "$HOME/.config/rtk"
  [ -e "$HOME/.config/rtk/config.toml" ] || cat >"$HOME/.config/rtk/config.toml" <<'EOF'
[telemetry]
enabled = false

[hooks]
exclude_commands = ["git diff", "git show", "git push", "cargo", "pnpm", "npm", "npx", "vitest", "tsc", "playwright", "biome", "cat", "head", "tail", "grep", "rg", "gh", "curl"]
EOF

  # User settings, because a project session starts above the repo and never reads its .claude/settings.json.
  python3 -I - "$HOME/.claude/settings.json" <<'EOF'
import json, os, sys
path = sys.argv[1]
os.makedirs(os.path.dirname(path), exist_ok=True)
s = json.load(open(path)) if os.path.exists(path) else {}
s.setdefault("env", {})["RTK_TELEMETRY_DISABLED"] = "1"
hooks = s.setdefault("hooks", {}).setdefault("PreToolUse", [])
cmd = "command -v rtk >/dev/null 2>&1 && RTK_TELEMETRY_DISABLED=1 rtk hook claude; exit 0"
if not any(h.get("command") == cmd for m in hooks for h in m.get("hooks", [])):
    hooks.append({"matcher": "Bash", "hooks": [{"type": "command", "command": cmd, "timeout": 10}]})
json.dump(s, open(path, "w"), indent=2)
EOF
}
# Not `(setup) || ...`: bash ignores set -e there.
(setup)
[ $? -eq 0 ] || echo "rtk was not installed; carrying on without it"
exit 0
