#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
repo=$PWD
if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--native" ]; }; then
  echo 'Usage: ./install.sh [--native]' >&2
  exit 1
fi
runtime=${ATLAS_NODE:-$(command -v node || true)}
if [ -z "$runtime" ] || ! "$runtime" -e 'process.exit(+process.versions.node.split(".")[0] < 26 ? 1 : 0)'; then
  for candidate in "$HOME"/.volta/tools/image/node/26.*/bin/node; do
    if [ -x "$candidate" ]; then runtime="$candidate"; fi
  done
fi
if [ -z "$runtime" ] || ! "$runtime" -e 'process.exit(+process.versions.node.split(".")[0] < 26 ? 1 : 0)'; then
  echo "Install Node 26 or set ATLAS_NODE to its executable." >&2
  exit 1
fi
runtime=$("$runtime" -p process.execPath)
export PATH="$(dirname "$runtime"):$PATH"
mkdir -p .tools
pnpm install --frozen-lockfile --ignore-scripts
node_modules/.bin/playwright install chromium
if [ "${1:-}" = "--native" ]; then bin/install-maestro; fi
printf '%s\n' "$runtime" > .tools/node-path
link_atlas_file() {
  local source=$1 path=$2
  mkdir -p "$(dirname "$path")"
  if [ -L "$path" ] && [ "$(readlink "$path")" = "$source" ]; then return; fi
  if [ -e "$path" ] || [ -L "$path" ]; then
    echo "Keeping existing $path" >&2
    return
  fi
  ln -s "$source" "$path"
  echo "Linked $path"
}
for tool in atlas agent-device openpencil; do
  link_atlas_file "$repo/bin/atlas" "$HOME/.local/bin/$tool"
done
for skill in "$repo"/skills/*; do
  [ -f "$skill/SKILL.md" ] || continue
  for dir in "$HOME/.agents/skills" "$HOME/.claude/skills"; do
    link_atlas_file "$skill" "$dir/$(basename "$skill")"
  done
done
echo 'Run atlas demo from a terminal with ~/.local/bin in PATH.'
