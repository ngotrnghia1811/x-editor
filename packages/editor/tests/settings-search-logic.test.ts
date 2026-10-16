import { describe, expect, it } from "vitest"
import {
  filterSettings,
  isFindKey,
  matchesWords,
  noResultText,
  normalizeSearchText,
  resultSummary,
  searchEscapeAction,
  searchWords,
  type SearchEntry,
  type SearchSection,
} from "../src/settings/settings-search-logic"

const row = (text: string, extra: Partial<SearchEntry> = {}): SearchEntry => ({ kind: "row", text, ...extra })
const text = (value: string, extra: Partial<SearchEntry> = {}): SearchEntry => ({ kind: "text", text: value, ...extra })
const heading = (value: string): SearchEntry => ({ kind: "heading", text: value })
const note = (value: string): SearchEntry => ({ kind: "note", text: value })

// A small copy of the real sections: a theme section, a page setup section
// with a heading, a shared hint, and a "Reset all" row, and a table.
const THEME: SearchSection = {
  id: "theme",
  title: "Theme",
  entries: [text("The theme belongs to the open document."), row("Theme of this document Default Nord Choose theme"), row("Left margin Normal Minimal"), text("The left margin applies to this machine only.")],
}
const PAGE: SearchSection = {
  id: "page-setup",
  title: "Page setup",
  entries: [
    text("Page setup applies to this machine only."), // 0
    row("Page width 720 px Reset"), // 1
    text("Full width"), // 2
    text("How wide the text column is."), // 3
    row("Font size 16 px Reset"), // 4
    text("The size of the text."), // 5
    heading("Indent guides"), // 6
    row("Show indent guides"), // 7
    row("Guide mode Under parent markers Page rulers"), // 8
    row("Opacity 40%"), // 9
    note("Grid inside indents: each level is one guide step wide."), // 10
    row("Reset all", { top: true }), // 11
  ],
}
const SHORTCUTS: SearchSection = {
  id: "shortcuts",
  title: "Keyboard shortcuts",
  entries: [row("Bold Cmd+B"), row("Open settings Cmd+,"), row("Toggle open Cmd+Enter"), row("Highlight color Cmd+Shift+H")],
}
const ALL = [THEME, PAGE, SHORTCUTS]

function shownIn(section: SearchSection, query: string, id = section.id): number[] {
  const verdict = filterSettings([section], query)
  const found = verdict.sections.find((entry) => entry.id === id)
  return (found?.entries ?? []).flatMap((on, index) => (on ? [index] : []))
}

describe("normalizeSearchText and searchWords (unit 32C)", () => {
  it("folds the case, the accents, and the spaces", () => {
    expect(normalizeSearchText("  Écran   PAGE\tWidth ")).toBe("ecran page width")
    expect(normalizeSearchText("Café")).toBe("cafe")
  })

  it("splits the query on spaces and drops empty words", () => {
    expect(searchWords("  font   SIZE ")).toEqual(["font", "size"])
    expect(searchWords("   ")).toEqual([])
    expect(searchWords("")).toEqual([])
  })
})

describe("matchesWords (unit 32C)", () => {
  it("needs every word, in any order", () => {
    expect(matchesWords(["size", "font"], "Font size 16 px")).toBe(true)
    expect(matchesWords(["font", "color"], "Font size 16 px")).toBe(false)
  })

  it("matches a part of a word, and ignores accents on both sides", () => {
    expect(matchesWords(["siz"], "Font size")).toBe(true)
    expect(matchesWords(["cafe"], "Café menu")).toBe(true)
    expect(matchesWords(["café"].map(normalizeSearchText), "Cafe menu")).toBe(true)
  })

  it("matches everything for no words", () => {
    expect(matchesWords([], "anything")).toBe(true)
  })

  it("keeps a key such as cmd+enter as one word", () => {
    expect(matchesWords(searchWords("cmd+enter"), "Toggle open Cmd+Enter")).toBe(true)
    expect(matchesWords(searchWords("cmd+enter"), "Bold Cmd+B")).toBe(false)
  })
})

