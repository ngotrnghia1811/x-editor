import type { ConnectionState } from "@x-editor/sync"

// Round 19, I4: the text the connection panel (`connection-panel.ts`)
// shows for each connection state. This module holds no DOM code and reads
// no clock, so `tests/connection-status.test.ts` checks every string and
// every threshold under plain Node.

// Unit 38F (Q-A 34.4 a): the small text right of the state word, for example
// "v1.2.2", and its tooltip. A version with a leading "v" keeps it once.
export function versionBadgeText(version: string): string {
  return `v${version.replace(/^v/i, "")}`
}

export function versionBadgeTitle(version: string): string {
  return `x-editor ${version.replace(/^v/i, "")}`
}

// After this long in `connecting`, the panel adds the time it has waited
// and a plainer explanation. A LAN hub normally answers within a second or
// two, so 10 seconds with no answer means the hub is away, not slow.
export const SHOW_ELAPSED_AFTER_MS = 10_000

export interface ConnectionStatusView {
  // The state word, for example "Synced".
  label: string
  // One plain sentence under the state word.
  detail: string
  // The waiting time, or `null` when the panel must not show one.
  elapsed: string | null
  // `true` when the "Retry now" button must show.
  showRetry: boolean
}

const STATE_LABELS: Record<ConnectionState, string> = {
  offline: "Offline",
  connecting: "Connecting",
  connected: "Connected",
  synced: "Synced",
  error: "Error",
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`
}

// Formats a duration in whole units, largest first, for example
// "1 minute 5 seconds". Two units at most, because a third one changes
// every second and adds nothing a reader needs.
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  if (totalSeconds < 60) return plural(totalSeconds, "second")
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) {
    const seconds = totalSeconds % 60
    return seconds === 0 ? plural(totalMinutes, "minute") : `${plural(totalMinutes, "minute")} ${plural(seconds, "second")}`
  }
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return minutes === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(minutes, "minute")}`
}

// Round 20, C1 item 3: where focus must go when the panel repaints the
// "Retry now" button. Returns "connect" when the button goes from shown to
// hidden while it holds focus, and `null` in every other case.
// WHY: a hidden button cannot keep focus, so the browser moves focus to
// BODY, and the next keystroke goes nowhere.
// Unit 26A: the button is in the modal Settings dialog now, so the focus
// goes to the Connect button in the same dialog, not to the editor behind
// the dialog.
export function focusTargetWhenRetryRepaints(wasShown: boolean, isShown: boolean, retryHasFocus: boolean): "connect" | null {
  return wasShown && !isShown && retryHasFocus ? "connect" : null
}

// `msInState` is the time since the state last changed.
export function describeConnectionStatus(state: ConnectionState, msInState: number): ConnectionStatusView {
  const label = STATE_LABELS[state]
  switch (state) {
    case "offline":
      return { label, detail: "Sync is off. Your edits are saved on this machine.", elapsed: null, showRetry: false }
    case "connecting": {
      const waitedLong = msInState >= SHOW_ELAPSED_AFTER_MS
      return {
        label,
        detail: waitedLong
          ? "The hub is not answering. Your edits are saved on this machine and will sync when it returns."
          : "Your edits are saved on this machine and will sync when the hub answers.",
        elapsed: waitedLong ? `No answer for ${formatElapsed(msInState)}` : null,
        showRetry: true,
      }
    }
    case "connected":
      return { label, detail: "The hub answered. The first sync is in progress.", elapsed: null, showRetry: false }
    case "synced":
      return { label, detail: "Your edits reach the hub and every machine connected to it.", elapsed: null, showRetry: false }
    case "error":
      return {
        label,
        detail: "The hub closed the connection. Sync stopped, and your edits are saved on this machine.",
        elapsed: null,
        showRetry: true,
      }
  }
}
