#!/usr/bin/env bash
# Warms a Claude Code cloud environment, so a new session does not start from nothing.
# Run it from the environment's setup script. The disk it leaves behind is reused by
# later sessions while the environment's cache lasts. It never fails: a session must
# start without it. Anthropic caches a setup script only if it ends in about 5 minutes.
setup() {
  set -e
  [ "$(uname -sm)" = "Linux x86_64" ] || return 0
  cd "$(dirname "${BASH_SOURCE[0]}")/.."

  apt-get update -qq || true
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev xvfb >/dev/null

  # Cargo keeps compiled crates outside the checkout, which a session replaces.
  # Finished programs still land in `target`. The speech library's own download does
  # not trust the session's proxy, so curl fetches it here.
  local sherpa="$HOME/.cache/openform-sherpa" version file
  version=$(awk -F'"' '$0 == "name = \"sherpa-onnx-sys\"" { getline; print $2 }' Cargo.lock)
  file="sherpa-onnx-v$version-linux-x64-static-lib.tar.bz2"
  mkdir -p "$sherpa" "${CARGO_HOME:-$HOME/.cargo}"
  [ -f "$sherpa/$file" ] || curl -fsSL --max-time 120 -o "$sherpa/$file" \
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v$version/$file"
  local config="${CARGO_HOME:-$HOME/.cargo}/config.toml"
  [ -e "$config" ] || printf '[build]\nbuild-dir = "%s"\n\n[env]\nSHERPA_ONNX_ARCHIVE_DIR = "%s"\n' \
    "$HOME/.cache/openform-build" "$sherpa" >"$config"

  rustup toolchain install >/dev/null
  npm install -g "$(node -p 'require("./package.json").packageManager')" >/dev/null
  pnpm install --frozen-lockfile >/dev/null

  # The app takes the built page in. An empty one is enough to compile everything else.
  local stub=
  [ -e apps/desktop/dist ] || { stub=1; mkdir -p apps/desktop/dist; echo '<!doctype html>' >apps/desktop/dist/index.html; }
  # Stops before the setup script's limit; what it has compiled by then is kept.
  timeout 180 cargo build --locked -q -p openform-processes --bin openform-supervisor || true
  timeout 180 cargo build --locked -q -p openform-desktop --features e2e || true
  [ -z "$stub" ] || rm -r apps/desktop/dist
  git checkout -q -- apps/desktop/src-tauri/gen
}
# Not `(setup) || ...`: bash ignores set -e there.
(setup)
[ $? -eq 0 ] || echo "openform was not warmed up; carrying on without it"
exit 0
