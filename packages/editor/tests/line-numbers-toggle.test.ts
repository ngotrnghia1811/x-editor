import { describe, expect, it } from "vitest"
import { createLineNumbersToggle, LINE_NUMBERS_CLASS } from "../src/line-numbers/line-numbers"
import { LINE_NUMBERS_STORAGE_KEY } from "../src/line-numbers/line-numbers-logic"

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

describe("line numbers toggle", () => {
  it("starts off with nothing stored, and writes nothing until the user toggles", () => {
    const storage = fakeStorage()
    const root = fakeRoot()
    const toggle = createLineNumbersToggle({ storage: () => storage, root })
    expect(toggle.isOn()).toBe(false)
    expect(root.classes.has(LINE_NUMBERS_CLASS)).toBe(false)
    expect(storage.values.size).toBe(0)
  })

  it("stores the state under x-editor.line-numbers and reads it back on the next page load", () => {
    const storage = fakeStorage()
    const first = createLineNumbersToggle({ storage: () => storage, root: fakeRoot() })
    first.toggle()
    expect(LINE_NUMBERS_STORAGE_KEY).toBe("x-editor.line-numbers")
    expect(storage.values.get(LINE_NUMBERS_STORAGE_KEY)).toBe("1")

    const root = fakeRoot()
    const second = createLineNumbersToggle({ storage: () => storage, root })
    expect(second.isOn()).toBe(true)
    expect(root.classes.has(LINE_NUMBERS_CLASS)).toBe(true)

    second.toggle()
    expect(storage.values.has(LINE_NUMBERS_STORAGE_KEY)).toBe(false)
    expect(root.classes.has(LINE_NUMBERS_CLASS)).toBe(false)
  })

  it("tells each subscriber the new state, and stops after unsubscribe", () => {
    const toggle = createLineNumbersToggle({ storage: () => fakeStorage(), root: fakeRoot() })
    const seen: boolean[] = []
    const unsubscribe = toggle.subscribe((on) => seen.push(on))
    toggle.toggle()
    toggle.setOn(false)
    unsubscribe()
    toggle.toggle()
    expect(seen).toEqual([true, false])
  })

  it("keeps working, off by default, when the storage throws", () => {
    const throwing = () => {
      throw new Error("SecurityError: storage is blocked")
    }
    const toggle = createLineNumbersToggle({ storage: throwing, root: fakeRoot() })
    expect(toggle.isOn()).toBe(false)
    expect(() => toggle.toggle()).not.toThrow()
    expect(toggle.isOn()).toBe(true)
  })
})
