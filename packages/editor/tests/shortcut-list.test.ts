import { describe, expect, it } from "vitest"
import * as shortcuts from "../src/editor/shortcuts"
import { shortcutRows, WINDOW_SHORTCUT_ROWS } from "../src/settings/shortcut-list"
import { buildToolbarItems } from "../src/toolbar/toolbar-items"

// Unit 26A: the "Keyboard shortcuts" section of Settings must list every
// key that the editor binds. These tests read the real toolbar items and
// every `*_SHORTCUT` constant of `editor/shortcuts.ts`, so a new binding
// with no row fails here.
const rows = shortcutRows(buildToolbarItems())
const listed = new Set(rows.map((row) => row.shortcut))

describe("shortcutRows (unit 26A)", () => {
  it("has a row for every shortcut constant of editor/shortcuts.ts", () => {
    const constants = Object.entries(shortcuts).filter(([name, value]) => name.endsWith("_SHORTCUT") && typeof value === "string")
    expect(constants.length).toBeGreaterThanOrEqual(15)
    const missing = constants.filter(([, value]) => !listed.has(value as string)).map(([name]) => name)
    expect(missing).toEqual([])
  })

  it("has a row for every toolbar button with a shortcut, with the label of the toolbar", () => {
    for (const item of buildToolbarItems()) {
      if (item.kind !== "button" || !item.shortcut) continue
      const row = rows.find((candidate) => candidate.shortcut === item.shortcut)
      expect(row, `no row for ${item.label}`).toBeDefined()
    }
    expect(rows.find((row) => row.shortcut === "Mod-b")?.label).toBe("Bold")
  })

  it("lists each key once, and the window keys first", () => {
    expect(listed.size).toBe(rows.length)
    expect(rows.slice(0, WINDOW_SHORTCUT_ROWS.length)).toEqual(WINDOW_SHORTCUT_ROWS)
    expect(rows.find((row) => row.label === "Open settings")?.shortcut).toBe("Mod-,")
  })
})
