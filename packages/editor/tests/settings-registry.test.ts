import { describe, expect, it, vi } from "vitest"
import { createSettingsDialogState, nextFocusIndex, settingsKeyAction } from "../src/settings/settings-dialog-logic"
import { createSettingsRegistry, type SettingsSection } from "../src/settings/settings-registry"

// Plain strings stand in for the DOM content of a section.
function section(id: string, label = id): SettingsSection<string> {
  return { id, label, render: () => `content of ${id}` }
}

function registryWith(...ids: string[]) {
  const registry = createSettingsRegistry<string>()
  for (const id of ids) registry.register(section(id))
  return registry
}

describe("createSettingsRegistry (unit 26A)", () => {
  it("lists the sections in the order of registration", () => {
    expect(registryWith("hub", "theme", "offline", "shortcuts", "about").sections().map((entry) => entry.id)).toEqual([
      "hub",
      "theme",
      "offline",
      "shortcuts",
      "about",
    ])
  })

  it("adds a new section, for example the File storage of unit 26B, with one register call", () => {
    const registry = registryWith("hub", "theme")
    const render = vi.fn(() => "files")
    registry.register({ id: "file-storage", label: "File storage", render })
    expect(registry.has("file-storage")).toBe(true)
    expect(registry.sections().at(-1)?.label).toBe("File storage")
    expect(registry.resolve("file-storage")).toBe("file-storage")
    expect(render).not.toHaveBeenCalled()
  })

  it("refuses a second section with the same id, an id that is not lower-case words with hyphens, and an empty label", () => {
    const registry = registryWith("hub")
    expect(() => registry.register(section("hub"))).toThrow(/registered already/)
    expect(() => registry.register(section("File Storage"))).toThrow(/lower-case/)
    expect(() => registry.register(section(""))).toThrow(/lower-case/)
    expect(() => registry.register(section("about", " "))).toThrow(/no label/)
    expect(registry.sections()).toHaveLength(1)
  })

  it("resolves a requested id, then the fallback, then the first section", () => {
    const registry = registryWith("hub", "theme", "about")
    expect(registry.resolve("about")).toBe("about")
    expect(registry.resolve("missing", "theme")).toBe("theme")
    expect(registry.resolve(undefined, "missing")).toBe("hub")
    expect(registry.resolve(undefined)).toBe("hub")
    expect(createSettingsRegistry().resolve("hub")).toBeNull()
  })
})

describe("createSettingsDialogState (unit 26A)", () => {
  it("opens at the requested section, and at the section that showed last on a plain open", () => {
    const state = createSettingsDialogState(registryWith("hub", "theme", "about"))
    expect(state.isOpen()).toBe(false)
    expect(state.open()).toBe("hub")
    expect(state.isOpen()).toBe(true)
    expect(state.select("about")).toBe(true)
    expect(state.close()).toBe(true)
    expect(state.open()).toBe("about")
    expect(state.open("theme")).toBe("theme")
  })

  it("closes once: a second close reports that nothing closed", () => {
    const state = createSettingsDialogState(registryWith("hub"))
    expect(state.close()).toBe(false)
    state.open()
    expect(state.close()).toBe(true)
    expect(state.close()).toBe(false)
    expect(state.isOpen()).toBe(false)
  })

  it("selects only a registered section of an open dialog", () => {
    const state = createSettingsDialogState(registryWith("hub", "about"))
    expect(state.select("about")).toBe(false)
    state.open()
    expect(state.select("missing")).toBe(false)
    expect(state.selected()).toBe("hub")
  })

  it("opens at the first section for an id that names no section", () => {
    const state = createSettingsDialogState(registryWith("hub", "about"))
    expect(state.open("file-storage")).toBe("hub")
  })
})

const plainKey = { isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }

describe("settingsKeyAction (unit 26A)", () => {
  it("closes on a plain Escape only", () => {
    expect(settingsKeyAction({ ...plainKey, key: "Escape" })).toBe("close")
    expect(settingsKeyAction({ ...plainKey, key: "Escape", shiftKey: true })).toBeNull()
    expect(settingsKeyAction({ ...plainKey, key: "Escape", metaKey: true })).toBeNull()
    expect(settingsKeyAction({ ...plainKey, key: "Escape", isComposing: true })).toBeNull()
  })

  it("traps Tab and Shift+Tab, and leaves every other key alone", () => {
    expect(settingsKeyAction({ ...plainKey, key: "Tab" })).toBe("trap")
    expect(settingsKeyAction({ ...plainKey, key: "Tab", shiftKey: true })).toBe("trap")
    expect(settingsKeyAction({ ...plainKey, key: "Tab", ctrlKey: true })).toBeNull()
    expect(settingsKeyAction({ ...plainKey, key: "Enter" })).toBeNull()
  })
})

describe("nextFocusIndex (unit 26A, changed in unit 32C)", () => {
  it("wraps from the last element to the first, and from the first to the last", () => {
    expect(nextFocusIndex(4, 3, false)).toBe(0)
    expect(nextFocusIndex(4, 0, true)).toBe(3)
  })

  it("moves the focus one element inside the list, so Safari cannot skip a button", () => {
    expect(nextFocusIndex(4, 1, false)).toBe(2)
    expect(nextFocusIndex(4, 2, true)).toBe(1)
    expect(nextFocusIndex(1, 0, false)).toBe(0)
    expect(nextFocusIndex(1, 0, true)).toBe(0)
  })

  it("brings a focus from outside the dialog back in", () => {
    expect(nextFocusIndex(4, -1, false)).toBe(0)
    expect(nextFocusIndex(4, -1, true)).toBe(3)
    expect(nextFocusIndex(4, 9, false)).toBe(0)
    expect(nextFocusIndex(0, -1, false)).toBeNull()
  })
})
