import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { COLOR_NAMES } from "../src/markdown/color-logic"
import { THEME_NAMES } from "../src/themes"

// Unit 30D: the 9 colours of colored text and colored background must read
// on all 15 themes and on paper. This reads the real `markdown/colors.css`,
// the colour rule of each theme in `style.css`, and `print/print.css`, and
// measures the WCAG 2.2 contrast ratio of:
// - each text shade on the page background of each theme,
// - the default text of each theme on each background tint over its page.

const SRC = path.resolve(import.meta.dirname, "../src")
const strip = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "")
const colorsCss = strip(readFileSync(path.join(SRC, "markdown/colors.css"), "utf-8"))
const styleCss = strip(readFileSync(path.join(SRC, "style.css"), "utf-8"))
const printCss = strip(readFileSync(path.join(SRC, "print/print.css"), "utf-8"))

type Rgb = [number, number, number]

function hex(value: string): Rgb {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim())
  if (!match) throw new Error(`not a #rrggbb colour: "${value}"`)
  return [Number.parseInt(match[1] ?? "", 16), Number.parseInt(match[2] ?? "", 16), Number.parseInt(match[3] ?? "", 16)]
}

function luminance(color: Rgb): number {
  const channel = (value: number): number => {
    const srgb = value / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
}

function contrast(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05)
}

const over = (top: Rgb, alpha: number, bottom: Rgb): Rgb => [0, 1, 2].map((index) => (top[index] ?? 0) * alpha + (bottom[index] ?? 0) * (1 - alpha)) as Rgb

// The first `:root` rule of colors.css.
const rootRule = /:root\s*\{([^}]*)\}/.exec(colorsCss)?.[1] ?? ""

function textShades(name: string): { light: Rgb; dark: Rgb } {
  const match = new RegExp(`--x-color-text-${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\);`, "i").exec(rootRule)
  if (!match) throw new Error(`no light-dark() text shade for ${name}`)
  return { light: hex(match[1] ?? ""), dark: hex(match[2] ?? "") }
}