describe("filterSettings (unit 32C)", () => {
  it("shows every entry for an empty query or one with only spaces", () => {
    for (const query of ["", "   "]) {
      const verdict = filterSettings(ALL, query)
      expect(verdict.active).toBe(false)
      expect(verdict.sectionCount).toBe(3)
      expect(verdict.sections.every((section) => section.shown && section.entries.every(Boolean))).toBe(true)
    }
  })

  it("hides a section with no match, and keeps one with a match", () => {
    const verdict = filterSettings(ALL, "opacity")
    expect(verdict.sections.map((section) => section.shown)).toEqual([false, true, false])
    expect(verdict.sectionCount).toBe(1)
  })

  it("shows a row that matches with the hint and the label that follow it", () => {
    // "page width" matches the row by its text and the section title.
    expect(shownIn(PAGE, "width")).toEqual([1, 2, 3])
  })

  it("shows a row that matches only by its hint", () => {
    expect(shownIn(PAGE, "column")).toEqual([1, 2, 3])
  })

  it("shows the row when the match is in the label that follows it", () => {
    expect(shownIn(PAGE, "full")).toEqual([1, 2, 3])
  })

  it("adds the title of the section to the text of each row", () => {
    // "page" is in the title and "size" is in the row, so the row of the font size shows.
    expect(shownIn(PAGE, "page size")).toEqual([4, 5])
  })

  it("shows the whole section for a match on its title", () => {
    expect(shownIn(PAGE, "page setup")).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(shownIn(SHORTCUTS, "keyboard")).toEqual([0, 1, 2, 3])
  })

  it("shows the whole block under a heading for a match on the heading", () => {
    expect(shownIn(PAGE, "indent guides")).toEqual([6, 7, 8, 9, 10])
  })

  it("shows a heading with the rows that match under it, and not the other rows", () => {
    expect(shownIn(PAGE, "opacity")).toEqual([6, 9])
  })

  it("shows the whole block for a match in the note of the block", () => {
    expect(shownIn(PAGE, "grid inside")).toEqual([6, 7, 8, 9, 10])
  })

  it("keeps a row that stands outside the block apart from the heading above", () => {
    expect(shownIn(PAGE, "reset all")).toEqual([11])
  })

  it("does not show the heading or the block note for a row that matches alone", () => {
    const shown = shownIn(PAGE, "show")
    expect(shown).toContain(7)
    expect(shown).not.toContain(10)
  })

  it("treats each leading text as its own group", () => {
    expect(shownIn(THEME, "open document")).toEqual([0])
    expect(shownIn(THEME, "this machine")).toEqual([2, 3])
  })

  it("finds a shortcut by its name and by its keys, in any order", () => {
    expect(shownIn(SHORTCUTS, "bold")).toEqual([0])
    expect(shownIn(SHORTCUTS, "cmd+shift+h")).toEqual([3])
    expect(shownIn(SHORTCUTS, "cmd enter toggle")).toEqual([2])
    expect(shownIn(SHORTCUTS, "ENTER")).toEqual([2])
  })

  it("finds an option label of a select", () => {
    expect(shownIn(THEME, "nord")).toEqual([1])
    expect(shownIn(PAGE, "page rulers")).toEqual([6, 8])
  })

  it("matches nothing for words that no entry has, and counts no section", () => {
    const verdict = filterSettings(ALL, "zzzz")
    expect(verdict.sectionCount).toBe(0)
    expect(verdict.itemCount).toBe(0)
    expect(verdict.sections.every((section) => !section.shown && section.entries.every((on) => !on))).toBe(true)
  })

  it("needs every word, so one unknown word gives no match", () => {
    expect(filterSettings(ALL, "font zzzz").sectionCount).toBe(0)
  })

  it("leaves an entry that other code hides, and gives it no match", () => {
    const hidden: SearchSection = {
      id: "spelling",
      title: "Spelling",
      entries: [row("Spelling On Off"), row("Language Language of the system", { skip: true }), text("Spelling applies to this machine only.")],
    }
    const verdict = filterSettings([hidden], "language")
    expect(verdict.sectionCount).toBe(0)
    const all = filterSettings([hidden], "spelling")
    expect(all.sections[0]?.entries).toEqual([true, false, true])
  })

  it("counts the groups that show", () => {
    expect(filterSettings([SHORTCUTS], "cmd").itemCount).toBe(4)
    expect(filterSettings([SHORTCUTS], "bold").itemCount).toBe(1)
  })

  it("returns one flag for each entry, in the order of the entries", () => {
    const verdict = filterSettings(ALL, "bold")
    expect(verdict.sections.map((section) => section.entries.length)).toEqual(ALL.map((section) => section.entries.length))
  })
})

describe("noResultText, resultSummary, and searchEscapeAction (unit 32C)", () => {
  it("names the query in the no-result line", () => {
    expect(noResultText("  blue   moon ")).toBe('No setting matches "blue moon".')
  })

  it("cuts a long query in the no-result line", () => {
    expect(noResultText("x".repeat(100))).toBe(`No setting matches "${"x".repeat(57)}...".`)
  })

  it("summarizes the result for a screen reader", () => {
    expect(resultSummary(filterSettings(ALL, ""))).toBe("")
    expect(resultSummary(filterSettings(ALL, "zzzz"))).toBe("No result.")
    expect(resultSummary(filterSettings([SHORTCUTS], "bold"))).toBe("1 setting in 1 section.")
    expect(resultSummary(filterSettings(ALL, "this machine"))).toBe("2 settings in 2 sections.")
  })

  it("clears a box that has text, and closes the dialog for an empty box", () => {
    expect(searchEscapeAction("font")).toBe("clear")
    expect(searchEscapeAction(" ")).toBe("clear")
    expect(searchEscapeAction("")).toBe("close")
  })
})

describe("isFindKey (unit 32C)", () => {
  const key = (overrides: Partial<Parameters<typeof isFindKey>[0]>) => ({ key: "f", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...overrides })

  it("accepts Cmd+F on macOS and Ctrl+F elsewhere", () => {
    expect(isFindKey(key({ metaKey: true }), true)).toBe(true)
    expect(isFindKey(key({ ctrlKey: true }), false)).toBe(true)
    expect(isFindKey(key({ metaKey: true, key: "F" }), true)).toBe(true)
  })

  it("rejects the key of the other platform and extra modifiers", () => {
    expect(isFindKey(key({ ctrlKey: true }), true)).toBe(false)
    expect(isFindKey(key({ metaKey: true }), false)).toBe(false)
    expect(isFindKey(key({ metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(isFindKey(key({ metaKey: true, altKey: true }), true)).toBe(false)
    expect(isFindKey(key({}), true)).toBe(false)
    expect(isFindKey(key({ metaKey: true, key: "g" }), true)).toBe(false)
  })
})
