import { describe, expect, it } from "vitest"
import { createPageSetupSetting } from "../src/page-setup/page-setup"
import {
  clampField,
  isDefaultPageSetup,
  normalizePageSetup,
  PAGE_SETUP_CLASSES,
  PAGE_SETUP_FIELDS,
  PAGE_SETUP_STORAGE_KEY,
  pageSetupStyle,
  parseStoredPageSetup,
  serializePageSetup,
} from "../src/page-setup/page-setup-logic"

// Unit 28C: the Page setup of this machine (`page-setup/page-setup-logic.ts`
// and `page-setup.ts`).

describe("the fields", () => {
  it("has the six fields that the user named and the Marker gap of Unit 31A, with safe ranges", () => {
    expect(PAGE_SETUP_FIELDS.map((spec) => `${spec.field}:${spec.min}-${spec.max}`)).toEqual([
      "pageWidth:560-1400",
      "sideMargin:0-96",
      "fontSize:12-24",
      "lineSpacing:1-2.4",
      "paragraphSpacing:0-24",
      "letterSpacing:-0.05-0.2",
      "markerGap:0.2-1",
    ])
  })

  it("gives the Marker gap a default of 0.3em, the gap of Unit 30A, in steps of 0.05em", () => {
    const spec = PAGE_SETUP_FIELDS.find((candidate) => candidate.field === "markerGap")
    expect(spec?.fallback).toBe(0.3)
    expect(spec?.step).toBe(0.05)
    expect(spec?.format(0.45)).toBe("0.45 em")
    expect(clampField("markerGap", 0.33)).toBe(0.35)
    expect(clampField("markerGap", 0)).toBe(0.2)
    expect(clampField("markerGap", 3)).toBe(1)
    expect(pageSetupStyle({ markerGap: 0.3 })).toEqual({ properties: {}, classes: [] })
    expect(pageSetupStyle({ markerGap: 0.6 })).toEqual({ properties: { "--x-page-marker-gap": "0.6em" }, classes: ["x-page-marker-gap"] })
    expect(parseStoredPageSetup('{"markerGap":0.3}')).toEqual({})
    expect(parseStoredPageSetup('{"markerGap":"0.5"}')).toEqual({})
    expect(parseStoredPageSetup('{"markerGap":0.15}')).toEqual({ markerGap: 0.2 })
    expect(parseStoredPageSetup('{"markerGap":0.65}')).toEqual({ markerGap: 0.65 })
  })

  it("keeps a value in its range and on its step", () => {
    expect(clampField("fontSize", 40)).toBe(24)
    expect(clampField("fontSize", 3)).toBe(12)
    expect(clampField("lineSpacing", 1.234)).toBe(1.25)
    expect(clampField("pageWidth", 845)).toBe(840)
    expect(clampField("letterSpacing", 0.033)).toBe(0.03)
    expect(clampField("sideMargin", Number.NaN)).toBeNull()
  })
})

describe("the defaults", () => {
  it("sets nothing on the page for a field at its default, so the page looks as before", () => {
    const style = pageSetupStyle({ pageWidth: 840, sideMargin: 16, paragraphSpacing: 4, letterSpacing: 0, markerGap: 0.3 })
    expect(style.properties).toEqual({})
    expect(style.classes).toEqual([])
    expect(isDefaultPageSetup({ pageWidth: 840 })).toBe(true)
    expect(serializePageSetup({ sideMargin: 16 })).toBeNull()
  })

  it("sets the theme values for the font size and the line spacing, and a class for each other field", () => {
    const style = pageSetupStyle({ fontSize: 18, lineSpacing: 1.6, pageWidth: 1000, sideMargin: 40, paragraphSpacing: 10, letterSpacing: 0.02, markerGap: 0.5 })
    expect(style.properties).toEqual({
      "--x-font-size": "18px",
      "--x-line-height": "1.6",
      "--x-page-width": "1000px",
      "--x-side-margin": "40px",
      "--x-paragraph-spacing": "10px",
      "--x-letter-spacing": "0.02em",
      "--x-page-marker-gap": "0.5em",
    })
    expect([...style.classes].sort()).toEqual([...PAGE_SETUP_CLASSES].sort())
    expect(pageSetupStyle({ pageWidth: 700, fullWidth: true }).properties["--x-page-width"]).toBe("none")
  })
})

describe("the stored text", () => {
  it("reads only known numbers in range, and drops the rest", () => {
    expect(parseStoredPageSetup(null)).toEqual({})
    expect(parseStoredPageSetup("[1]")).toEqual({})
    expect(parseStoredPageSetup("{bad")).toEqual({})
    expect(parseStoredPageSetup('{"fontSize":99,"lineSpacing":"2","color":"red","fullWidth":true,"pageWidth":840}')).toEqual({ fontSize: 24, fullWidth: true })
    expect(normalizePageSetup({ fontSize: 16 })).toEqual({ fontSize: 16 })
  })
})

describe("the setting", () => {
  function fakePage() {
    const data = new Map<string, string>()
    const properties = new Map<string, string>()
    const classes = new Set<string>()
    const options = {
      storage: () => ({ getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) }),
      root: {
        classList: { toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)) },
        style: { setProperty: (name: string, value: string) => void properties.set(name, value), removeProperty: (name: string) => properties.delete(name) },
      },
    }
    return { data, properties, classes, options }
  }

  it("applies, stores, and resets the setup, and tells each listener", () => {
    const page = fakePage()
    const setting = createPageSetupSetting(page.options)
    const seen: string[] = []
    setting.subscribe((setup) => seen.push(JSON.stringify(setup)))
    setting.set({ fontSize: 20, paragraphSpacing: 8, markerGap: 0.75 })
    expect(page.properties.get("--x-font-size")).toBe("20px")
    expect(page.classes.has("x-page-paragraph-spacing")).toBe(true)
    expect(page.properties.get("--x-page-marker-gap")).toBe("0.75em")
    expect(page.data.get(PAGE_SETUP_STORAGE_KEY)).toBe('{"fontSize":20,"paragraphSpacing":8,"markerGap":0.75}')
    // A second setting reads the same machine value, as after a restart.
    const again = createPageSetupSetting(page.options)
    expect(again.get()).toEqual({ fontSize: 20, paragraphSpacing: 8, markerGap: 0.75 })
    setting.reset()
    expect(page.properties.size).toBe(0)
    expect(page.classes.size).toBe(0)
    expect(page.data.has(PAGE_SETUP_STORAGE_KEY)).toBe(false)
    expect(seen).toEqual(['{"fontSize":20,"paragraphSpacing":8,"markerGap":0.75}', "{}"])
  })

  it("keeps working with blocked storage", () => {
    const page = fakePage()
    const blocked = {
      ...page.options,
      storage: () => {
        throw new Error("blocked")
      },
    }
    const setting = createPageSetupSetting(blocked)
    expect(setting.get()).toEqual({})
    expect(() => setting.set({ fontSize: 14 })).not.toThrow()
    expect(page.properties.get("--x-font-size")).toBe("14px")
  })
})
