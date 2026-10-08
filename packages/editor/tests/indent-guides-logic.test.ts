import { describe, expect, it } from "vitest"
import { createIndentGuidesSetting, GUIDES_LISTS_CLASS, GUIDES_ON_CLASS } from "../src/indent-guides/indent-guides"
import {
  dashPattern,
  DEFAULT_INDENT_GUIDES,
  guideColumns,
  guideStyleSheet,
  guideUnit,
  INDENT_GUIDES_STORAGE_KEY,
  indentGuidesStyle,
  normalizeIndentGuides,
  parseStoredIndentGuides,
  rulerBackground,
  serializeIndentGuides,
  type IndentGuides,
} from "../src/indent-guides/indent-guides-logic"

// Unit 28C: the indent guides (`indent-guides/indent-guides-logic.ts` and
// `indent-guides.ts`). Unit 30A: the options of the guides.

const guides = (patch: Partial<IndentGuides>): IndentGuides => ({ ...DEFAULT_INDENT_GUIDES, ...patch })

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

  it("keeps at most `max` guides, from the left", () => {
    expect(guideColumns("        deep", 2, 4, 3)).toEqual([0, 2, 4])
    expect(guideColumns("        deep", 2, 4, 1)).toEqual([0])
    expect(guideColumns("        deep", 2, 4, 10)).toEqual([0, 2, 4, 6])
    expect(guideColumns("        deep", 2, 4, null)).toEqual([0, 2, 4, 6])
  })
})

describe("the stored options", () => {
  it("has the defaults that the user chose", () => {
    expect(DEFAULT_INDENT_GUIDES).toEqual({ on: true, step: 4, lists: true, mode: "markers", color: null, opacity: 24, max: null, width: 1, style: "solid" })
    expect(serializeIndentGuides(DEFAULT_INDENT_GUIDES)).toBeNull()
  })

  it("reads only known values, and the defaults for the rest", () => {
    expect(parseStoredIndentGuides(null)).toEqual(DEFAULT_INDENT_GUIDES)
    expect(parseStoredIndentGuides("nope")).toEqual(DEFAULT_INDENT_GUIDES)
    expect(parseStoredIndentGuides('{"on":false,"step":5,"lists":"no"}')).toEqual(guides({ on: false }))
    expect(parseStoredIndentGuides('{"mode":"wavy","color":"red","opacity":"x","max":11,"width":4,"style":"double"}')).toEqual(DEFAULT_INDENT_GUIDES)
  })

  it("keeps a stored text of Unit 28C working, with the new options at their defaults", () => {
    expect(parseStoredIndentGuides('{"step":2,"lists":false}')).toEqual(guides({ step: 2, lists: false }))
    expect(parseStoredIndentGuides('{"on":true,"step":8,"lists":true}')).toEqual(guides({ step: 8 }))
    expect(serializeIndentGuides(guides({ step: 2, lists: false }))).toBe('{"on":true,"step":2,"lists":false}')
  })

  it("reads and writes each new option, and only the ones that differ from their default", () => {
    const value = guides({ mode: "grid", color: "#AA3300", opacity: 51, max: 3, width: 2, style: "dashed" })
    const normal = normalizeIndentGuides(value)
    expect(normal).toEqual(guides({ mode: "grid", color: "#aa3300", opacity: 52, max: 3, width: 2, style: "dashed" }))
    const text = serializeIndentGuides(normal)
    expect(text).toBe('{"on":true,"step":4,"lists":true,"mode":"grid","color":"#aa3300","opacity":52,"max":3,"width":2,"style":"dashed"}')
    expect(parseStoredIndentGuides(text)).toEqual(normal)
    expect(serializeIndentGuides(guides({ style: "dotted" }))).toBe('{"on":true,"step":4,"lists":true,"style":"dotted"}')
    expect(normalizeIndentGuides({ opacity: -5 }).opacity).toBe(0)
    expect(normalizeIndentGuides({ opacity: 140 }).opacity).toBe(100)
  })
})

