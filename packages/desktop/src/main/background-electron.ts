import { app, type BrowserWindow } from "electron"
import { activationPolicyFor, isBackgroundMode, opensExternalLinks, presentWindow, QuietStart, type PresentRecord, type PresentRequest } from "./window-present"

// Unit 34F: the Electron side of the test switch `X_EDITOR_TEST_BACKGROUND=1`.
// `./window-present.ts` holds the rule and the reasons.
//
// With the switch on:
// - macOS: the app gets the policy "accessory" before the first window, so
//   it has no Dock icon and never becomes the active app.
// - Every window shows without focus (`showInactive`), and no call asks for
//   the focus of the system.
// - A link for the system is kept and not opened, because it would open
//   another app in front.
// - The run keeps what the app asked for in `globalThis.__xEditorBackground`,
//   so `scripts/verify-desktop.mjs` and `scripts/verify-background-desktop.mjs`
//   read it with `electronApp.evaluate`.
// Without the switch, none of this runs, and the app shows and focuses its
// windows as before.

const BACKGROUND = isBackgroundMode(process.env)

// Unit 35A: the start flag of the install restart (`QUIET_START_FLAG`). It
// makes the first show of the first window quiet. A test run keeps its own
// switch above.
const QUIET_START = new QuietStart(process.argv)

export interface BackgroundHooks {
  // The activation policy that the app set, or null when it set none.
  policy: string | null
  presents: PresentRecord[]
  externalOpens: string[]
}

function hooks(): BackgroundHooks | null {
  const found = (globalThis as Record<string, unknown>)["__xEditorBackground"]
  return typeof found === "object" && found !== null ? (found as BackgroundHooks) : null
}

// Call once, at the top of `index.ts`, before the single-instance lock. WHY
// that early: a second start quits at once, and it must not flash a Dock icon.
export function startBackgroundMode(): void {
  if (!BACKGROUND) return
  const policy = activationPolicyFor(true, process.platform)
  if (policy !== null) app.setActivationPolicy(policy)
  const state: BackgroundHooks = { policy, presents: [], externalOpens: [] }
  ;(globalThis as Record<string, unknown>)["__xEditorBackground"] = state
}

// Every window of the app shows through here.
export function presentMainWindow(window: BrowserWindow, request: PresentRequest): void {
  presentWindow(window, request, {
    background: BACKGROUND,
    quietFirstShow: QUIET_START.takeFor(request.reason),
    record: (entry) => hooks()?.presents.push(entry),
  })
}

// True when a background run kept the link, so the caller must open nothing.
export function keepExternalLink(url: string): boolean {
  if (opensExternalLinks(BACKGROUND)) return false
  hooks()?.externalOpens.push(url)
  return true
}
