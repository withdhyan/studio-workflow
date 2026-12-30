#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DEST="${GEMINI_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"
RECHECKS_DIR="${FK_RECHECK_DIR:-$HOME/ai/claude-rechecks}"
CD_DIR="${CD_DIR:-$HOME/.cd}"
DRY_RUN=0

if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

check_node22() {
  local node_bin=""
  for cand in "$(command -v node 2>/dev/null || true)" /opt/homebrew/opt/node@22/bin/node /usr/local/opt/node@22/bin/node "$HOME"/.nvm/versions/node/v2[2-9]*/bin/node; do
    [ -n "$cand" ] && [ -x "$cand" ] || continue
    local maj
    maj="$("$cand" -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
    if [ "$maj" -ge 22 ] 2>/dev/null; then
      node_bin="$cand"
      break
    fi
  done
  if [ -z "$node_bin" ]; then
    echo "ERROR: Node.js 22+ is required (for built-in node:sqlite and node --test)." >&2
    echo "Install with: brew install node@22  (or nvm install 22)" >&2
    exit 1
  fi
  echo "OK: Node 22+ found at $node_bin ($("$node_bin" -v))"
}

run_or_echo() {
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] $*"
  else
    "$@"
  fi
}

check_node22

run_or_echo mkdir -p "$PLUGIN_DEST" "$CD_DIR"
run_or_echo mkdir -p "$RECHECKS_DIR/queue" "$RECHECKS_DIR/pass" "$RECHECKS_DIR/verdicts" "$RECHECKS_DIR/redchecks" "$RECHECKS_DIR/evidence"

for plugin in founder-kit compound-design compound-engineering; do
  src="$REPO_DIR/plugins/$plugin"
  dst="$PLUGIN_DEST/$plugin"
  if [ ! -d "$src" ]; then
    echo "ERROR: missing plugin source $src" >&2
    exit 1
  fi
  if [ -L "$dst" ]; then
    run_or_echo ln -sfn "$src" "$dst"
  elif [ -e "$dst" ]; then
    echo "WARN: $dst already exists and is not a symlink — skipping (back it up and re-run to link)"
  else
    run_or_echo ln -s "$src" "$dst"
  fi
  echo "OK: linked $plugin -> $dst"
done

if [ ! -f "$CD_DIR/taste-canon.json" ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] create starter $CD_DIR/taste-canon.json"
  else
    cat > "$CD_DIR/taste-canon.json" <<'JSON'
{
  "version": 1,
  "principles": [
    "Quiet, high-signal UI: prefer structure and state over explanatory paragraphs.",
    "Every interactive screen must pass both Day (light) and Night (dark) visual checks."
  ],
  "instant_repels": [
    "Truncated or overlapping text on target viewport",
    "Unstyled placeholder copy or raw debug IDs in user-facing UI",
    "Missing empty, loading, or error states"
  ]
}
JSON
    echo "OK: seeded starter $CD_DIR/taste-canon.json"
  fi
fi

echo ""
echo "Studio Workflow installed."
echo "NOTE: Installed plugin rules and hooks apply globally across all Antigravity workspaces."
echo "To uninstall symlinks later without deleting your data, run: $REPO_DIR/uninstall.sh"
