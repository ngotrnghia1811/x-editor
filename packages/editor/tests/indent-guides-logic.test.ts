import { describe, expect, it } from "vitest"
import { createIndentGuidesSetting, GUIDES_LISTS_CLASS, GUIDES_ON_CLASS } from "../src/indent-guides/indent-guides"
import {
  DEFAULT_INDENT_GUIDES,
  guideColumns,
  INDENT_GUIDES_STORAGE_KEY,
  parseStoredIndentGuides,
  serializeIndentGuides,
} from "../src/indent-guides/indent-guides-logic"

// Unit 28C: the indent guides (`indent-guides/indent-guides-logic.ts` and
// `indent-guides.ts`).

describe("guideColumns", () => {
  it("puts a guide at every step of spaces of the indentation, from column 0", () => {
    expect(guideColumns("text", 4)).toEqual([])
    expect(guideColumns("  - item", 4)).toEqual([0])
    expect(guideColumns("    code", 4)).toEqual([0])
    expect(guideColumns("        deep", 4)).toEqual([0, 4])
    expect(guideColumns("        deep", 2)).toEqual([0, 2, 4, 6])
    expect(guideColumns("      x", 3)).toEqual([0, 3])
  })

  it("counts a tab as 4 columns, and gives no guide to a line of white space only", () => {
    expect(guideColumns("\t\tx", 4)).toEqual([0, 1])
    expect(guideColumns("\t\tx", 8)).toEqual([0])
    expect(guideColumns("  \tx", 2)).toEqual([0, 2])
    expect(guideColumns("        ", 4)).toEqual([])
    expect(guideColumns("", 4)).toEqual([])
  })
})

describe("the stored options", () => {
  it("has the defaults that the user chose: on, a step of 4 spaces, and the nested lists on", () => {
    expect(DEFAULT_INDENT_GUIDES).toEqual({ on: true, step: 4, lists: true })
    expect(serializeIndentGuides(DEFAULT_INDENT_GUIDES)).toBeNull()
  })

  it("reads only known values, and the defaults for the rest", () => {
    expect(parseStoredIndentGuides(null)).toEqual(DEFAULT_INDENT_GUIDES)
    expect(parseStoredIndentGuides("nope")).toEqual(DEFAULT_INDENT_GUIDES)
    expect(parseStoredIndentGuides('{"on":false,"step":5,"lists":"no"}')).toEqual({ on: false, step: 4, lists: true })
    expect(parseStoredIndentGuides('{"step":2,"lists":false}')).toEqual({ on: true, step: 2, lists: false })
  })
})

describe("the setting", () => {
  it("puts the classes on the page, stores a change, and resets", () => {
    const data = new Map<string, string>()
    const classes = new Set<string>()
    const options = {
      storage: () => ({ getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) }),
      root: { classList: { toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)) } },
    }
    const setting = createIndentGuidesSetting(options)
    expect([...classes].sort()).toEqual([GUIDES_ON_CLASS, GUIDES_LISTS_CLASS].sort())
    const seen: boolean[] = []
    setting.subscribe((value) => seen.push(value.lists))
    setting.set({ on: true, step: 2, lists: false })
    expect([...classes]).toEqual([GUIDES_ON_CLASS])
    expect(data.get(INDENT_GUIDES_STORAGE_KEY)).toBe('{"on":true,"step":2,"lists":false}')
    expect(createIndentGuidesSetting(options).get()).toEqual({ on: true, step: 2, lists: false })
    setting.set({ on: false, step: 2, lists: true })
    expect(classes.size).toBe(0)
    setting.reset()
    expect(setting.isDefault()).toBe(true)
    expect(data.has(INDENT_GUIDES_STORAGE_KEY)).toBe(false)
    expect(seen).toEqual([false, true, true])
  })
})