describe("the grid and the rulers", () => {
  it("makes one step as wide as `step` spaces of the text font", () => {
    expect(guideUnit(4, 4.19)).toBe(16.76)
    expect(guideUnit(2, 4.4)).toBe(8.8)
    expect(guideUnit(8, 9.6)).toBe(76.8)
  })

  it("gives the dashes of each line style", () => {
    expect(dashPattern("dashed", 1)).toEqual({ dash: 4, period: 7 })
    expect(dashPattern("dashed", 3)).toEqual({ dash: 12, period: 21 })
    expect(dashPattern("dotted", 2)).toEqual({ dash: 2, period: 4 })
    expect(dashPattern("solid", 2).dash).toBe(dashPattern("solid", 2).period)
  })

  it("draws one ruler at each step from the left: all of them, or `count` of them", () => {
    const all = rulerBackground(null, "4ch", 1, "solid")
    expect(all["background-repeat"]).toBe("repeat")
    expect(all["background-size"]).toBe("4ch 16px")
    expect(all["background-image"]).toBe("conic-gradient(from 270deg at 1px 16px, var(--x-indent-guide-color) 90deg, transparent 0)")
    const three = rulerBackground(3, "var(--x-guide-unit, 1.5em)", 2, "dotted")
    expect(three["background-image"].split("conic-gradient").length - 1).toBe(3)
    expect(three["background-image"]).toContain("at 2px 2px")
    expect(three["background-position"]).toBe("0 0, calc(var(--x-guide-unit, 1.5em) * 1) 0, calc(var(--x-guide-unit, 1.5em) * 2) 0")
    expect(three["background-repeat"]).toBe("repeat-y, repeat-y, repeat-y")
    expect(three["background-size"]).toBe("var(--x-guide-unit, 1.5em) 4px")
  })

  // Unit 30B: a ruler at the text edge touched the first letter of each
  // paragraph.
  it("moves every ruler left by a shift, so each one sits in the space before its step", () => {
    expect(rulerBackground(null, "4ch", 1, "solid", "0.5ch")["background-position"]).toBe("calc(-1 * 0.5ch) 0")
    expect(rulerBackground(2, "4ch", 1, "solid", "0.5ch")["background-position"]).toBe("calc(-1 * 0.5ch) 0, calc(4ch * 1 - 0.5ch) 0")
  })
})

describe("the style of the page", () => {
  it("sets nothing new at the defaults", () => {
    expect(indentGuidesStyle(DEFAULT_INDENT_GUIDES, null)).toEqual({ properties: {}, classes: [GUIDES_ON_CLASS, GUIDES_LISTS_CLASS] })
    expect(indentGuidesStyle(DEFAULT_INDENT_GUIDES, 16.76)).toEqual({ properties: {}, classes: [GUIDES_ON_CLASS, GUIDES_LISTS_CLASS] })
    expect(guideStyleSheet(DEFAULT_INDENT_GUIDES)).toBe("")
  })

  it("sets a property for each option that differs from its default", () => {
    const style = indentGuidesStyle(guides({ mode: "grid", color: "#aa3300", opacity: 50, width: 3, style: "dotted" }), 16.76)
    expect(style.properties).toEqual({
      "--x-indent-guide-base": "#aa3300",
      "--x-indent-guide-opacity": "50%",
      "--x-indent-guide-width": "3px",
      "--x-indent-guide-style": "dotted",
      "--x-guide-unit": "16.76px",
    })
    expect(style.classes).toEqual(["x-indent-guides", "x-indent-guides-lists", "x-guides-grid", "x-guides-dotted"])
  })

  it("draws no list guides with the page rulers, and nothing while the guides are off", () => {
    expect(indentGuidesStyle(guides({ mode: "rulers" }), null).classes).toEqual(["x-indent-guides", "x-guides-rulers"])
    expect(indentGuidesStyle(guides({ on: false, mode: "rulers", style: "dashed" }), 16).classes).toEqual([])
    expect(guideStyleSheet(guides({ on: false, mode: "rulers", max: 2 }))).toBe("")
  })

  it("hides the rich editor guides after the most lines, and draws the rulers for the screen", () => {
    const two = guideStyleSheet(guides({ max: 2 }))
    expect(two.startsWith("@media screen {")).toBe(true)
    expect(two.match(/:is\(\.content-dom > ul, \.content-dom > ol, \.x-toggle\)/g)?.length).toBe(4)
    expect(two).toContain("display: none !important")
    const rulers = guideStyleSheet(guides({ mode: "rulers", step: 2, max: 4, width: 3 }))
    expect(rulers).toContain("html.x-guides-rulers .cm-line {")
    expect(rulers).toContain("calc(2ch * 3 - 0.5ch) 0")
    expect(rulers).toContain("left: calc(var(--x-text-inset, 5.5rem) - 1.5px - var(--x-marker-gap, 0.3em) / 2);")
    expect(rulers).not.toContain("!important")
  })
})

