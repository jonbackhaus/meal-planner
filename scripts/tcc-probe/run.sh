#!/usr/bin/env bash
# Grant + verify macOS TCC (FDA, Automation->Notes, Calendars) in the daemon's
# own context via a throwaway launchd job. See docs/RUNBOOK.md §0.1/§0.2.
# Not run in CI. Run it twice: the first run raises prompts, the second proves
# there are none (steps finish in tens of ms).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.backhaus.tcc-probe"
DOMAIN="gui/$(id -u)"
DAEMON_PLIST="$HOME/Library/LaunchAgents/com.backhaus.meal-planner.plist"
LOG="$ROOT/logs/tcc-probe.log"

# Same node the daemon uses (override with TCC_PROBE_NODE=<path>).
# Read ONLY ProgramArguments.0 (the plist holds a secret).
NODE="${TCC_PROBE_NODE:-}"
if [ -z "$NODE" ] && [ -f "$DAEMON_PLIST" ]; then
  NODE="$(plutil -extract ProgramArguments.0 raw -o - "$DAEMON_PLIST" 2>/dev/null || true)"
fi
[ -n "$NODE" ] || NODE=/opt/homebrew/bin/node
[ -x "$NODE" ] || { echo "node not executable: $NODE" >&2; exit 1; }
REAL_NODE="$("$NODE" -p "require('fs').realpathSync(process.execPath)")"
echo "node (plist): $NODE"
echo "node (real):  $REAL_NODE   <- Full Disk Access must be granted to THIS path"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"; launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true' EXIT
PLIST="$TMP/$LABEL.plist"
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$ROOT/scripts/tcc-probe/probe.mjs</string></array>
  <key>RunAtLoad</key><true/>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string></dict>
</dict></plist>
PLIST_EOF

mkdir -p "$ROOT/logs"
START_LINES=0
if [ -f "$LOG" ]; then START_LINES="$(wc -l < "$LOG" | tr -d ' ')"; fi

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "probe bootstrapped; answer any macOS prompts (waiting up to 180s)..."

# macOS has no `timeout`: poll for the final log line, bounded.
for _ in $(seq 1 180); do
  if [ -f "$LOG" ] && tail -n +"$((START_LINES + 1))" "$LOG" | grep -q -- '--- done'; then break; fi
  sleep 1
done

echo "--- this run ($LOG) ---"
if [ -f "$LOG" ]; then tail -n +"$((START_LINES + 1))" "$LOG"; fi
echo "Run again: prompt-free steps finish in tens of ms; seconds means a prompt was answered."
