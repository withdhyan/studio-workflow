#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DEST="${GEMINI_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"

for plugin in founder-kit compound-design compound-engineering; do
  dst="$PLUGIN_DEST/$plugin"
  if [ -L "$dst" ]; then
    target="$(readlink "$dst")"
    if [ "$target" = "$REPO_DIR/plugins/$plugin" ]; then
      rm "$dst"
      echo "Removed symlink: $dst"
    else
      echo "Skipped $dst (points to $target, not this repo)"
    fi
  else
    echo "Not a symlink, skipped: $dst"
  fi
done

echo "Studio Workflow symlinks removed. Your projects, ~/.cd/taste-canon.json, and ~/ai/claude-rechecks were left untouched."