describe("the setting", () => {
  function fakePage() {
    const data = new Map<string, string>()
    const classes = new Set<string>()
    const properties = new Map<string, string>()
    const sheets: string[] = []
    const measures = { started: 0, stopped: 0, report: (_width: number) => undefined as void }
    const options = {
      storage: () => ({ getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) }),
      root: {
        classList: { toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)) },
        style: { setProperty: (name: string, value: string) => void properties.set(name, value), removeProperty: (name: string) => properties.delete(name) },
      },
      styleSheet: (text: string) => void sheets.push(text),
      measureSpace: (report: (width: number) => void) => {
        measures.started += 1
        measures.report = report
        report(4.19)
        return () => void (measures.stopped += 1)
      },
    }
    return { data, classes, properties, sheets, measures, options }
  }

  it("puts the classes on the page, stores a change, and resets", () => {
    const page = fakePage()
    const setting = createIndentGuidesSetting(page.options)
    expect([...page.classes].sort()).toEqual([GUIDES_ON_CLASS, GUIDES_LISTS_CLASS].sort())
    expect(page.properties.size).toBe(0)
    expect(page.sheets.every((text) => text === "")).toBe(true)
    const seen: boolean[] = []
    setting.subscribe((value) => seen.push(value.lists))
    setting.set(guides({ step: 2, lists: false }))
    expect([...page.classes]).toEqual([GUIDES_ON_CLASS])
    expect(page.data.get(INDENT_GUIDES_STORAGE_KEY)).toBe('{"on":true,"step":2,"lists":false}')
    expect(createIndentGuidesSetting(page.options).get()).toEqual(guides({ step: 2, lists: false }))
    setting.set(guides({ on: false, step: 2 }))
    expect(page.classes.size).toBe(0)
    setting.reset()
    expect(setting.isDefault()).toBe(true)
    expect(page.data.has(INDENT_GUIDES_STORAGE_KEY)).toBe(false)
    expect(seen).toEqual([false, true, true])
  })

  it("measures one space only in the two grid modes, and follows a new measure", () => {
    const page = fakePage()
    const setting = createIndentGuidesSetting(page.options)
    expect(page.measures.started).toBe(0)
    setting.set(guides({ mode: "grid" }))
    expect(page.measures.started).toBe(1)
    expect(page.properties.get("--x-guide-unit")).toBe("16.76px")
    page.measures.report(5)
    expect(page.properties.get("--x-guide-unit")).toBe("20px")
    setting.set(guides({ mode: "rulers", step: 8, max: 2 }))
    expect(page.measures.started).toBe(1)
    expect(page.properties.get("--x-guide-unit")).toBe("40px")
    expect(page.sheets.at(-1)).toContain("x-guides-rulers")
    setting.reset()
    expect(page.measures.stopped).toBe(1)
    expect(page.properties.size).toBe(0)
    expect(page.sheets.at(-1)).toBe("")
  })
})
