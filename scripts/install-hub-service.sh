#!/usr/bin/env bash
set -euo pipefail

# WHY an agent, not a daemon: a launchd AGENT runs as the logged-in user
# from ~/Library/LaunchAgents, needs no sudo to install, and reads this
# repository under the user's own home directory with no permission
# mismatch. A launchd DAEMON runs as root from /Library/LaunchDaemons,
# starts before any login, and is NOT subject to the macOS local network
# privacy prompt, but it needs sudo to install and a root-owned process
# reading a user-owned repository invites file-permission problems. This
# project installs the agent by default. docs/development.md documents the daemon
# alternative and its local-network-privacy trade-off for anyone who
# wants that path instead.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TEMPLATE_PATH="$SCRIPT_DIR/com.x-editor.hub.plist.template"

LABEL="com.x-editor.hub"
PLIST_DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/x-editor"
LOG_OUT="$LOG_DIR/hub.out.log"
LOG_ERR="$LOG_DIR/hub.err.log"
HUB_PORT=17017

UID_NUM="$(id -u)"
DOMAIN_TARGET="gui/$UID_NUM"
SERVICE_TARGET="$DOMAIN_TARGET/$LABEL"

ACTION="install"
for arg in "$@"; do
  case "$arg" in
    --uninstall)
      ACTION="uninstall"
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      echo "Usage: scripts/install-hub-service.sh [--uninstall]" >&2
      exit 1
      ;;
  esac
done

if [ "$ACTION" = "uninstall" ]; then
  echo "=================================================================="
  echo "Uninstalling the $LABEL launchd agent."
  echo "=================================================================="
  if launchctl print "$SERVICE_TARGET" > /dev/null 2>&1; then
    echo "Running: launchctl bootout $SERVICE_TARGET"
    launchctl bootout "$SERVICE_TARGET"
  else
    echo "The service is not currently loaded."
  fi
  if [ -f "$PLIST_DEST" ]; then
    rm -f "$PLIST_DEST"
    echo "Removed $PLIST_DEST"
  else
    echo "No plist file to remove at $PLIST_DEST"
  fi
  echo "Log files under $LOG_DIR and the .x-editor-data directory stay in place."
  exit 0
fi

echo "=================================================================="
echo "scripts/install-hub-service.sh"
echo "This installs a launchd agent that runs the x-editor hub for the"
echo "current user, and starts it now."
echo "=================================================================="
echo
echo "Label:             $LABEL"
echo "Plist destination: $PLIST_DEST"
echo "Working directory: $REPO_ROOT"
echo "Log directory:     $LOG_DIR"

echo
echo "-- Find pnpm --"
if ! command -v pnpm > /dev/null 2>&1; then
  echo "pnpm is not on PATH. Install it, then run this script again." >&2
  echo "  npm install -g pnpm" >&2
  exit 1
fi
PNPM_PATH="$(command -v pnpm)"
echo "Found pnpm at $PNPM_PATH."

echo
echo "-- Build the PATH the service will use --"
# launchd gives a process a minimal PATH, which is the most common reason
# a service fails to find node or pnpm. This builds a PATH from the real
# directories resolved on this machine, plus the standard system
# directories as a fallback.
PNPM_DIR="$(dirname "$PNPM_PATH")"
PATH_VALUE="$PNPM_DIR"
if command -v node > /dev/null 2>&1; then
  NODE_DIR="$(dirname "$(command -v node)")"
  if [ "$NODE_DIR" != "$PNPM_DIR" ]; then
    PATH_VALUE="$PATH_VALUE:$NODE_DIR"
  fi
else
  echo "Warning: node is not on PATH right now in this shell." >&2
  echo "The service can still find it if pnpm resolves node on its own." >&2
fi
PATH_VALUE="$PATH_VALUE:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
echo "PATH for the service: $PATH_VALUE"

echo
echo "-- Create the log directory --"
mkdir -p "$LOG_DIR"
echo "Ready: $LOG_DIR"

echo
echo "-- Write the plist --"
if [ -f "$PLIST_DEST" ]; then
  echo "A plist already exists at $PLIST_DEST."
  if launchctl print "$SERVICE_TARGET" > /dev/null 2>&1; then
    echo "Running: launchctl bootout $SERVICE_TARGET"
    launchctl bootout "$SERVICE_TARGET"
  fi
fi
sed \
  -e "s#__PNPM_PATH__#$PNPM_PATH#g" \
  -e "s#__REPO_ROOT__#$REPO_ROOT#g" \
  -e "s#__LOG_OUT_PATH__#$LOG_OUT#g" \
  -e "s#__LOG_ERR_PATH__#$LOG_ERR#g" \
  -e "s#__PATH_VALUE__#$PATH_VALUE#g" \
  "$TEMPLATE_PATH" > "$PLIST_DEST"
echo "Wrote $PLIST_DEST"

echo
echo "-- Load and start the service --"
# `launchctl load` and `unload` are deprecated on this machine (man
# launchctl, LEGACY SUBCOMMANDS section). `bootstrap` loads the plist into
# the per-user GUI domain. `kickstart -p` then starts the service now and
# prints its PID, instead of waiting on RunAtLoad's own timing.
echo "Running: launchctl bootstrap $DOMAIN_TARGET $PLIST_DEST"
launchctl bootstrap "$DOMAIN_TARGET" "$PLIST_DEST"
echo "Running: launchctl kickstart -p $SERVICE_TARGET"
launchctl kickstart -p "$SERVICE_TARGET"

echo
echo "-- Verify the hub is listening --"
# tsx transpiles the hub's TypeScript on every start, so the process needs
# a few seconds before it binds the port. This polls instead of trusting
# one fixed sleep.
HUB_IS_LISTENING=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if lsof -nP -iTCP:"$HUB_PORT" -sTCP:LISTEN > /dev/null 2>&1; then
    HUB_IS_LISTENING=1
    break
  fi
  sleep 1
done
if [ "$HUB_IS_LISTENING" -eq 1 ]; then
  echo "The hub is listening on port $HUB_PORT."
  lsof -nP -iTCP:"$HUB_PORT" -sTCP:LISTEN
else
  echo "The hub is not listening on port $HUB_PORT after install." >&2
  echo "Check the logs:" >&2
  echo "  $LOG_OUT" >&2
  echo "  $LOG_ERR" >&2
  exit 1
fi

echo
echo "=================================================================="
echo "Done. The hub starts at login and restarts itself after a crash."
echo "=================================================================="
echo "Check status:"
echo "  launchctl print $SERVICE_TARGET"
echo "See logs:"
echo "  tail -f $LOG_OUT"
echo "  tail -f $LOG_ERR"
echo "Uninstall:"
echo "  scripts/install-hub-service.sh --uninstall"
