import { describe, expect, it, vi } from "vitest"
import { createLeftMarginSetting, MINIMAL_MARGIN_CLASS } from "../src/line-numbers/left-margin"
import { LEFT_MARGIN_STORAGE_KEY } from "../src/line-numbers/line-numbers-logic"

// Unit 27A: the "Left margin" setting of this machine.
function fakeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

function fakeRoot() {
  const classes = new Set<string>()
  return {
    classes,
    classList: {
      toggle(name: string, force: boolean) {
        if (force) classes.add(name)
        else classes.delete(name)
        return force
      },
    },
  }
}

describe("left margin setting", () => {
  it("starts Normal with nothing stored, and writes nothing until a change", () => {
    const storage = fakeStorage()
    const root = fakeRoot()
    const setting = createLeftMarginSetting({ storage: () => storage, root })
    expect(setting.get()).toBe("normal")
    expect(root.classes.has(MINIMAL_MARGIN_CLASS)).toBe(false)
    expect(storage.values.size).toBe(0)
  })

  it("stores Minimal, puts the class on the page, tells the listeners, and reads it back on the next load", () => {
    const storage = fakeStorage()
    const root = fakeRoot()
    const setting = createLeftMarginSetting({ storage: () => storage, root })
    const listener = vi.fn()
    setting.subscribe(listener)
    setting.set("minimal")
    expect(storage.values.get(LEFT_MARGIN_STORAGE_KEY)).toBe("minimal")
    expect(root.classes.has(MINIMAL_MARGIN_CLASS)).toBe(true)
    expect(listener).toHaveBeenCalledWith("minimal")
    setting.set("minimal")
    expect(listener).toHaveBeenCalledTimes(1)

    const nextRoot = fakeRoot()
    expect(createLeftMarginSetting({ storage: () => storage, root: nextRoot }).get()).toBe("minimal")
    expect(nextRoot.classes.has(MINIMAL_MARGIN_CLASS)).toBe(true)

    setting.set("normal")
    expect(storage.values.has(LEFT_MARGIN_STORAGE_KEY)).toBe(false)
    expect(root.classes.has(MINIMAL_MARGIN_CLASS)).toBe(false)
  })

  it("uses Normal when the storage throws", () => {
    const root = fakeRoot()
    const setting = createLeftMarginSetting({
      storage: () => {
        throw new Error("blocked")
      },
      root,
    })
    expect(setting.get()).toBe("normal")
    setting.set("minimal")
    expect(setting.get()).toBe("minimal")
  })
})
