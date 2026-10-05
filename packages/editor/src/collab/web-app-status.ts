import type { WebAppState } from "./host-hub-bridge"

// Unit 26C-1: the lines of the iPad web app in Settings, Hub connection,
// under "Act as hub" (work item 6). Pure, for `tests/web-app.test.ts`.

export interface WebAppStatusLine {
  // "state", "setup", or "expiry", for the class name and the checks.
  kind: "state" | "setup" | "expiry"
  text: string
}

export function webAppStatusLines(state: WebAppState | undefined): WebAppStatusLine[] {
  if (!state) return []
  const lines: WebAppStatusLine[] = []
  if (state.status === "on") {
    lines.push({ kind: "state", text: `iPad web app: on at ${state.url ?? "(no address)"}` })
    if (state.reason) lines.push({ kind: "state", text: state.reason })
  } else if (state.status === "off") {
    lines.push({ kind: "state", text: `iPad web app: off. ${state.reason ?? ""}`.trim() })
  } else {
    lines.push({ kind: "state", text: `iPad web app: error. ${state.reason ?? ""}`.trim() })
  }
  if (state.setupUrl) lines.push({ kind: "setup", text: `Setup page for the iPad: ${state.setupUrl}` })
  if (state.certificateExpiresAt) lines.push({ kind: "expiry", text: `Certificate valid until ${state.certificateExpiresAt.slice(0, 10)}.` })
  return lines
}