function tintSource(name: string): Rgb {
  const match = new RegExp(`--x-color-bg-${name}:\\s*rgb\\((\\d+) (\\d+) (\\d+) / var\\(--x-color-tint\\)\\);`).exec(rootRule)
  if (!match) throw new Error(`no tint for ${name}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function colourRule(themeName: string): string {
  const rule = new RegExp(`\\[data-x-theme="${themeName}"\\],\\s*html\\[data-x-colors="${themeName}"\\]\\s*\\{([^}]*)\\}`).exec(styleCss)
  if (!rule) throw new Error(`no colour rule for ${themeName}`)
  return rule[1] ?? ""
}

function value(body: string, property: string): string {
  const match = new RegExp(`${property}:\\s*([^;!]+)`).exec(body)
  if (!match) throw new Error(`no ${property}`)
  return (match[1] ?? "").trim()
}

interface Page {
  name: string
  scheme: "light" | "dark"
  text: Rgb
  background: Rgb
  tint: number
}

const pages: Page[] = THEME_NAMES.map((themeName) => {
  const body = colourRule(themeName)
  return {
    name: themeName,
    scheme: value(body, "color-scheme") === "dark" ? "dark" : "light",
    text: hex(value(body, "--x-text-color")),
    background: hex(value(body, "--x-bg-color")),
    tint: Number(value(body, "--x-color-tint")),
  }
})

// Paper: the print stylesheet sets dark text on white, a light
// `color-scheme`, and its own tint.
const printRule = /html,\s*html\[data-x-theme\]\s*\{([^}]*)\}/.exec(printCss)?.[1] ?? ""
pages.push({ name: "print", scheme: "light", text: hex(value(printRule, "--x-text-color")), background: hex(value(printRule, "--x-bg-color")), tint: Number(value(printRule, "--x-color-tint")) })

const MINIMUM = 4.5

describe("the contrast of the colored text and the colored backgrounds (unit 30D)", () => {
  it("reads every page: 15 themes and the paper, each with a tint between 0 and 1", () => {
    expect(pages).toHaveLength(THEME_NAMES.length + 1)
    expect(THEME_NAMES).toHaveLength(15)
    for (const page of pages) expect(page.tint, page.name).toBeGreaterThan(0)
    for (const page of pages) expect(page.tint, page.name).toBeLessThan(1)
    expect(value(printRule, "color-scheme")).toBe("light")
  })

  const textRatios: Array<{ page: string; name: string; ratio: number }> = []
  const tintRatios: Array<{ page: string; name: string; ratio: number }> = []
  for (const page of pages) {
    for (const name of COLOR_NAMES) {
      const shade = textShades(name)[page.scheme]
      textRatios.push({ page: page.name, name, ratio: contrast(shade, page.background) })
      tintRatios.push({ page: page.name, name, ratio: contrast(page.text, over(tintSource(name), page.tint, page.background)) })
    }
  }

  it(`keeps each text shade at ${MINIMUM}:1 or better on the page of each theme and on paper`, () => {
    const low = textRatios.filter((entry) => entry.ratio < MINIMUM).map((entry) => `${entry.page} ${entry.name} ${entry.ratio.toFixed(2)}`)
    expect(low).toEqual([])
  })

  it(`keeps the default text of each theme at ${MINIMUM}:1 or better on each background tint`, () => {
    const low = tintRatios.filter((entry) => entry.ratio < MINIMUM).map((entry) => `${entry.page} ${entry.name} ${entry.ratio.toFixed(2)}`)
    expect(low).toEqual([])
  })

  it("reports the lowest ratios", () => {
    const lowest = (entries: typeof textRatios) => entries.reduce((low, entry) => (entry.ratio < low.ratio ? entry : low))
    const text = lowest(textRatios)
    const tint = lowest(tintRatios)
    console.log(`Lowest text shade on its page: ${text.ratio.toFixed(2)}:1 (${text.name} on ${text.page}). Lowest default text on a tint: ${tint.ratio.toFixed(2)}:1 (${tint.name} on ${tint.page}).`)
    expect(text.ratio).toBeGreaterThanOrEqual(MINIMUM)
    expect(tint.ratio).toBeGreaterThanOrEqual(MINIMUM)
  })

  // Unit 32A: a toggle with a background colour draws the same tint as a
  // span (`[data-background-color]`). Its box holds the default text, so
  // the ratio is the one of the tints above. A box in a box, or a coloured
  // span on a coloured toggle, would stack two tints over the page. So the
  // inner one is a solid colour (the tint over the page), and covers the
  // outer one.
  it("shows a box inside a coloured toggle as a solid colour, the tint over the page, so the tints do not stack", () => {
    for (const name of COLOR_NAMES) {
      const [red, green, blue] = tintSource(name)
      expect(colorsCss).toContain(
        `.x-toggle[data-background-color] :is(.x-toggle, .x-background-color)[data-background-color="${name}"] { background-color: color-mix(in srgb, rgb(${red} ${green} ${blue}) calc(var(--x-color-tint) * 100%), var(--x-bg-color, #ffffff)); }`,
      )
    }
  })

  it("reports the lowest ratio of the default text on a toggle box, alone and inside another box", () => {
    // Without the rule above, two tints over the page.
    const stacked: Array<{ page: string; outer: string; inner: string; ratio: number }> = []
    for (const page of pages) {
      for (const outer of COLOR_NAMES) {
        for (const inner of COLOR_NAMES) {
          const box = over(tintSource(outer), page.tint, page.background)
          stacked.push({ page: page.name, outer, inner, ratio: contrast(page.text, over(tintSource(inner), page.tint, box)) })
        }
      }
    }
    const worst = stacked.reduce((lowest, entry) => (entry.ratio < lowest.ratio ? entry : lowest))
    // With the rule: the inner box is the tint over the page, whatever is under it.
    const single = tintRatios.reduce((lowest, entry) => (entry.ratio < lowest.ratio ? entry : lowest))
    console.log(
      `Lowest default text on a toggle box, alone or inside another box (solid): ${single.ratio.toFixed(2)}:1 (${single.name} on ${single.page}). Two tints stacked would give ${worst.ratio.toFixed(2)}:1 (${worst.inner} over ${worst.outer} on ${worst.page}).`,
    )
    expect(single.ratio).toBeGreaterThanOrEqual(MINIMUM)
    expect(worst.ratio).toBeLessThan(MINIMUM)
  })

  it("has a rule for each name of each kind, and a light fallback with no light-dark()", () => {
    for (const name of COLOR_NAMES) {
      expect(colorsCss).toContain(`[data-text-color="${name}"] { color: var(--x-color-text-${name}); }`)
      expect(colorsCss).toContain(`[data-background-color="${name}"] { background-color: var(--x-color-bg-${name}); }`)
      expect(colorsCss).toMatch(new RegExp(`@supports not[\\s\\S]*--x-color-text-${name}: ${"#[0-9a-f]{6}"}`))
    }
  })
})
