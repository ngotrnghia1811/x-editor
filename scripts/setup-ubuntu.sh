#!/usr/bin/env bash
set -euo pipefail

# WHY this script exists: a Node.js upgrade on Ubuntu 24.04 can leave
# node_modules with no Linux native binding for the rolldown bundler. The
# stale node_modules tree was built under the old Node version, and a plain
# `pnpm install` afterward reports "Already up to date" and skips repair,
# because pnpm does not verify that every native binary exists on disk. See
# docs/development.md, "If `pnpm dev` still fails with a missing native binding," for
# the full story. This script clears node_modules, reinstalls, and checks
# that the exact missing file from that defect now exists.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
NODE_CHECK_SCRIPT="$SCRIPT_DIR/check-node-version.mjs"
HUB_PORT=17017
# The hub machine's current LAN address, measured on 2026-09-19 with
# `ipconfig getifaddr en0`. This line is informational text for the user,
# not a live lookup, because the Ubuntu machine has no way to ask the mac
# for its own address. The hub also prints its own live address at start.
HUB_ADDRESS="ws://192.0.2.14:${HUB_PORT}"

AUTO_YES=0

print_usage() {
  cat <<'EOF'
Usage: scripts/setup-ubuntu.sh [--yes] [--help]

Sets up x-editor on a Linux machine so that "pnpm dev" works. It removes
node_modules, reinstalls dependencies, and checks that the Linux native
binding for the rolldown bundler is present.

Options:
  --yes    Skip every confirmation prompt.
  --help   Print this usage text and exit.
EOF
}

for arg in "$@"; do
  case "$arg" in
    --yes)
      AUTO_YES=1
      ;;
    --help)
      print_usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      print_usage
      exit 1
      ;;
  esac
done

# Prompts for confirmation, unless --yes was passed. Returns success (0)
# only when the user types y or yes, so the caller can use this directly
# in an `if` condition.
confirm() {
  local prompt="$1"
  if [ "$AUTO_YES" -eq 1 ]; then
    return 0
  fi
  local reply=""
  read -r -p "$prompt [y/N] " reply || true
  case "$reply" in
    y | Y | yes | YES | Yes) return 0 ;;
    *) return 1 ;;
  esac
}

echo "=================================================================="
echo "scripts/setup-ubuntu.sh"
echo "This script installs x-editor dependencies on this machine and"
echo "repairs a missing rolldown native binding after a Node.js upgrade."
echo "=================================================================="
echo
echo "Repository root: $REPO_ROOT"
cd "$REPO_ROOT"

echo
echo "-- Check the operating system --"
OS_NAME="$(uname -s)"
if [ "$OS_NAME" != "Linux" ]; then
  echo "This script supports Linux only. Found: $OS_NAME." >&2
  echo "Run this script on the Ubuntu machine instead." >&2
  exit 1
fi
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  if [ "${ID:-}" = "ubuntu" ]; then
    echo "Found: ${PRETTY_NAME:-Ubuntu}."
  else
    echo "Warning: this script targets Ubuntu 24.04. Found: ${PRETTY_NAME:-$OS_NAME}." >&2
    echo "Continuing, because the Node.js fix below applies to any Linux distribution." >&2
  fi
else
  echo "Warning: /etc/os-release is missing, so the distribution name is unknown." >&2
  echo "Continuing, because this is Linux." >&2
fi

echo
echo "-- Check Node.js --"
if ! command -v node > /dev/null 2>&1; then
  cat >&2 <<'EOF'
Node.js is not installed on this machine. x-editor needs Node.js 20.19.0
or newer. Install it with one of these two methods, then run this script
again.

NodeSource, for one pinned system version:
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs

nvm, to switch Node versions per project:
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash
  nvm install 24 && nvm use 24
EOF
  exit 1
fi
echo "Found Node.js $(node --version)."
# Reuses scripts/check-node-version.mjs instead of comparing version
# numbers again here. The guard script prints its own upgrade message on
# stderr and sets a non-zero exit code when the version is too old.
if ! node "$NODE_CHECK_SCRIPT"; then
  exit 1
fi
echo "The Node.js version meets the minimum this project needs."

echo
echo "-- Check pnpm --"
if ! command -v pnpm > /dev/null 2>&1; then
  echo "pnpm is not installed on this machine. Install it, then run this script again." >&2
  echo "  npm install -g pnpm" >&2
  exit 1
fi
echo "Found pnpm $(pnpm --version)."

echo
echo "-- Remove the stale dependency trees --"
paths_to_remove=()
if [ -d "$REPO_ROOT/node_modules" ]; then
  paths_to_remove+=("$REPO_ROOT/node_modules")
fi
for pkg_node_modules in "$REPO_ROOT"/packages/*/node_modules; do
  if [ -d "$pkg_node_modules" ]; then
    paths_to_remove+=("$pkg_node_modules")
  fi
done

if [ "${#paths_to_remove[@]}" -eq 0 ]; then
  echo "No node_modules directories exist yet. Nothing to remove."
else
  echo "This will delete the following directories:"
  for path in "${paths_to_remove[@]}"; do
    echo "  $path"
  done
  if confirm "Delete these directories now?"; then
    for path in "${paths_to_remove[@]}"; do
      rm -rf "$path"
      echo "Deleted $path"
    done
  else
    echo "Deletion declined. The old node_modules trees stay in place." >&2
    echo "The Linux binding check below can still fail if a stale tree remains." >&2
  fi
fi

echo
echo "-- Reinstall dependencies --"
echo "Running: pnpm install"
# No --force here. That flag downloads every platform's optional binaries
# and wastes disk space and bandwidth, when only the current platform's
# binding is needed.
pnpm install

echo
echo "-- Verify the Linux rolldown binding arrived --"
# This is the single most important check in this script, because it is
# the exact file the original defect could not find. `-quit` stops at the
# first match and is a GNU findutils feature, present on Ubuntu's `find`.
BINDING_FILE="$(find "$REPO_ROOT/node_modules" -type f -name 'rolldown-binding.linux-x64-gnu.node' -print -quit 2> /dev/null || true)"
if [ -z "$BINDING_FILE" ]; then
  cat >&2 <<'EOF'
The Linux native binding for rolldown is still missing after
"pnpm install". Look for "@rolldown/binding-linux-x64-gnu" in
node_modules by hand, and check that pnpm can reach the npm registry.
EOF
  exit 1
fi
echo "Found the Linux rolldown binding at: $BINDING_FILE"

echo
echo "-- Run pnpm typecheck --"
if pnpm typecheck; then
  echo "pnpm typecheck: PASS"
else
  echo "pnpm typecheck: FAIL" >&2
fi

echo
echo "=================================================================="
echo "Setup finished. Next steps:"
echo "=================================================================="
echo "1. Start the editor."
echo "     pnpm dev"
echo "2. Open http://localhost:5173/?diagnostics=1 in Chrome."
echo "3. Open the same address in Epiphany."
if ! command -v epiphany-browser > /dev/null 2>&1; then
  echo "   Epiphany is not installed. The project needs a WebKitGTK"
  echo "   browser for the shell decision. Install it first."
  echo "     sudo apt install epiphany-browser"
fi
echo "4. Connect to the hub at this address."
echo "     $HUB_ADDRESS"
