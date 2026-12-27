#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PI_ROAM_BIN="${PI_ROAM_BIN:-pi-roam}"
WITH_EXTERNAL=0
WITH_MEMORY=0
for arg in "$@"; do
  case "$arg" in
    --with-external) WITH_EXTERNAL=1 ;;
    --with-memory) WITH_MEMORY=1 ;;
    *) echo "Usage: ./install.sh [--with-memory] [--with-external]" >&2; exit 2 ;;
  esac
done

if [ "$PI_ROAM_BIN" = pi-roam ] && ! command -v pi-roam >/dev/null 2>&1; then
  (cd "$ROOT/plugins/agent-room" && npm ci --ignore-scripts)
  PI_ROAM_BIN="$ROOT/plugins/agent-room/node_modules/.bin/pi-roam"
  bootstrapped=1
fi
if ! command -v "$PI_ROAM_BIN" >/dev/null 2>&1; then
  echo "pi-roam CLI not found. Set PI_ROAM_BIN to its full path." >&2
  exit 1
fi

install_plugin() {
  local dir="$1"
  echo "== $(basename "$dir")"
  if [ -f "$dir/package.json" ] && ! { [ "${bootstrapped:-0}" = 1 ] && [ "$dir" = "$ROOT/plugins/agent-room" ]; }; then
    if [ -f "$dir/package-lock.json" ]; then
      (cd "$dir" && npm ci --ignore-scripts)
    else
      (cd "$dir" && npm install --ignore-scripts)
    fi
  fi
  "$PI_ROAM_BIN" plugin install --yes "$dir"
}

for dir in "$ROOT"/plugins/*; do
  [ -f "$dir/plugin.json" ] || continue
  case "$(basename "$dir")" in
    wangye-pi-bridge) continue ;; # requires wangye.research
    wangye-memory) [ "$WITH_MEMORY" = 1 ] || continue ;;
  esac
  install_plugin "$dir"
done
install_plugin "$ROOT/plugins/wangye-pi-bridge"

"$PI_ROAM_BIN" plugin off tswy.auto-title tswy.fast-sessions

if [ "$WITH_EXTERNAL" = 1 ] && [ -f "$ROOT/external-sources.txt" ]; then
  while IFS= read -r source; do
    case "$source" in ''|\#*) continue ;; esac
    echo "== $source"
    "$PI_ROAM_BIN" plugin install --yes "$source"
    # Switch only after the replacement was installed successfully.
    if [[ "$source" == git:github.com/wangyePHD/pi-roam-remote@* ]]; then
      "$PI_ROAM_BIN" plugin off wangye.roam-connect
    fi
  done < "$ROOT/external-sources.txt"
  "$PI_ROAM_BIN" plugin off dbachelder.threads xingkaixin.t3-thread
fi

"$PI_ROAM_BIN" apply
echo "Done. Refresh Pi Roam. Pi CLI and pi-autoresearch require separate setup: see plugins/wangye-pi-bridge/README.md."
