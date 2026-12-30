#!/usr/bin/env bash
# setup.sh - one-time: install the pinned capture tools into ~/.cache/cd, never into a project.
#   playwright@1.55.0 + @axe-core/playwright, chromium in ~/.cache/cd/browsers.
# Never uses the npx cache, K's ~/.cache/k-parity, or an installed Brave/Chrome.
#   capture/setup.sh [--check]     --check only reports what is present (no download)
# CD_CACHE_DIR overrides ~/.cache/cd (tests use it). Egress: the npm registry and Playwright's download host, at install only.
set -euo pipefail

CHECK=0
case "${1:-}" in --check) CHECK=1;; "") ;; *) echo "setup: unknown argument $1" >&2; exit 2;; esac

PW_VERSION="1.55.0"
AXE_VERSION="4.10.2"
DIR="${CD_CACHE_DIR:-$HOME/.cache/cd}"

NODE_V="$(node -v 2>/dev/null || true)"
NODE_MAJOR="${NODE_V#v}"; NODE_MAJOR="${NODE_MAJOR%%.*}"
if ! [ "${NODE_MAJOR:-0}" -ge 18 ] 2>/dev/null; then
  echo "setup: Node 18 or newer is required (found '${NODE_V:-none}')" >&2
  exit 1
fi

warn=0
python3 -c "import PIL" 2>/dev/null || { echo "setup: WARNING Pillow missing (capture/sheet.py needs it): python3 -m pip install Pillow" >&2; warn=1; }
command -v ffmpeg >/dev/null || { echo "setup: WARNING ffmpeg missing (iOS video frames need it): brew install ffmpeg" >&2; warn=1; }

if [ "$CHECK" = 1 ]; then
  [ -d "$DIR/node_modules/playwright" ] && [ -d "$DIR/node_modules/@axe-core/playwright" ] || { echo "setup: playwright/axe not installed in $DIR" >&2; exit 1; }
  ls -d "$DIR"/browsers/chromium-* >/dev/null 2>&1 || { echo "setup: chromium not installed in $DIR/browsers" >&2; exit 1; }
  echo "setup: ok ($DIR, node $NODE_V)"
  exit 0
fi

mkdir -p "$DIR"
cd "$DIR"
[ -f package.json ] || npm init -y >/dev/null
npm i --no-audit --no-fund --save-exact "playwright@$PW_VERSION" "@axe-core/playwright@$AXE_VERSION" >/dev/null
# the local binary, with the browser path pinned: no npx cache, no inherited PLAYWRIGHT_BROWSERS_PATH
PLAYWRIGHT_BROWSERS_PATH="$DIR/browsers" "$DIR/node_modules/.bin/playwright" install chromium
echo "setup: capture tools ready in $DIR (playwright $PW_VERSION, axe $AXE_VERSION)"
