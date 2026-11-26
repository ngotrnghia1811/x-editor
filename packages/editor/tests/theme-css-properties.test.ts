import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { REQUIRED_THEME_CSS_PROPERTIES, THEME_COLOR_CSS_PROPERTIES, THEME_FONT_CSS_PROPERTIES, THEME_NAMES } from "../src/themes"

const STYLE_CSS_PATH = path.resolve(import.meta.dirname, "../src/style.css")

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

// Reads the two colour forms `style.css` uses for theme values: `#rrggbb`
// and `rgba(r, g, b, a)`. Any other form fails the test loudly, so a new
// form cannot slip past the contrast check unread.
function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value)
  if (hex) {
    return { r: Number.parseInt(hex[1] ?? "", 16), g: Number.parseInt(hex[2] ?? "", 16), b: Number.parseInt(hex[3] ?? "", 16), a: 1 }
  }
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(value)
  if (rgba) {
    return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: Number(rgba[4]) }
  }
  throw new Error(`unsupported colour value "${value}"`)
}

function compositeOver(top: Rgba, bottom: Rgba): Rgba {
  const mix = (upper: number, lower: number): number => upper * top.a + lower * (1 - top.a)
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 }
}

// WCAG 2.2 relative luminance and contrast ratio.
function relativeLuminance(color: Rgba): number {
  const channel = (value: number): number => {
    const srgb = value / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

function contrastRatio(first: Rgba, second: Rgba): number {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a)
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05)
}

// Part 3.3 of the brief (round 16, Unit C): "Add a test that asserts
// every theme in the list has every required CSS custom property
// defined... Read the real CSS file to do this, do not hard-code the
// list twice." This reads the real `style.css` text and checks each
// `[data-x-theme="X"]` selector block against
// `REQUIRED_THEME_CSS_PROPERTIES`, the one list `themes.ts` already
// exports, with no second, hand-kept copy of either list living here.
// WHY the comments go first: the header comment of `style.css` quotes the
// selector `[data-x-theme="default"]`. A plain text search found that quote
// first, and the next `{` after it opens the `:root` rule. So the checks for
// `default` read `:root` and never read the real `default` rule.
function stripCssComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "")
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

