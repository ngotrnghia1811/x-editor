import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Unit 38F (Q-A 34.4): the rules of the fold icon, the icon rail and the
// version text, read from the real CSS and source files. Each rule has a
// match that fails when the rule goes away.

const SRC = path.resolve(import.meta.dirname, "../src")
const strip = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "")
const read = (file: string): string => readFileSync(path.join(SRC, file), "utf-8")
const sidebarCss = strip(read("sidebar/sidebar.css"))
const sidebarTs = read("sidebar/sidebar.ts")
const printCss = strip(read("print/print.css"))
const connectionCss = strip(read("collab/connection-panel.css"))
const connectionTs = read("collab/connection-panel.ts")

function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  if (!match) throw new Error(`no CSS rule for ${selector}`)
  return match[1] ?? ""
}

describe("the fold icon replaces the chevron", () => {
  it("has no chevron element or style in the sidebar", () => {
    expect(sidebarTs).not.toContain("x-sidebar-section-chevron")
    expect(sidebarCss).not.toContain("x-sidebar-section-chevron")
    expect(sidebarTs).not.toMatch(/\\u25b8|\\u25be|▸|▾/)
  })

  it("keeps the header a button with aria-expanded", () => {
    expect(sidebarTs).toMatch(/aria-expanded/)
    expect(sidebarTs).toMatch(/sectionIcon\(section\.kind, isCollapsed\)/)
  })

  it("puts the guide line of the rows under the middle of the header icon", () => {
    // The header icon box is 1rem wide and starts at 0.75rem, so its middle is
    // at 1.25rem. The indent is 1.25rem wide and its guide line sits at its end.
    expect(rule(sidebarCss, ".x-sidebar-item-indent")).toContain("width: 1.25rem")
    expect(rule(sidebarCss, ".x-sidebar-item-indent")).toContain("calc(1.25rem - 8px)")
  })
})

describe("the icon rail", () => {
  it("is 44 px wide when the sidebar is closed", () => {
    expect(rule(sidebarCss, ".x-sidebar.is-collapsed")).toMatch(/width:\s*44px/)
  })

  it("shows only when the sidebar is closed", () => {
    expect(rule(sidebarCss, ".x-sidebar-rail")).toContain("display: none")
    expect(rule(sidebarCss, ".x-sidebar.is-collapsed .x-sidebar-rail")).toContain("display: flex")
  })

  it("scrolls when the files do not fit", () => {
    expect(rule(sidebarCss, ".x-sidebar.is-collapsed .x-sidebar-rail")).toMatch(/overflow-y:\s*auto/)
  })

  it("never prints", () => {
    // The rail is a child of `#sidebar-root`, which the print sheet hides with
    // the other chrome.
    expect(printCss).toMatch(/#sidebar-root,[^{]*\{[^}]*display:\s*none/)
    expect(sidebarTs).toMatch(/root\.append\(header, rail,/)
  })

  it("gives each button a title and a name, and marks the open file", () => {
    expect(sidebarTs).toMatch(/button\.title = /)
    expect(sidebarTs).toMatch(/setAttribute\("aria-label"/)
    expect(sidebarTs).toMatch(/aria-current/)
  })
})

describe("the version text", () => {
  it("sits next to the connection button, not inside it", () => {
    expect(connectionTs).toMatch(/root\.append\(toggleButton, versionElement, stateElement\)/)
    expect(connectionTs).not.toMatch(/toggleButton\.append\([^)]*versionElement/)
  })

  it("is small and grey", () => {
    expect(rule(connectionCss, ".x-connection-version")).toMatch(/font-size:\s*\.7rem|font-size:\s*0\.7rem/)
    expect(rule(connectionCss, ".x-connection-version")).toContain("--x-chrome-muted-color")
  })
})
