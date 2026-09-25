import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { bindThemeMeta, getMetaMap, readThemeFromMeta, writeThemeToMeta } from "../src/collab/theme-sync"
import {
  columnsFromTops,
  createThemeDisplay,
  createThemePickerController,
  pickerKeyAction,
} from "../src/theme-picker/theme-picker-logic"
import { THEME_NAMES, ThemeState, type ThemeName } from "../src/themes"

// The same wiring as `workspace/document-session.ts`: a `ThemeState` bound
// to the `meta` map of a real `Y.Doc`, and a display that paints the
// committed theme. `painted` records every theme the page showed.
function setup(initial: ThemeName = "default") {
  const doc = new Y.Doc()
  const meta = getMetaMap(doc)
  writeThemeToMeta(meta, initial)
  const updates: Uint8Array[] = []
  doc.on("update", (update: Uint8Array) => updates.push(update))
  const themeState = new ThemeState(readThemeFromMeta(meta))
  const painted: ThemeName[] = []
  const display = createThemeDisplay((theme) => painted.push(theme), themeState.get())
  themeState.subscribe((theme) => display.setCommitted(theme))
  bindThemeMeta(themeState, meta)
  const picker = createThemePickerController({ display, commit: (theme) => themeState.set(theme) })
  return { doc, meta, updates, themeState, painted, display, picker }
}

describe("theme preview never writes to the Y.Doc", () => {
  it("previews every theme with zero Yjs updates, and Escape shows the committed theme again", () => {
    const { doc, meta, updates, painted, display, picker } = setup("nord")
    picker.open()
    for (const theme of THEME_NAMES) {
      picker.preview(theme)
      expect(display.displayed()).toBe(theme)
    }
    expect(updates).toHaveLength(0)
    expect(meta.get("theme")).toBe("nord")

    picker.cancel()
    expect(updates).toHaveLength(0)
    expect(display.displayed()).toBe("nord")
    expect(painted.at(-1)).toBe("nord")
    expect(picker.isOpen()).toBe(false)
    doc.destroy()
  })

  it("writes exactly one Yjs update when a card is chosen", () => {
    const { doc, meta, updates, display, picker } = setup("default")
    picker.open()
    picker.preview("solarized-dark")
    picker.preview("sepia-paper")
    expect(updates).toHaveLength(0)
    picker.choose("sepia-paper")
    expect(updates).toHaveLength(1)
    expect(meta.get("theme")).toBe("sepia-paper")
    expect(display.displayed()).toBe("sepia-paper")
    expect(picker.isOpen()).toBe(false)
    doc.destroy()
  })

  it("never shows the old theme between the preview and the chosen theme", () => {
    const { doc, painted, picker } = setup("default")
    picker.open()
    picker.preview("gruvbox-dark")
    const before = painted.length
    picker.choose("gruvbox-dark")
    expect(painted.slice(before)).toEqual([])
    doc.destroy()
  })

  it("ignores a preview while the picker is closed", () => {
    const { doc, updates, display, picker } = setup("default")
    picker.preview("nord")
    expect(display.displayed()).toBe("default")
    picker.choose("nord")
    expect(updates).toHaveLength(0)
    doc.destroy()
  })

  it("takes a remote theme change during a preview as the new committed theme, and keeps the preview", () => {
    const { doc, meta, updates, display, picker } = setup("default")
    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc))

    picker.open()
    picker.preview("high-contrast")
    const localUpdatesBefore = updates.length
    writeThemeToMeta(getMetaMap(remote), "solarized-light")
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote))

    // The remote update arrived, and this machine wrote nothing back.
    expect(updates.length).toBe(localUpdatesBefore + 1)
    expect(meta.get("theme")).toBe("solarized-light")
    expect(display.committed()).toBe("solarized-light")
    expect(display.displayed()).toBe("high-contrast")

    picker.cancel()
    expect(display.displayed()).toBe("solarized-light")
    expect(updates.length).toBe(localUpdatesBefore + 1)
    doc.destroy()
    remote.destroy()
  })
})

describe("theme display", () => {
  it("paints only when the shown theme changes", () => {
    const painted: ThemeName[] = []
    const display = createThemeDisplay((theme) => painted.push(theme), "default")
    display.setCommitted("default")
    display.setCommitted("nord")
    display.setPreview("nord")
    display.setPreview(null)
    display.setPreview("sepia-paper")
    expect(painted).toEqual(["default", "nord", "sepia-paper"])
  })
})

describe("picker keyboard", () => {
  // 14 cards in 3 columns: rows 0-2, 3-5, 6-8, 9-11, and 12-13.
  const count = 14
  const columns = 3

  it("moves one card left or right and stops at the ends", () => {
    expect(pickerKeyAction("ArrowRight", 0, count, columns)).toEqual({ kind: "move", index: 1 })
    expect(pickerKeyAction("ArrowRight", 13, count, columns)).toEqual({ kind: "move", index: 13 })
    expect(pickerKeyAction("ArrowLeft", 5, count, columns)).toEqual({ kind: "move", index: 4 })
    expect(pickerKeyAction("ArrowLeft", 0, count, columns)).toEqual({ kind: "move", index: 0 })
  })

  it("moves one row up or down, and stops at the top row", () => {
    expect(pickerKeyAction("ArrowDown", 1, count, columns)).toEqual({ kind: "move", index: 4 })
    expect(pickerKeyAction("ArrowUp", 4, count, columns)).toEqual({ kind: "move", index: 1 })
    expect(pickerKeyAction("ArrowUp", 2, count, columns)).toEqual({ kind: "move", index: 2 })
  })

  it("goes down to the last card when the short last row has no card right below", () => {
    expect(pickerKeyAction("ArrowDown", 11, count, columns)).toEqual({ kind: "move", index: 13 })
    expect(pickerKeyAction("ArrowDown", 10, count, columns)).toEqual({ kind: "move", index: 13 })
    expect(pickerKeyAction("ArrowDown", 9, count, columns)).toEqual({ kind: "move", index: 12 })
    expect(pickerKeyAction("ArrowDown", 13, count, columns)).toEqual({ kind: "move", index: 13 })
  })

  it("goes to the first and the last card with Home and End", () => {
    expect(pickerKeyAction("Home", 7, count, columns)).toEqual({ kind: "move", index: 0 })
    expect(pickerKeyAction("End", 7, count, columns)).toEqual({ kind: "move", index: 13 })
  })

  it("chooses with Enter or Space, cancels with Escape, and ignores other keys", () => {
    expect(pickerKeyAction("Enter", 3, count, columns)).toEqual({ kind: "choose" })
    expect(pickerKeyAction(" ", 3, count, columns)).toEqual({ kind: "choose" })
    expect(pickerKeyAction("Escape", 3, count, columns)).toEqual({ kind: "cancel" })
    expect(pickerKeyAction("a", 3, count, columns)).toBeNull()
    expect(pickerKeyAction("Tab", 3, count, columns)).toBeNull()
  })

  it("works as a single column", () => {
    expect(pickerKeyAction("ArrowDown", 0, count, 1)).toEqual({ kind: "move", index: 1 })
    expect(pickerKeyAction("ArrowUp", 0, count, 0)).toEqual({ kind: "move", index: 0 })
  })

  it("counts the columns of the first row from the top edges of the cards", () => {
    expect(columnsFromTops([10, 10, 10, 90, 90, 90, 170])).toBe(3)
    expect(columnsFromTops([10, 10.5, 90])).toBe(2)
    expect(columnsFromTops([10])).toBe(1)
    expect(columnsFromTops([])).toBe(1)
  })
})
