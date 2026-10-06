import { describe, expect, it } from "vitest"
import {
  filterByLabel,
  formatShortcut,
  isMacPlatform,
  matchesShortcut,
  moveActiveIndex,
  PALETTE_GROUPS,
  parsePaletteQuery,
  unifiedPaletteRows,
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

// Unit 27A: one list for commands, documents, and text matches.
describe("the one list of Mod-p (unit 27A)", () => {
  const commands: Array<{ label: string; group?: string }> = [{ label: "Bold" }, { label: "New document" }, { label: "Open the Trash" }]
  const documents = (text: string): { titleMatches: Array<{ label: string; group?: string }>; textMatches: Array<{ label: string; group?: string }> } => ({
    titleMatches: [{ label: `Doc titled ${text}` }],
    textMatches: [{ label: `Doc with ${text} in its text` }],
  })

  it("reads a leading > as commands only, with any spaces around it", () => {
    expect(parsePaletteQuery(">")).toEqual({ commandsOnly: true, text: "" })
    expect(parsePaletteQuery("  > bold ")).toEqual({ commandsOnly: true, text: "bold" })
    expect(parsePaletteQuery(" doc ")).toEqual({ commandsOnly: false, text: "doc" })
    expect(parsePaletteQuery("a > b")).toEqual({ commandsOnly: false, text: "a > b" })
  })

  // Unit 27B: a title match goes first. Before, "doc" showed 19 theme
  // commands above the document of that title.
  it("lists the title matches, then the matching commands, then the text matches, when a title matches", () => {
    const rows = unifiedPaletteRows("doc", commands, documents)
    expect(rows.map((row) => [row.group, row.label])).toEqual([
      [PALETTE_GROUPS.documents, "Doc titled doc"],
      [PALETTE_GROUPS.commands, "New document"],
      [PALETTE_GROUPS.textMatches, "Doc with doc in its text"],
    ])
    expect(Object.values(PALETTE_GROUPS)).toEqual(["Commands", "Documents", "Text matches"])
  })

  it("keeps the commands first when no title matches, and for an empty query", () => {
    type Row = { label: string; group?: string }
    const textOnly = (text: string): { titleMatches: Row[]; textMatches: Row[] } => ({ titleMatches: [], textMatches: [{ label: `Doc with ${text} in its text` }] })
    expect(unifiedPaletteRows("doc", commands, textOnly).map((row) => [row.group, row.label])).toEqual([
      [PALETTE_GROUPS.commands, "New document"],
      [PALETTE_GROUPS.textMatches, "Doc with doc in its text"],
    ])
    const all = (): { titleMatches: Row[]; textMatches: Row[] } => ({ titleMatches: [{ label: "Any document" }], textMatches: [] })
    expect(unifiedPaletteRows("  ", commands, all).map((row) => row.group)).toEqual([
      PALETTE_GROUPS.commands,
      PALETTE_GROUPS.commands,
      PALETTE_GROUPS.commands,
      PALETTE_GROUPS.documents,
    ])
  })

  it("lists only the commands after a leading >, and never asks for documents", () => {
    let asked = 0
    const rows = unifiedPaletteRows(">o", commands, (text) => {
      asked += 1
      return documents(text)
    })
    expect(rows.map((row) => row.label)).toEqual(["Bold", "New document", "Open the Trash"])
    expect(asked).toBe(0)
  })

  it("keeps the items it gets unchanged", () => {
    const own = [{ label: "Bold" }]
    unifiedPaletteRows("", own, () => ({ titleMatches: [], textMatches: [] }))
    expect(own).toEqual([{ label: "Bold" }])
  })
})
