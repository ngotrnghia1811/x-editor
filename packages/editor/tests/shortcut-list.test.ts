import { describe, expect, it } from "vitest"
import * as shortcuts from "../src/editor/shortcuts"
import { formatShortcut } from "../src/palette/palette-logic"
import { filterSettings, type SearchEntry, type SearchSection } from "../src/settings/settings-search-logic"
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

// Unit 33A (user choice "Settings row for Enter"): the row for Enter in a
// toggle title (Unit 32A), and the search of Settings finds it. The entries
// have the text of the table rows of `settings/shortcuts-section.ts`: the
// label, then the keys of this machine.
describe("the row for Enter in a toggle title (unit 33A)", () => {
  const label = "Enter in a toggle title: go into the toggle"
  const entriesFor = (isMac: boolean): SearchEntry[] => rows.map((row) => ({ kind: "row", text: `${row.label} ${formatShortcut(row.shortcut, isMac)}` }))
  const shownRows = (query: string, isMac: boolean): string[] => {
    const section: SearchSection = { id: "shortcuts", title: "Keyboard shortcuts", entries: entriesFor(isMac) }
    const shown = filterSettings([section], query).sections[0]?.entries ?? []
    return rows.filter((_row, index) => shown[index] === true).map((row) => row.label)
  }

  it("has the row once, with the plain key Enter", () => {
    expect(rows.filter((row) => row.label === label)).toEqual([{ label, shortcut: "Enter" }])
  })

  it("shows the same key text on macOS and on Ubuntu", () => {
    expect(formatShortcut("Enter", true)).toBe("Enter")
    expect(formatShortcut("Enter", false)).toBe("Enter")
  })

  it("is found by the words toggle and enter, in any order and any case, on macOS and on Ubuntu", () => {
    for (const isMac of [true, false]) {
      for (const query of ["toggle enter", "enter toggle", "ENTER in a TOGGLE title", "go into the toggle", "title: go"]) {
        expect(shownRows(query, isMac), `${query} (mac ${isMac})`).toContain(label)
      }
    }
  })

  it("stays out of an unrelated query, and an unknown word finds no row", () => {
    expect(shownRows("toggle enter", true)).not.toContain("Bold")
    expect(shownRows("toggle title", true)).toEqual([label])
    expect(shownRows("toggle enter zzzz", true)).toEqual([])
  })
})
