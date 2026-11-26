import type { Ctx } from "@milkdown/kit/ctx"
import { describe, expect, it } from "vitest"
import type { OutlineEntry } from "../src/outline/outline-logic"
import type { OutlinePanel } from "../src/outline/outline-panel"
import { createGatedOutline, createGatedThemeDisplay } from "../src/split/pane-gates"
import { createThemeDisplay } from "../src/theme-picker/theme-picker-logic"
import type { ThemeName } from "../src/themes"

function fakeOutline(): { panel: OutlinePanel; log: string[] } {
  const log: string[] = []
  const panel: OutlinePanel = {
    element: {} as HTMLElement,
    attach: () => void log.push("attach"),
    refresh: () => void log.push("refresh"),
    detach: () => void log.push("detach"),
    entries: () => [{ text: "h" } as OutlineEntry],
    jumpTo: () => void log.push("jump"),
    setJumpHandler: (handler) => void log.push(handler ? "handler" : "no-handler"),
    toggleCollapsed: () => void log.push("toggle"),
  }
  return { panel, log }
}

describe("gated theme display (unit 38C)", () => {
  it("an inactive pane never repaints the page", () => {
    const painted: ThemeName[] = []
    const page = createThemeDisplay((theme) => painted.push(theme), "default")
    let active = false
    const gate = createGatedThemeDisplay(page, () => active)
    gate.setCommitted("dark" as ThemeName)
    gate.setPreview("dark" as ThemeName)
    expect(painted).toEqual([])
    expect(gate.committed()).toBe("dark")
  })

  it("the pane that becomes active replays its theme", () => {
    const painted: ThemeName[] = []
    const page = createThemeDisplay((theme) => painted.push(theme), "default")
    let active = false
    const gate = createGatedThemeDisplay(page, () => active)
    gate.setCommitted("dark" as ThemeName)
    active = true
    gate.activate()
    expect(painted).toEqual(["dark"])
    gate.setCommitted("default" as ThemeName)
    expect(painted).toEqual(["dark", "default"])
  })
})

describe("gated outline (unit 38C)", () => {
  it("an inactive pane does not touch the page outline", () => {
    const { panel, log } = fakeOutline()
    const gate = createGatedOutline(panel, () => false)
    gate.attach({} as Ctx)
    gate.refresh()
    gate.setJumpHandler(() => true)
    gate.jumpTo({ text: "h" } as OutlineEntry)
    gate.detach()
    expect(log).toEqual([])
    expect(gate.entries()).toEqual([])
  })

  it("an active pane forwards every call", () => {
    const { panel, log } = fakeOutline()
    const gate = createGatedOutline(panel, () => true)
    gate.attach({} as Ctx)
    gate.refresh()
    gate.setJumpHandler(() => true)
    gate.detach()
    expect(log).toEqual(["attach", "refresh", "handler", "detach"])
    expect(gate.entries()).toHaveLength(1)
  })

  it("activate attaches the state of the pane and deactivate lets the handler go", () => {
    const { panel, log } = fakeOutline()
    let active = false
    const gate = createGatedOutline(panel, () => active)
    gate.attach({} as Ctx)
    gate.setJumpHandler(() => true)
    active = true
    gate.activate()
    expect(log).toEqual(["attach", "handler"])
    gate.deactivate()
    expect(log.at(-1)).toBe("no-handler")
  })

  it("activate of a pane with no document clears the outline", () => {
    const { panel, log } = fakeOutline()
    const gate = createGatedOutline(panel, () => true)
    gate.activate()
    expect(log).toEqual(["detach", "no-handler"])
  })
})
