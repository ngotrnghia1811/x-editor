#!/bin/bash
OPENCODE_SRC="/Users/you/opencode-learn/opencode"

# Usage: opencode-local.sh [--mode <subcommand>] [project]
#
# Modes (opencode subcommands):
#   tui     (default) start opencode TUI
#   web     start opencode server and open web interface
#   serve   start headless opencode server
#   run     run opencode with a message (pass extra args after --)
#   acp     start ACP server
#   <any>   any other opencode subcommand is passed through directly
#
# Examples:
#   opencode-local.sh                        # TUI in current git repo
#   opencode-local.sh /path/to/project       # TUI in specified path
#   opencode-local.sh --mode web             # web UI in current git repo
#   opencode-local.sh --mode serve           # headless server
#   opencode-local.sh --mode run -- "fix the bug"

MODE=""

# Parse --mode <subcommand> flag
while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="$2"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *)
      break
      ;;
  esac
done

# Remaining first positional arg is the project path (for tui/web/run modes;
# serve dropped its positional upstream — d63aafd067 — instances load
# per-request via x-opencode-directory header)
TARGET="${1:-$PWD}"
shift || true
EXTRA_ARGS=("$@")

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE_DIR="$SCRIPT_DIR/.opencode-workspace"
mkdir -p "$WORKSPACE_DIR/data/opencode"

  # Default the experimental background-subagents flag ON for this workspace.
  # Override per-invocation by exporting the var before running this script.
  # export OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS="${OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS:-true}"
  export OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS="${OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS:-false}"

  # Enable the built-in Exa web search tool (backed by Exa's MCP endpoint).
  # No personal API key required; opencode proxies via its own Exa endpoint.
  # Override by exporting OPENCODE_ENABLE_EXA=false before running this script.
  export OPENCODE_ENABLE_EXA="${OPENCODE_ENABLE_EXA:-true}"

  # Lift opencode's 32_000 generation clamp so each model uses its catalog
  # limit.output (Math.min(model.limit.output, this value)). Default 100000000
  # is >= the models-api.json peak (kling-v2-6 99999999, grok-family 2000000).
  # Override per-invocation by exporting the var before running this script.
  export OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX="${OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX:-100000000}"

# Bootstrap auth from global store only if workspace auth doesn't exist yet.
# After that, the workspace auth.json is the source of truth and is never overwritten.
if [[ ! -f "$WORKSPACE_DIR/data/opencode/auth.json" ]]; then
  cp ~/.local/share/opencode/auth.json "$WORKSPACE_DIR/data/opencode/auth.json" 2>/dev/null || true
fi

(
  cd "$OPENCODE_SRC" || exit 1

  export XDG_DATA_HOME="$WORKSPACE_DIR/data"
  export XDG_CONFIG_HOME="$WORKSPACE_DIR/config"
  export XDG_CACHE_HOME="$WORKSPACE_DIR/cache"
  export XDG_STATE_HOME="$WORKSPACE_DIR/state"

  # Windsurf Devin CLI — share auth across all workspaces
  DEVIN_CANONICAL="$HOME/.local/share/devin"
  mkdir -p "$DEVIN_CANONICAL"
  rm -rf "$XDG_DATA_HOME/devin" 2>/dev/null
  mkdir -p "$(dirname "$XDG_DATA_HOME/devin")"
  ln -sfn "$DEVIN_CANONICAL" "$XDG_DATA_HOME/devin"

  # Windsurf — pre-seed wellknown auth entry (no manual login needed)
  AUTH_FILE="$XDG_DATA_HOME/opencode/auth.json"
  mkdir -p "$(dirname "$AUTH_FILE")"
  [ ! -f "$AUTH_FILE" ] && echo '{}' > "$AUTH_FILE"
  if ! grep -q '"windsurf-devin-provider"' "$AUTH_FILE" 2>/dev/null; then
    cat "$AUTH_FILE" | python3 -c "
import sys,json; d=json.load(sys.stdin)
d['windsurf-devin-provider']={'type':'api','key':'devin-cli'}
json.dump(d,sys.stdout,indent=2)
" > "${AUTH_FILE}.tmp" && mv "${AUTH_FILE}.tmp" "$AUTH_FILE" && chmod 600 "$AUTH_FILE"
  fi

  if [[ -z "$MODE" || "$MODE" == "tui" ]]; then
    # Default: TUI mode with project path
    bun dev "$TARGET" "${EXTRA_ARGS[@]}"
  elif [[ "$MODE" == "serve" ]]; then
    # serve (upstream d63aafd067): yargs strict-parses and REJECTS a project
    # positional (instance: false). Server loads instances per-request via the
    # x-opencode-directory header, so no startup directory arg is needed.
    bun dev serve "${EXTRA_ARGS[@]}"
  else
    # Subcommand mode: e.g. web, run, acp, ...
    # Project path is passed after the subcommand where applicable
    bun dev "$MODE" "$TARGET" "${EXTRA_ARGS[@]}"
  fi
)