describe("every theme sets every required CSS custom property", () => {
  const css = stripCssComments(readFileSync(STYLE_CSS_PATH, "utf-8"))

  // Unit 30C: every rule of `style.css` with its list of selectors. WHY the
  // split on commas is safe here: no selector of a theme rule has a comma
  // inside parentheses.
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
    selectors: (match[1] ?? "").split(",").map((selector) => selector.trim()),
    body: match[2] ?? "",
  }))

  // The rules with `[data-x-theme="<name>"]` in their list of selectors.
  // Unit 30C splits each theme into exactly two: the font rule and the
  // colour rule.
  function readThemeRules(themeName: string) {
    const selector = `[data-x-theme="${themeName}"]`
    const found = rules.filter((rule) => rule.selectors.includes(selector))
    expect(found, `style.css must have exactly two ${selector} rules`).toHaveLength(2)
    return found
  }

  // The bodies of both rules of a theme, as one text.
  function readThemeBlock(themeName: string): string {
    return readThemeRules(themeName)
      .map((rule) => rule.body)
      .join("\n")
  }

  const declares = (body: string, property: string): number => [...body.matchAll(new RegExp(`(?:^|[\\s;{])${escapeRegExp(property)}:`, "g"))].length

  for (const themeName of THEME_NAMES) {
    it(`"${themeName}" has a font rule with only the font part and a colour rule that Page setup can apply alone`, () => {
      const [first, second] = readThemeRules(themeName)
      const fontRule = [first, second].find((rule) => rule?.selectors.length === 1)
      const colorRule = [first, second].find((rule) => rule?.selectors.length === 2)
      expect(fontRule?.selectors).toEqual([`[data-x-theme="${themeName}"]`])
      expect(colorRule?.selectors).toEqual([`[data-x-theme="${themeName}"]`, `html[data-x-colors="${themeName}"]`])
      for (const property of THEME_FONT_CSS_PROPERTIES) {
        expect(declares(fontRule?.body ?? "", property), `${themeName} font rule sets ${property} once`).toBe(1)
        expect(declares(colorRule?.body ?? "", property), `${themeName} colour rule must not set ${property}`).toBe(0)
      }
      for (const property of [...THEME_COLOR_CSS_PROPERTIES, "color-scheme"]) {
        expect(declares(colorRule?.body ?? "", property), `${themeName} colour rule sets ${property} once`).toBe(1)
        expect(declares(fontRule?.body ?? "", property), `${themeName} font rule must not set ${property}`).toBe(0)
      }
    })
  }

  for (const themeName of THEME_NAMES) {
    it(`"${themeName}" defines every required custom property`, () => {
      const block = readThemeBlock(themeName)
      for (const property of REQUIRED_THEME_CSS_PROPERTIES) {
        expect(block.includes(`${property}:`), `${themeName} is missing ${property}`).toBe(true)
      }
    })
  }

  // Round 22 (Unit 22C) adds six themes to the 8 of round 16.
  it("names 15 themes, the 14 of round 22 and Master of unit 38A", () => {
    expect(THEME_NAMES).toHaveLength(15)
    expect(THEME_NAMES[THEME_NAMES.length - 1]).toBe("master")
  })

  // Unit 38A: Master is a dark theme with the colors of the oc2 theme
  // "master (custom)". The values below are the ones that the file gives.
  it('keeps the colors of the oc2 theme "master (custom)" in the Master theme', () => {
    const block = readThemeBlock("master")
    expect(readValue(block, "--x-bg-color")).toBe("#272626")
    expect(readValue(block, "--x-text-color")).toBe("#ffffff")
    expect(readValue(block, "--x-accent-color")).toBe("#8ef0c3")
    expect(readValue(block, "color-scheme")).toBe("dark")
  })

  it("gives every theme's body font stack a distinct primary font, so switching themes changes the computed style", () => {
    const primaryFonts = THEME_NAMES.map((themeName) => {
      const block = readThemeBlock(themeName)
      const match = /--x-font-family:\s*([^,;]+),/.exec(block)
      expect(match, `${themeName} has no --x-font-family value`).not.toBeNull()
      return (match?.[1] ?? "").trim()
    })
    expect(new Set(primaryFonts).size).toBe(THEME_NAMES.length)
  })

  function readValue(block: string, property: string): string {
    const match = new RegExp(`(?:^|[\\s;{])${property}:\\s*([^;]+);`).exec(block)
    expect(match, `no ${property} value`).not.toBeNull()
    return (match?.[1] ?? "").trim()
  }

  // Round 19, V1: the chrome text must stay readable on every chrome
  // background a theme paints: the plain surface, the hover fill, and the
  // current-row fill. The fills are translucent, so each one is composited
  // over the surface first, the same way the browser draws it.
  for (const themeName of THEME_NAMES) {
    it(`"${themeName}" keeps chrome text at 4.5:1 or better on the surface, the hover fill, and the current-row fill`, () => {
      const block = readThemeBlock(themeName)
      const surface = parseColor(readValue(block, "--x-surface-color"))
      expect(surface.a, `${themeName} --x-surface-color must be opaque`).toBe(1)
      const backgrounds = {
        surface,
        hover: compositeOver(parseColor(readValue(block, "--x-chrome-hover-color")), surface),
        selected: compositeOver(parseColor(readValue(block, "--x-chrome-selected-color")), surface),
      }
      for (const textProperty of ["--x-chrome-text-color", "--x-chrome-muted-color"]) {
        const text = parseColor(readValue(block, textProperty))
        for (const [backgroundName, background] of Object.entries(backgrounds)) {
          const ratio = contrastRatio(text, background)
          expect(ratio, `${themeName} ${textProperty} on ${backgroundName} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
  }

  // The status colours colour text in the same chrome, so they get the same
  // three backgrounds as the check above. The sidebar Delete button shows
  // the danger colour on the hover fill, and it can sit on the current row.
  for (const themeName of THEME_NAMES) {
    it(`"${themeName}" keeps the danger, warning, and success text at 4.5:1 or better on the chrome backgrounds`, () => {
      const block = readThemeBlock(themeName)
      const surface = parseColor(readValue(block, "--x-surface-color"))
      const backgrounds = {
        surface,
        hover: compositeOver(parseColor(readValue(block, "--x-chrome-hover-color")), surface),
        selected: compositeOver(parseColor(readValue(block, "--x-chrome-selected-color")), surface),
      }
      for (const statusProperty of ["--x-danger-color", "--x-warning-color", "--x-success-color"]) {
        const text = parseColor(readValue(block, statusProperty))
        expect(text.a, `${themeName} ${statusProperty} must be opaque`).toBe(1)
        for (const [backgroundName, background] of Object.entries(backgrounds)) {
          const ratio = contrastRatio(text, background)
          expect(ratio, `${themeName} ${statusProperty} on ${backgroundName} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
        }
      }
    })
  }

  // Round 19, V5: `color-scheme` picks the colours of native widgets
  // (scroll bars, select menus, text fields). It must match the page, so
  // this derives the expected value from the theme's own background colour
  // instead of a second, hand-kept list of dark themes.
  for (const themeName of THEME_NAMES) {
    it(`"${themeName}" declares the color-scheme that matches its page background`, () => {
      const block = readThemeBlock(themeName)
      const background = parseColor(readValue(block, "--x-bg-color"))
      const expected = relativeLuminance(background) < 0.2 ? "dark" : "light"
      expect(readValue(block, "color-scheme")).toBe(expected)
    })
  }

  // Round 22 (Unit 22C): the document text itself. WCAG AA asks for 4.5:1
  // for body text. The two high-contrast themes promise more: WCAG AAA
  // (7:1) for the text, and 3:1 for the focus ring (the accent colour,
  // `style.css`) and for the borders, on the page and on the chrome.
  const HIGH_CONTRAST_THEMES: readonly string[] = ["high-contrast", "high-contrast-dark"]

  for (const themeName of THEME_NAMES) {
    const minimum = HIGH_CONTRAST_THEMES.includes(themeName) ? 7 : 4.5
    it(`"${themeName}" keeps the body text at ${minimum}:1 or better on the page background`, () => {
      const block = readThemeBlock(themeName)
      const background = parseColor(readValue(block, "--x-bg-color"))
      const text = parseColor(readValue(block, "--x-text-color"))
      expect(background.a, `${themeName} --x-bg-color must be opaque`).toBe(1)
      expect(text.a, `${themeName} --x-text-color must be opaque`).toBe(1)
      const ratio = contrastRatio(text, background)
      expect(ratio, `${themeName} body text is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(minimum)
    })
  }

  for (const themeName of HIGH_CONTRAST_THEMES) {
    it(`"${themeName}" keeps the focus ring and the borders at 3:1 or better on the page and the chrome`, () => {
      const block = readThemeBlock(themeName)
      const backgrounds = {
        page: parseColor(readValue(block, "--x-bg-color")),
        surface: parseColor(readValue(block, "--x-surface-color")),
      }
      for (const property of ["--x-accent-color", "--x-border-color"]) {
        const color = parseColor(readValue(block, property))
        for (const [backgroundName, background] of Object.entries(backgrounds)) {
          const ratio = contrastRatio(color, background)
          expect(ratio, `${themeName} ${property} on ${backgroundName} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3)
        }
      }
    })
  }

  it("names both high-contrast themes in THEME_NAMES", () => {
    for (const themeName of HIGH_CONTRAST_THEMES) expect(THEME_NAMES).toContain(themeName)
  })

  it("ends every font stack in a generic family, so a machine with none of the named fonts still renders text", () => {
    const genericFamilies = ["serif", "sans-serif", "monospace"]
    for (const themeName of THEME_NAMES) {
      const block = readThemeBlock(themeName)
      for (const property of ["--x-font-family", "--x-font-family-code"]) {
        const pattern = new RegExp(`${property}:\\s*([^;]+);`)
        const match = pattern.exec(block)
        expect(match, `${themeName} has no ${property} value`).not.toBeNull()
        const stack = (match?.[1] ?? "").trim()
        const lastToken = (stack.split(",").pop() ?? "").trim()
        expect(genericFamilies, `${themeName}'s ${property} ends in "${lastToken}", not a generic family`).toContain(
          lastToken,
        )
      }
    }
  })
})

