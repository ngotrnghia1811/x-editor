import type { HubToggleState } from "./in-process-hub"

// Round 20, C1 item 6: what happened to the hub start at launch. The start
// resolves with a state for a busy port, and rejects for every other start
// failure (`in-process-hub.ts`, `#startNow`). `main/index.ts` turns a
// rejection into the `rejected` form with a `describeError` message.
export type HubAutoStartOutcome = { kind: "resolved"; state: HubToggleState } | { kind: "rejected"; message: string }

// The error text the "Act as hub" toggle shows after a failed start at
// launch. It names the reason, then says what the application does next.
export function buildLaunchStartFailureMessage(reason: string): string {
  return `The hub did not start when this application opened. ${reason.trim()} The application tries again at the next launch. Check the box to try now.`
}

export interface HubAutoStartResult {
  // The state the connection panel must show.
  displayState: HubToggleState
  // `true` when the launch start failed. `main/index.ts` keeps this state
  // for the panel until the user uses the toggle.
  failed: boolean
}

// WHY a failed start keeps the saved `actAsHub: true`: a busy port today,
// for example a separate `pnpm hub` process, says nothing about tomorrow.
// The user chose to make this machine the hub, and only the user turns that
// choice off. WHY the failure shows in the toggle error text: the failure
// used to be silent at launch, so the user thought the other machines had
// a hub to reach.
export function resolveHubAutoStart(outcome: HubAutoStartOutcome): HubAutoStartResult {
  if (outcome.kind === "resolved" && outcome.state.enabled) {
    return { displayState: outcome.state, failed: false }
  }
  const reason =
    outcome.kind === "rejected" ? outcome.message : (outcome.state.error ?? "The hub reported no reason for the failure.")
  return {
    displayState: { enabled: false, address: null, error: buildLaunchStartFailureMessage(reason) },
    failed: true,
  }
}
