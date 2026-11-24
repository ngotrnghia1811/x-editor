// Unit 34F: the one rule that shows a window of the desktop app. Pure logic,
// so a unit test can run it with a fake window. `./background-electron.ts`
// holds the Electron calls.
//
// WHY one rule: a check of the desktop app must never take the window focus
// of the user. Every call that shows or focuses a window goes through
// `presentWindow`, so the test switch has one place to work.
//
// The test switch: `X_EDITOR_TEST_BACKGROUND=1`. Only the desktop checks set
// it (`scripts/lib/desktop-launch.mjs`). A normal start never sets it, so a
// real start shows and focuses a window as before.

export const BACKGROUND_ENV_NAME = "X_EDITOR_TEST_BACKGROUND"

// The switch is on for the exact value "1" only.
export function isBackgroundMode(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[BACKGROUND_ENV_NAME] === "1"
}

// macOS only. The policy "accessory" gives the app no Dock icon and no menu
// bar, and the app never becomes the active app by itself. Ubuntu has no
// such policy.
export function activationPolicyFor(background: boolean, platform: string): "accessory" | null {
  return background && platform === "darwin" ? "accessory" : null
}

// Why the app asks to show a window. The test reads these names.
export type PresentReason = "ready-to-show" | "load-failed" | "show-main-window"

export interface PresentRequest {
  reason: PresentReason
  // Take the focus of the system. The first show of a window does not.
  focus: boolean
  // Bring a minimized window back first.
  restore: boolean
}

// One line of the log of a background run: what the app asked for, and the
// state of the window at that moment.
export interface PresentRecord extends PresentRequest {
  minimizedBefore: boolean
}

// The part of `BrowserWindow` that the rule needs.
export interface PresentableWindow {
  isMinimized(): boolean
  restore(): void
  show(): void
  showInactive(): void
  focus(): void
}

export interface PresentDeps {
  background: boolean
  // Called in a background run only. A real start keeps no log.
  record: (entry: PresentRecord) => void
}

export function presentWindow(window: PresentableWindow, request: PresentRequest, deps: PresentDeps): void {
  if (deps.background) {
    // WHY the log: the check cannot see a focus that the app never took, so
    // it reads what the app asked for. WHY `restore` stays: the window must
    // leave the minimized state, and the policy keeps the app inactive.
    const minimized = window.isMinimized()
    deps.record({ ...request, minimizedBefore: minimized })
    if (request.restore && minimized) window.restore()
    window.showInactive()
    return
  }
  if (request.restore && window.isMinimized()) window.restore()
  window.show()
  if (request.focus) window.focus()
}

// A link that the app hands to the system opens another app in front. A
// background run keeps the link in the log and opens nothing.
export function opensExternalLinks(background: boolean): boolean {
  return !background
}
