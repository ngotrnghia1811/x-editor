import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  activationPolicyFor,
  BACKGROUND_ENV_NAME,
  hasQuietStartFlag,
  isBackgroundMode,
  isFirstShowReason,
  opensExternalLinks,
  presentWindow,
  QUIET_START_FLAG,
  QuietStart,
  type PresentableWindow,
  type PresentRecord,
} from "../src/main/window-present"

// Unit 34F: the rule that shows a window (`src/main/window-present.ts`) with
// a fake window. The Electron side is checked by
// `scripts/verify-background-desktop.mjs`.

function fakeWindow(minimized: boolean): { window: PresentableWindow; calls: string[] } {
  const calls: string[] = []
  const window: PresentableWindow = {
    isMinimized: () => {
      calls.push("isMinimized")
      return minimized
    },
    restore: () => calls.push("restore"),
    show: () => calls.push("show"),
    showInactive: () => calls.push("showInactive"),
    focus: () => calls.push("focus"),
  }
  return { window, calls }
}

function run(background: boolean, minimized: boolean, request: Parameters<typeof presentWindow>[1]): { calls: string[]; records: PresentRecord[] } {
  const { window, calls } = fakeWindow(minimized)
  const records: PresentRecord[] = []
  presentWindow(window, request, { background, record: (entry) => records.push(entry) })
  return { calls, records }
}

describe("the test switch (unit 34F)", () => {
  it("is on for the value 1 only", () => {
    expect(BACKGROUND_ENV_NAME).toBe("X_EDITOR_TEST_BACKGROUND")
    expect(isBackgroundMode({ X_EDITOR_TEST_BACKGROUND: "1" })).toBe(true)
    for (const value of [undefined, "", "0", "true", "yes", " 1"]) expect(isBackgroundMode({ X_EDITOR_TEST_BACKGROUND: value })).toBe(false)
    expect(isBackgroundMode({})).toBe(false)
  })

  it("sets the accessory policy on macOS only, and only with the switch", () => {
    expect(activationPolicyFor(true, "darwin")).toBe("accessory")
    expect(activationPolicyFor(true, "linux")).toBeNull()
    expect(activationPolicyFor(false, "darwin")).toBeNull()
    expect(activationPolicyFor(false, "linux")).toBeNull()
  })

  it("keeps links for the system only in a background run", () => {
    expect(opensExternalLinks(false)).toBe(true)
    expect(opensExternalLinks(true)).toBe(false)
  })
})

describe("presentWindow with the switch off (a real start)", () => {
  it("restores a minimized window, shows it, and takes the focus", () => {
    const { calls, records } = run(false, true, { reason: "show-main-window", focus: true, restore: true })
    expect(calls).toEqual(["isMinimized", "restore", "show", "focus"])
    expect(records).toEqual([])
  })

  it("shows and focuses a window that is not minimized, with no restore", () => {
    const { calls } = run(false, false, { reason: "show-main-window", focus: true, restore: true })
    expect(calls).toEqual(["isMinimized", "show", "focus"])
  })

  it("makes the first show with one show call, as before the unit", () => {
    const { calls, records } = run(false, false, { reason: "ready-to-show", focus: false, restore: false })
    expect(calls).toEqual(["show"])
    expect(records).toEqual([])
  })

  it("never calls showInactive", () => {
    for (const request of [
      { reason: "ready-to-show", focus: false, restore: false },
      { reason: "load-failed", focus: false, restore: false },
      { reason: "show-main-window", focus: true, restore: true },
    ] as const) {
      expect(run(false, true, request).calls).not.toContain("showInactive")
    }
  })
})

describe("presentWindow with the switch on (a background run)", () => {
  it("restores a minimized window, shows it with no focus, and keeps the request", () => {
    const { calls, records } = run(true, true, { reason: "show-main-window", focus: true, restore: true })
    expect(calls).toEqual(["isMinimized", "restore", "showInactive"])
    expect(records).toEqual([{ reason: "show-main-window", focus: true, restore: true, minimizedBefore: true }])
  })

  it("keeps a request for a window that is not minimized, with no restore", () => {
    const { calls, records } = run(true, false, { reason: "show-main-window", focus: true, restore: true })
    expect(calls).toEqual(["isMinimized", "showInactive"])
    expect(records).toEqual([{ reason: "show-main-window", focus: true, restore: true, minimizedBefore: false }])
  })

  it("shows the first window with no focus", () => {
    const { calls, records } = run(true, false, { reason: "ready-to-show", focus: false, restore: false })
    expect(calls).toEqual(["isMinimized", "showInactive"])
    expect(records).toEqual([{ reason: "ready-to-show", focus: false, restore: false, minimizedBefore: false }])
  })

  it("never calls show or focus, whatever the request", () => {
    for (const minimized of [true, false]) {
      for (const request of [
        { reason: "ready-to-show", focus: false, restore: false },
        { reason: "load-failed", focus: false, restore: false },
        { reason: "show-main-window", focus: true, restore: true },
      ] as const) {
        const { calls } = run(true, minimized, request)
        expect(calls).not.toContain("show")
        expect(calls).not.toContain("focus")
      }
    }
  })
})