// Round 21: the heading spacing of commit fa382e8, chosen by the user on
// 2026-09-24. There, every heading took the theme's line height and the
// browser default margins. Crepe's common stylesheet replaces both, so
// `style.css` must set them again, on a selector that outranks Crepe's.
describe("headings keep the spacing of commit fa382e8", () => {
  const css = stripCssComments(readFileSync(STYLE_CSS_PATH, "utf-8"))
  const prefix = "#editor-root .milkdown .ProseMirror"

  function readRuleBodies(selector: string): string {
    const matches = [...css.matchAll(new RegExp(`${escapeRegExp(selector)}\\s*\\{([^}]*)\\}`, "g"))]
    expect(matches.length, `style.css has no ${selector} rule`).toBeGreaterThan(0)
    return matches.map((match) => match[1] ?? "").join("\n")
  }

  it("gives every heading level the theme line height", () => {
    const body = readRuleBodies(`${prefix} :is(h1, h2, h3, h4, h5, h6)`)
    expect(body).toMatch(/(?:^|[\s;])line-height:\s*var\(--x-line-height\);/)
  })

  // Round 22: Crepe adds `padding: 2px 0` to every heading. Commit fa382e8
  // had none, and the user chose padding 0 on 2026-09-24.
  it("gives every heading level padding 0, not the Crepe 2px", () => {
    const body = readRuleBodies(`${prefix} :is(h1, h2, h3, h4, h5, h6)`)
    expect(body).toMatch(/(?:^|[\s;])padding:\s*0;/)
  })

  // No theme rule and no single heading rule may set the padding again.
  it("sets heading padding in no other rule", () => {
    for (const tag of ["h1", "h2", "h3", "h4", "h5", "h6"]) {
      expect(readRuleBodies(`${prefix} ${tag}`)).not.toMatch(/(?:^|[\s;])padding(?:-[a-z]+)?:/)
    }
    for (const theme of THEME_NAMES) {
      expect(readRuleBodies(`[data-x-theme="${theme}"]`)).not.toMatch(/(?:^|[\s;])padding(?:-[a-z]+)?:/)
    }
  })

  // The margins of the Chromium user agent stylesheet, in `em` of the
  // heading's own font size.
  const browserDefaultMargins = { h1: "0.67em", h2: "0.83em", h3: "1em", h4: "1.33em", h5: "1.67em", h6: "2.33em" }
  for (const [tag, margin] of Object.entries(browserDefaultMargins)) {
    it(`gives ${tag} the browser default margin of ${margin} above and below`, () => {
      const body = readRuleBodies(`${prefix} ${tag}`)
      expect(body).toMatch(new RegExp(`(?:^|[\\s;])margin-block:\\s*${escapeRegExp(margin)};`))
    })
  }
})
