import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { createThemeChoiceSetting } from "../src/page-setup/theme-choice"
import {
  choiceValue,
  CODE_FONT_OPTIONS,
  CODE_FONTS,
  codeFontStack,
  COLOR_OPTIONS,
  DEFAULT_THEME_CHOICE,
  DOCUMENT_THEME_LABEL,
  DOCUMENT_THEME_VALUE,
  effectiveColors,
  isDefaultThemeChoice,
  machineColorsHint,
  normalizeThemeChoice,
  optionValue,
  parseStoredThemeChoice,
  serializeThemeChoice,
  TEXT_FONT_OPTIONS,
  TEXT_FONTS,
  textFontStack,
  THEME_CHOICE_STORAGE_KEY,
  themeChoiceStyle,
} from "../src/page-setup/theme-choice-logic"
import { THEME_NAMES } from "../src/themes"

// Unit 30C: the Color theme, the Text font, and the Code font of Page
// setup. The user chose "Machine, document fallback": a pick applies to
// every document on this machine, and "Document theme" gives the part of
// the theme of the document.

const css = readFileSync(path.resolve(import.meta.dirname, "../src/style.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "")

// The value of a property in the font rule of each theme.
function themeStacks(property: string): string[] {
  return THEME_NAMES.map((name) => {
    const rule = new RegExp(`\\[data-x-theme="${name}"\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ""
    return (new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]+);`).exec(rule)?.[1] ?? "").trim()
  })
}

describe("the curated font lists", () => {
  it("gives every text font the stack of a theme of style.css, one for each theme", () => {
    const stacks = themeStacks("--x-font-family")
    expect(stacks.every((stack) => stack.length > 0)).toBe(true)
    for (const font of TEXT_FONTS) expect(stacks, `${font.label}`).toContain(font.stack)
    for (const stack of stacks) expect(TEXT_FONTS.map((font) => font.stack)).toContain(stack)
    expect(TEXT_FONTS).toHaveLength(14)
  })

  it("gives every code font the stack of a theme of style.css, and covers the first family of every code stack of the themes", () => {
    const stacks = themeStacks("--x-font-family-code")
    for (const font of CODE_FONTS) expect(stacks, `${font.label}`).toContain(font.stack)
    const lead = (stack: string): string => (stack.split(",")[0] ?? "").trim().replace(/"/g, "")
    const leads = new Set(CODE_FONTS.map((font) => lead(font.stack)))
    for (const stack of stacks) expect(leads, stack).toContain(lead(stack))
  })

  it("ends every stack in a generic family and keeps the ids apart", () => {
    for (const font of [...TEXT_FONTS, ...CODE_FONTS]) expect(["serif", "sans-serif", "monospace"]).toContain((font.stack.split(",").pop() ?? "").trim())
    expect(new Set(TEXT_FONTS.map((font) => font.id)).size).toBe(TEXT_FONTS.length)
    expect(new Set(CODE_FONTS.map((font) => font.id)).size).toBe(CODE_FONTS.length)
  })

  it("starts each list of Settings with Document theme, then the 14 themes or the fonts", () => {
    for (const options of [COLOR_OPTIONS, TEXT_FONT_OPTIONS, CODE_FONT_OPTIONS]) expect(options[0]).toEqual({ value: DOCUMENT_THEME_VALUE, label: DOCUMENT_THEME_LABEL })
    expect(COLOR_OPTIONS.slice(1).map((option) => option.value)).toEqual([...THEME_NAMES])
    expect(TEXT_FONT_OPTIONS.slice(1).map((option) => option.stack)).toEqual(TEXT_FONTS.map((font) => font.stack))
    expect(optionValue(null)).toBe(DOCUMENT_THEME_VALUE)
    expect(choiceValue(DOCUMENT_THEME_VALUE)).toBeNull()
    expect(choiceValue("nord")).toBe("nord")
  })
})

describe("the resolution of the colours and the fonts", () => {
  it("lets the Color theme of the machine win over the theme of the document", () => {
    expect(effectiveColors("nord", { ...DEFAULT_THEME_CHOICE, colors: "sepia-paper" })).toBe("sepia-paper")
    expect(themeChoiceStyle({ ...DEFAULT_THEME_CHOICE, colors: "sepia-paper" }).colors).toBe("sepia-paper")
  })

  it("falls back to the theme of the document with Document theme", () => {
    expect(effectiveColors("nord", DEFAULT_THEME_CHOICE)).toBe("nord")
    expect(themeChoiceStyle(DEFAULT_THEME_CHOICE)).toEqual({ properties: {}, classes: [], colors: null })
    expect(isDefaultThemeChoice(DEFAULT_THEME_CHOICE)).toBe(true)
  })

  it("sets the text font and the code font of the machine, each on its own", () => {
    expect(themeChoiceStyle({ ...DEFAULT_THEME_CHOICE, textFont: "palatino" })).toEqual({ properties: { "--x-font-family": textFontStack("palatino") }, classes: [], colors: null })
    expect(themeChoiceStyle({ ...DEFAULT_THEME_CHOICE, codeFont: "ubuntu-mono" })).toEqual({
      properties: { "--x-font-family-code": codeFontStack("ubuntu-mono") },
      classes: ["x-theme-code-font"],
      colors: null,
    })
    expect(textFontStack("palatino")).toMatch(/^Palatino,/)
    expect(codeFontStack("ubuntu-mono")).toMatch(/^"Ubuntu Mono",/)
  })

  it("falls back safely from an unknown or broken stored value", () => {
    expect(parseStoredThemeChoice('{"colors":"dracula","textFont":"comic-sans","codeFont":5}')).toEqual(DEFAULT_THEME_CHOICE)
    expect(parseStoredThemeChoice('{"colors":"nord","textFont":"comic-sans"}')).toEqual({ colors: "nord", textFont: null, codeFont: null })
    expect(parseStoredThemeChoice("not json")).toEqual(DEFAULT_THEME_CHOICE)
    expect(parseStoredThemeChoice("[1,2]")).toEqual(DEFAULT_THEME_CHOICE)
    expect(parseStoredThemeChoice("null")).toEqual(DEFAULT_THEME_CHOICE)
    expect(parseStoredThemeChoice(null)).toEqual(DEFAULT_THEME_CHOICE)
    expect(normalizeThemeChoice({ colors: "constructor", textFont: "toString", codeFont: "__proto__" })).toEqual(DEFAULT_THEME_CHOICE)
    expect(textFontStack("comic-sans")).toBeNull()
    expect(codeFontStack(null)).toBeNull()
  })

  it("stores only the picked fields, and nothing for the defaults", () => {
    expect(serializeThemeChoice(DEFAULT_THEME_CHOICE)).toBeNull()
    const text = serializeThemeChoice({ colors: "nord", textFont: null, codeFont: "menlo" })
    expect(text).toBe('{"colors":"nord","codeFont":"menlo"}')
    expect(parseStoredThemeChoice(text)).toEqual({ colors: "nord", textFont: null, codeFont: "menlo" })
  })

  it("gives the toolbar a hint only while the machine sets the colours", () => {
    expect(machineColorsHint(DEFAULT_THEME_CHOICE)).toBeNull()
    expect(machineColorsHint({ ...DEFAULT_THEME_CHOICE, textFont: "georgia" })).toBeNull()
    expect(machineColorsHint({ ...DEFAULT_THEME_CHOICE, colors: "gruvbox-dark" })).toContain("Gruvbox dark")
  })
})

describe("the setting of the page", () => {
  function fakePage(stored: string | null = null, blocked = false) {
    const items = new Map<string, string>()
    if (stored !== null) items.set(THEME_CHOICE_STORAGE_KEY, stored)
    const properties = new Map<string, string>()
    const dataset: Record<string, string | undefined> = {}
    const storage = {
      getItem: (key: string) => {
        if (blocked) throw new Error("blocked")
        return items.get(key) ?? null
      },
      setItem: (key: string, value: string) => {
        if (blocked) throw new Error("blocked")
        items.set(key, value)
      },
      removeItem: (key: string) => void items.delete(key),
    }
    const classes = new Set<string>()
    const root = { dataset, classList: { toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)) }, style: { setProperty: (name: string, value: string) => void properties.set(name, value), removeProperty: (name: string) => properties.delete(name) } }
    return { items, properties, dataset, classes, setting: createThemeChoiceSetting({ storage: () => storage, root }) }
  }

  it("applies a stored choice at once, before any document opens", () => {
    const page = fakePage('{"colors":"nord","textFont":"georgia","codeFont":"consolas"}')
    expect(page.dataset["xColors"]).toBe("nord")
    expect(page.properties.get("--x-font-family")).toBe(textFontStack("georgia"))
    expect(page.properties.get("--x-font-family-code")).toBe(codeFontStack("consolas"))
    expect(page.classes.has("x-theme-code-font")).toBe(true)
  })

  it("sets nothing on the page with the defaults, so the page looks as before", () => {
    const page = fakePage()
    expect(page.dataset).toEqual({})
    expect(page.properties.size).toBe(0)
    expect(page.classes.size).toBe(0)
    expect(page.setting.isDefault()).toBe(true)
  })

  it("stores a change, tells the listeners, and takes everything away on reset", () => {
    const page = fakePage()
    const heard: string[] = []
    page.setting.subscribe((choice) => heard.push(JSON.stringify(choice)))
    page.setting.set({ colors: "solarized-dark", textFont: "verdana", codeFont: null })
    expect(page.items.get(THEME_CHOICE_STORAGE_KEY)).toBe('{"colors":"solarized-dark","textFont":"verdana"}')
    expect(page.dataset["xColors"]).toBe("solarized-dark")
    page.setting.set({ colors: "solarized-dark", textFont: "verdana", codeFont: null })
    expect(heard).toHaveLength(1)
    page.setting.reset()
    expect(page.items.has(THEME_CHOICE_STORAGE_KEY)).toBe(false)
    expect(page.dataset["xColors"]).toBeUndefined()
    expect(page.properties.size).toBe(0)
    expect(heard).toHaveLength(2)
  })

  it("keeps working with blocked storage", () => {
    const page = fakePage(null, true)
    expect(page.setting.get()).toEqual(DEFAULT_THEME_CHOICE)
    page.setting.set({ ...DEFAULT_THEME_CHOICE, textFont: "arial" })
    expect(page.properties.get("--x-font-family")).toBe(textFontStack("arial"))
  })
})
