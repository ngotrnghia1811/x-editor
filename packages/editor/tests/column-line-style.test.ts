import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { THEME_NAMES } from "../src/themes"

// Unit 37D (Q-A 26.4, "Make it darker"): the line between two columns uses
// the muted text colour of the theme, so it shows in all 15 themes. These
// tests read the real CSS files. A jsdom run would not resolve the theme
// variables, so the colour checks read the numbers of `style.css`.

const SRC = path.resolve(import.meta.dirname, "../src")
const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "")
const read = (...parts: string[]): string => stripComments(readFileSync(path.join(SRC, ...parts), "utf-8"))

// The body of the first rule whose selector list contains `selector` exactly.
function ruleBody(css: string, selector: string): string {
  for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selectors = (match[1] ?? "").split(",").map((entry) => entry.trim().replace(/\s+/g, " "))
    if (selectors.includes(selector)) return match[2] ?? ""
  }
  throw new Error(`no rule for ${selector}`)
}

const GAP_LINE = "#editor-root .ProseMirror .x-column-gap::before"
const GAP_LINE_HOVER = "#editor-root .ProseMirror .x-column-gap:hover::before"

describe("the line between two columns in the editor (columns.css)", () => {
  const css = read("columns", "columns.css")

  it("is 1 px and takes the muted text colour of the theme, not the border colour", () => {
    const body = ruleBody(css, GAP_LINE)
    expect(body).toMatch(/border-left:\s*1px solid var\(--x-chrome-muted-color,\s*#666666\)/)
    expect(body).not.toContain("--x-border-color")
  })

  it("keeps the other rules of the line: no pointer event, the middle of the gap, the full height", () => {
    const body = ruleBody(css, GAP_LINE)
    expect(body).toContain("pointer-events: none")
    expect(body).toContain("left: 50%")
    expect(body).toContain("top: 0")
    expect(body).toContain("bottom: 0")
  })

  it("gets stronger on hover and in a drag: the muted colour moves toward the text colour", () => {
    const body = ruleBody(css, GAP_LINE_HOVER)
    expect(body).toMatch(/border-left-color:\s*color-mix\(in srgb,\s*var\(--x-chrome-muted-color,\s*#666666\)\s*\d+%,\s*var\(--x-text-color,\s*#1a1a1a\)\)/)
    expect(body).not.toContain("--x-border-color")
  })

  it("has a mid-grey line in a print, and it is darker than the light line of unit 37C", () => {
    // WHY a slice and a pattern: a rule inside `@media print` is nested, so the flat reader of `ruleBody` cannot see it.
    const print = css.slice(css.indexOf("@media print"))
    const body = /\.x-column-gap::before\s*\{([^}]*)\}/.exec(print)?.[1] ?? ""
    const grey = /border-left-color:\s*#([0-9a-f]{6})\s*!important/i.exec(body)
    expect(grey, "print rule sets a hex colour with !important").not.toBeNull()
    const channel = Number.parseInt((grey?.[1] ?? "").slice(0, 2), 16)
    expect(channel).toBeLessThan(0xcc)
    expect(channel).toBeGreaterThanOrEqual(0x66)
  })

  it("is hidden while the columns stack, as before", () => {
    expect(ruleBody(css, "#editor-root .ProseMirror.x-columns-narrow .x-column-gap")).toContain("display: none")
  })
})

describe("the line between two columns in the Web view (web-page.css)", () => {
  const css = read("web-view", "web-page.css")

  it("takes the muted text colour of the theme beside a column", () => {
    const body = ruleBody(css, ".x-web-page .x-web-column + .x-web-column")
    expect(body).toMatch(/border-left:\s*1px solid var\(--x-chrome-muted-color,\s*#666666\)/)
    expect(body).not.toContain("--x-border-color")
  })

  it("takes the same colour between two stacked columns", () => {
    const stacked = /@container \(max-width: 600px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ""
    expect(stacked).toMatch(/border-top:\s*1px solid var\(--x-chrome-muted-color,\s*#666666\)/)
    expect(stacked).not.toContain("--x-border-color")
  })
})

// WCAG 2.2 relative luminance of `#rrggbb`.
function luminance(hex: string): number {
  const value = /^#([0-9a-f]{6})$/i.exec(hex)?.[1]
  if (!value) throw new Error(`not a #rrggbb colour: ${hex}`)
  const channel = (offset: number): number => {
    const srgb = Number.parseInt(value.slice(offset, offset + 2), 16) / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

function contrast(first: string, second: string): number {
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05)
}

describe("the muted text colour as a line colour in all 15 themes (style.css)", () => {
  const css = read("style.css")

  function colour(theme: string, property: string): string {
    // The colour rule of a theme lists `html[data-x-colors="<theme>"]` (unit 30C).
    const colourRule = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((match) => (match[1] ?? "").includes(`html[data-x-colors="${theme}"]`))
    const found = new RegExp(`${property}:\\s*(#[0-9a-fA-F]{6})`).exec(colourRule?.[2] ?? "")
    if (!found?.[1]) throw new Error(`${theme} has no ${property}`)
    return found[1]
  }

  for (const theme of THEME_NAMES) {
    it(`"${theme}": the line is at least 4.5:1 on the page and darker than the border colour was`, () => {
      const page = colour(theme, "--x-bg-color")
      const muted = colour(theme, "--x-chrome-muted-color")
      const border = colour(theme, "--x-border-color")
      const mutedRatio = contrast(muted, page)
      const borderRatio = contrast(border, page)
      expect(mutedRatio, `${theme} muted on page is ${mutedRatio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      expect(mutedRatio, `${theme} muted ${mutedRatio.toFixed(2)}:1 against border ${borderRatio.toFixed(2)}:1`).toBeGreaterThan(borderRatio)
    })
  }
})
