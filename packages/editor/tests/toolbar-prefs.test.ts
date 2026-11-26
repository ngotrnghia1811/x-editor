import { describe, expect, it } from "vitest"
import { defaultFloatingPrefs } from "../src/toolbar/floating-prefs"
import { HEADING_OPTIONS } from "../src/toolbar/toolbar-items"
import { PARAGRAPH_MARK, headingButtonText } from "../src/toolbar/heading-label"
import { DEFAULT_ORDER } from "../src/toolbar/toolbar-layout"
import {
  TOOLBAR_FLOATING_STORAGE_KEY,
  TOOLBAR_HIDDEN_STORAGE_KEY,
  TOOLBAR_ORDER_STORAGE_KEY,
  createToolbarPrefs,
  type ToolbarPrefsStorage,
} from "../src/toolbar/toolbar-prefs"

// Unit 38A: the toolbar settings of this device, and the heading button text.

function memoryStorage(initial: Record<string, string> = {}): ToolbarPrefsStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  }
}

describe("createToolbarPrefs", () => {
  it("starts with the default order, nothing hidden, and the floating toolbar off", () => {
    const state = createToolbarPrefs(memoryStorage()).get()
    expect(state.order).toEqual(DEFAULT_ORDER)
    expect(state.hidden).toEqual([])
    expect(state.floating).toEqual(defaultFloatingPrefs())
  })

  it("saves the order and the hidden set and reads them again", () => {
    const storage = memoryStorage()
    const prefs = createToolbarPrefs(storage)
    prefs.setOrder(["link", ...DEFAULT_ORDER.filter((id) => id !== "link")])
    prefs.setHidden(["table", "bold"])
    const again = createToolbarPrefs(storage).get()
    expect(again.order[0]).toBe("link")
    expect(again.hidden).toEqual(["bold", "table"])
  })

  it("saves the floating toolbar", () => {
    const storage = memoryStorage()
    createToolbarPrefs(storage).setFloating({ ...defaultFloatingPrefs(), enabled: true, x: 0.1, y: 0.9, folded: true })
    const floating = createToolbarPrefs(storage).get().floating
    expect(floating.enabled).toBe(true)
    expect(floating.x).toBe(0.1)
    expect(floating.y).toBe(0.9)
    expect(floating.folded).toBe(true)
  })

  it("drops an unknown id and merges a new button when it reads a saved order", () => {
    const storage = memoryStorage({
      [TOOLBAR_ORDER_STORAGE_KEY]: JSON.stringify(["no-such-button", "link", "bold"]),
      [TOOLBAR_HIDDEN_STORAGE_KEY]: JSON.stringify(["no-such-button", "table"]),
    })
    const state = createToolbarPrefs(storage).get()
    expect(state.order).not.toContain("no-such-button")
    expect(state.order).toHaveLength(DEFAULT_ORDER.length)
    expect(state.hidden).toEqual(["table"])
  })

  it("uses the defaults for text that is not JSON", () => {
    const storage = memoryStorage({ [TOOLBAR_ORDER_STORAGE_KEY]: "{not json", [TOOLBAR_FLOATING_STORAGE_KEY]: "7" })
    const state = createToolbarPrefs(storage).get()
    expect(state.order).toEqual(DEFAULT_ORDER)
    expect(state.floating).toEqual(defaultFloatingPrefs())
  })

  it("tells each listener about a change and stops after the listener leaves", () => {
    const prefs = createToolbarPrefs(memoryStorage())
    let calls = 0
    const off = prefs.subscribe(() => {
      calls += 1
    })
    prefs.setHidden(["bold"])
    expect(calls).toBe(1)
    off()
    prefs.setHidden([])
    expect(calls).toBe(1)
  })

  it("reset restores the default order, shows each button, and clears the saved keys", () => {
    const storage = memoryStorage()
    const prefs = createToolbarPrefs(storage)
    prefs.setOrder([...DEFAULT_ORDER].reverse())
    prefs.setHidden(["bold"])
    prefs.setFloating({ ...defaultFloatingPrefs(), enabled: true })
    prefs.reset()
    const state = prefs.get()
    expect(state.order).toEqual(DEFAULT_ORDER)
    expect(state.hidden).toEqual([])
    expect(state.floating.enabled).toBe(false)
    expect(storage.data.size).toBe(0)
  })

  it("keeps the choice of the session when the storage throws", () => {
    const broken: ToolbarPrefsStorage = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
      removeItem: () => {
        throw new Error("blocked")
      },
    }
    const prefs = createToolbarPrefs(broken)
    prefs.setHidden(["bold"])
    expect(prefs.get().hidden).toEqual(["bold"])
    prefs.reset()
    expect(prefs.get().hidden).toEqual([])
  })

  it("works with no storage at all", () => {
    const prefs = createToolbarPrefs(null)
    prefs.setHidden(["link"])
    expect(prefs.get().hidden).toEqual(["link"])
  })
})

describe("headingButtonText", () => {
  it("shows the paragraph mark for a paragraph", () => {
    expect(headingButtonText("0")).toBe(PARAGRAPH_MARK)
    expect(PARAGRAPH_MARK).toBe("\u00B6")
  })

  it("shows H1 to H6 for each heading level", () => {
    expect(["1", "2", "3", "4", "5", "6"].map(headingButtonText)).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"])
  })

  it("shows the paragraph mark for a value that is no level", () => {
    for (const value of ["", "7", "-1", "1.5", "abc"]) expect(headingButtonText(value)).toBe(PARAGRAPH_MARK)
  })

  it("covers each option of the Paragraph style item", () => {
    expect(HEADING_OPTIONS.map((option) => headingButtonText(option.value))).toEqual([PARAGRAPH_MARK, "H1", "H2", "H3", "H4", "H5", "H6"])
  })
})