describe("the quiet start of the install restart (unit 35A)", () => {
  it("finds the flag after the program name only", () => {
    expect(QUIET_START_FLAG).toBe("--x-editor-background-start")
    expect(hasQuietStartFlag(["/Applications/x-editor.app/Contents/MacOS/x-editor", QUIET_START_FLAG])).toBe(true)
    expect(hasQuietStartFlag(["x-editor", "--other", QUIET_START_FLAG, "note.md"])).toBe(true)
    expect(hasQuietStartFlag(["x-editor"])).toBe(false)
    expect(hasQuietStartFlag([])).toBe(false)
    // Argument 0 is the program, so a program named like the flag does not count.
    expect(hasQuietStartFlag([QUIET_START_FLAG])).toBe(false)
    expect(hasQuietStartFlag(["x-editor", "--x-editor-background-start-now"])).toBe(false)
  })

  it("names the two first-show reasons", () => {
    expect(isFirstShowReason("ready-to-show")).toBe(true)
    expect(isFirstShowReason("load-failed")).toBe(true)
    expect(isFirstShowReason("show-main-window")).toBe(false)
  })

  it("gives the quiet start to the first first-show request, once", () => {
    const quiet = new QuietStart(["x-editor", QUIET_START_FLAG])
    // A user action does not use it up.
    expect(quiet.takeFor("show-main-window")).toBe(false)
    expect(quiet.takeFor("ready-to-show")).toBe(true)
    expect(quiet.takeFor("ready-to-show")).toBe(false)
    expect(quiet.takeFor("load-failed")).toBe(false)
  })

  it("gives nothing when the flag is missing", () => {
    const quiet = new QuietStart(["x-editor"])
    for (const reason of ["ready-to-show", "load-failed", "show-main-window"] as const) expect(quiet.takeFor(reason)).toBe(false)
  })

  it("shows the first window with showInactive and no focus", () => {
    const { window, calls } = fakeWindow(false)
    presentWindow(window, { reason: "ready-to-show", focus: false, restore: false }, { background: false, quietFirstShow: true, record: () => undefined })
    expect(calls).toEqual(["showInactive"])
  })

  it("keeps show and focus for a Dock click after the quiet start", () => {
    const { calls } = run(false, true, { reason: "show-main-window", focus: true, restore: true })
    expect(calls).toEqual(["isMinimized", "restore", "show", "focus"])
  })

  it("keeps the first show as before when the flag is missing", () => {
    const { window, calls } = fakeWindow(false)
    presentWindow(window, { reason: "ready-to-show", focus: false, restore: false }, { background: false, quietFirstShow: false, record: () => undefined })
    expect(calls).toEqual(["show"])
  })
})

// A call that shows or focuses a window outside the rule would take the focus
// in a background run. The rule file holds the only calls.
describe("no call outside the rule shows or focuses a window", () => {
  const MAIN_DIR = path.join(__dirname, "..", "src", "main")
  const RULE_FILE = path.join(MAIN_DIR, "window-present.ts")
  const FORBIDDEN = /\.(show|showInactive|focus|moveTop)\(\s*\)|\bapp\.focus\(|\.restore\(\s*\)|activateIgnoringOtherApps/

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name)
      return statSync(full).isDirectory() ? sourceFiles(full) : full.endsWith(".ts") ? [full] : []
    })
  }

  it("finds none in the main process files", () => {
    const hits: string[] = []
    for (const file of sourceFiles(MAIN_DIR)) {
      if (file === RULE_FILE) continue
      readFileSync(file, "utf-8")
        .split("\n")
        .forEach((line, index) => {
          if (FORBIDDEN.test(line) && !line.trimStart().startsWith("//")) hits.push(`${path.relative(MAIN_DIR, file)}:${index + 1}: ${line.trim()}`)
        })
    }
    expect(hits).toEqual([])
  })
})
