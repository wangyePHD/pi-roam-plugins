#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PI_ROAM_BIN="${PI_ROAM_BIN:-pi-roam}"
WITH_EXTERNAL=0
[ "${1:-}" = "--with-external" ] && WITH_EXTERNAL=1

if ! command -v "$PI_ROAM_BIN" >/dev/null 2>&1; then
  echo "pi-roam CLI not found. Set PI_ROAM_BIN to its full path." >&2
  exit 1
fi

for dir in "$ROOT"/plugins/*; do
  [ -f "$dir/plugin.json" ] || continue
  echo "== $(basename "$dir")"
  if [ -f "$dir/package.json" ]; then
    if [ -f "$dir/package-lock.json" ]; then
      (cd "$dir" && npm ci --ignore-scripts)
    else
      (cd "$dir" && npm install --ignore-scripts)
    fi
  fi
  "$PI_ROAM_BIN" plugin install --yes "$dir"
done

if [ "$WITH_EXTERNAL" = 1 ] && [ -f "$ROOT/external-sources.txt" ]; then
  while IFS= read -r source; do
    case "$source" in ''|\#*) continue ;; esac
    echo "== $source"
    "$PI_ROAM_BIN" plugin install --yes "$source" || true
  done < "$ROOT/external-sources.txt"
fi

"$PI_ROAM_BIN" apply || true
echo "Done. Refresh Pi Roam."
