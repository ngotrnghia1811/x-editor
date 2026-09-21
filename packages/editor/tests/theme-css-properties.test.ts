import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { REQUIRED_THEME_CSS_PROPERTIES, THEME_NAMES } from "../src/themes"

const STYLE_CSS_PATH = path.resolve(import.meta.dirname, "../src/style.css")

// Part 3.3 of the brief (round 16, Unit C): "Add a test that asserts
// every theme in the list has every required CSS custom property
// defined... Read the real CSS file to do this, do not hard-code the
// list twice." This reads the real `style.css` text and checks each
// `[data-x-theme="X"]` selector block against
// `REQUIRED_THEME_CSS_PROPERTIES`, the one list `themes.ts` already
// exports, with no second, hand-kept copy of either list living here.
describe("every theme sets every required CSS custom property", () => {
  const css = readFileSync(STYLE_CSS_PATH, "utf-8")

  function readThemeBlock(themeName: string): string {
    const selector = `[data-x-theme="${themeName}"]`
    const startOfSelector = css.indexOf(selector)
    expect(startOfSelector, `style.css has no ${selector} selector`).toBeGreaterThanOrEqual(0)
    const openBrace = css.indexOf("{", startOfSelector)
    const closeBrace = css.indexOf("}", openBrace)
    return css.slice(openBrace + 1, closeBrace)
  }

  for (const themeName of THEME_NAMES) {
    it(`"${themeName}" defines every required custom property`, () => {
      const block = readThemeBlock(themeName)
      for (const property of REQUIRED_THEME_CSS_PROPERTIES) {
        expect(block.includes(`${property}:`), `${themeName} is missing ${property}`).toBe(true)
      }
    })
  }

  it("names 8 themes, matching the brief's grown list", () => {
    expect(THEME_NAMES).toHaveLength(8)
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
