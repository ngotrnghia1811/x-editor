import { describe, expect, it } from "vitest"
import {
  filterByLabel,
  formatShortcut,
  isMacPlatform,
  matchesShortcut,
  moveActiveIndex,
  type ShortcutKeyEvent,
} from "../src/palette/palette-logic"
import { OPEN_COMMAND_PALETTE_SHORTCUT, QUICK_OPEN_SHORTCUT } from "../src/editor/shortcuts"

function press(key: string, modifiers: Partial<Omit<ShortcutKeyEvent, "key">> = {}): ShortcutKeyEvent {
  return { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...modifiers }
}

describe("filterByLabel (round 19, I1 and I2)", () => {
  const entries = [{ label: "Bold" }, { label: "Bullet list" }, { label: "Document theme: High contrast dark" }]

  it("keeps every entry, in order, for an empty or blank query", () => {
    expect(filterByLabel(entries, "")).toEqual(entries)
    expect(filterByLabel(entries, "   ")).toEqual(entries)
  })

  it("matches a case-insensitive substring anywhere in the label", () => {
    expect(filterByLabel(entries, "t").map((entry) => entry.label)).toEqual(["Bullet list", "Document theme: High contrast dark"])
    expect(filterByLabel(entries, "BUL").map((entry) => entry.label)).toEqual(["Bullet list"])
    expect(filterByLabel(entries, "contrast").map((entry) => entry.label)).toEqual(["Document theme: High contrast dark"])
  })

  it("does not match letters that are only scattered through a label", () => {
    expect(filterByLabel(entries, "bdl")).toEqual([])
  })
})

describe("moveActiveIndex", () => {
  it("wraps at both ends and returns -1 for an empty list", () => {
    expect(moveActiveIndex(0, 1, 3)).toBe(1)
    expect(moveActiveIndex(2, 1, 3)).toBe(0)
    expect(moveActiveIndex(0, -1, 3)).toBe(2)
    expect(moveActiveIndex(0, 1, 0)).toBe(-1)
  })
})

describe("matchesShortcut", () => {
  it("uses Command for Mod on macOS and Control elsewhere", () => {
    expect(matchesShortcut(press("p", { metaKey: true }), QUICK_OPEN_SHORTCUT, true)).toBe(true)
    expect(matchesShortcut(press("p", { ctrlKey: true }), QUICK_OPEN_SHORTCUT, false)).toBe(true)
  })

  it("does not fire Mod-p for Control-p on macOS, which CodeMirror binds there", () => {
    expect(matchesShortcut(press("p", { ctrlKey: true }), QUICK_OPEN_SHORTCUT, true)).toBe(false)
  })

  it("tells Mod-p and Mod-Shift-p apart, whatever case the key arrives in", () => {
    const shiftP = press("P", { ctrlKey: true, shiftKey: true })
    expect(matchesShortcut(shiftP, OPEN_COMMAND_PALETTE_SHORTCUT, false)).toBe(true)
    expect(matchesShortcut(shiftP, QUICK_OPEN_SHORTCUT, false)).toBe(false)
    expect(matchesShortcut(press("p", { ctrlKey: true }), OPEN_COMMAND_PALETTE_SHORTCUT, false)).toBe(false)
  })

  it("does not fire for the key alone or with Alt added", () => {
    expect(matchesShortcut(press("p"), QUICK_OPEN_SHORTCUT, false)).toBe(false)
    expect(matchesShortcut(press("p", { ctrlKey: true, altKey: true }), QUICK_OPEN_SHORTCUT, false)).toBe(false)
  })
})

describe("formatShortcut and isMacPlatform", () => {
  it("writes shortcuts the way the README does", () => {
    expect(formatShortcut("Mod-Shift-p", false)).toBe("Ctrl+Shift+P")
    expect(formatShortcut("Mod-Shift-p", true)).toBe("Cmd+Shift+P")
    expect(formatShortcut("Mod-Alt-9", false)).toBe("Ctrl+Alt+9")
    expect(formatShortcut("Mod-Alt-9", true)).toBe("Cmd+Option+9")
  })

  it("reads the platform the same way prosemirror-keymap does", () => {
    expect(isMacPlatform("MacIntel")).toBe(true)
    expect(isMacPlatform("iPhone")).toBe(true)
    expect(isMacPlatform("Linux x86_64")).toBe(false)
  })
})
