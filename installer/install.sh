#!/bin/sh
# One-click installer for dsh-purge-fusion (macOS / Linux, best effort).
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SCRIPT="$DIR/oneclick-install.cjs"

if [ ! -f "$SCRIPT" ]; then
  echo "[x] oneclick-install.cjs not found next to this script" >&2
  exit 2
fi

NODE=""
if command -v node >/dev/null 2>&1; then
  NODE=$(command -v node)
fi

if [ -z "$NODE" ]; then
  for CAND in \
    "/Applications/DeepSeek Harness.app/Contents/Resources/runtime" \
    "/opt/DeepSeek Harness/resources/runtime" \
    "$HOME/.local/share/DeepSeek Harness/resources/runtime"; do
    if [ -d "$CAND" ]; then
      NODE=$(find "$CAND" -type f -name node 2>/dev/null | head -n 1 || true)
      [ -n "$NODE" ] && break
    fi
  done
fi

if [ -z "$NODE" ]; then
  echo "[x] Node runtime not found. Install DSH Desktop first, or run:" >&2
  echo "    node \"$SCRIPT\" --tgz <path>" >&2
  exit 2
fi

echo "Using runtime: $NODE"
exec "$NODE" "$SCRIPT" "$@"
