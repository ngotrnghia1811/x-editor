import type { Ctx } from "@milkdown/kit/ctx"
import { describe, expect, it, vi } from "vitest"
import { commandsFromToolbarItems } from "../src/palette/palette-commands"
import { ThemeState } from "../src/themes"
import type { ToolbarContext, ToolbarItem } from "../src/toolbar/toolbar-items"

// `commandsFromToolbarItems` only calls the functions each item carries,
// so plain items with spies stand in for the real Milkdown commands. The
// context is never read by these fake items.
const context: ToolbarContext = { ctx: {} as Ctx, themeState: new ThemeState("default") }

describe("commandsFromToolbarItems (round 19, I1)", () => {
  const bold = vi.fn()
  const undo = vi.fn()
  const setTheme = vi.fn()
  const items: ToolbarItem[] = [
    { kind: "button", id: "undo", label: "Undo", glyph: "u", shortcut: "Mod-z", run: undo, isDisabled: () => true },
    { kind: "separator" },
    { kind: "button", id: "bold", label: "Bold", glyph: "B", shortcut: "Mod-b", run: bold },
    {
      kind: "dropdown",
      id: "theme",
      label: "Document theme",
      options: [
        { value: "default", label: "Default" },
        { value: "warm-reading", label: "Warm reading" },
      ],
      getValue: () => "default",
      setValue: setTheme,
    },
  ]

  it("makes one command per enabled button and one per dropdown option, with the toolbar's own labels and shortcuts", () => {
    const commands = commandsFromToolbarItems(items, context, () => {})
    expect(commands.map((command) => [command.id, command.label, command.shortcut])).toEqual([
      ["toolbar:bold", "Bold", "Mod-b"],
      ["toolbar:theme:default", "Document theme: Default", undefined],
      ["toolbar:theme:warm-reading", "Document theme: Warm reading", undefined],
    ])
  })

  it("runs the same function the toolbar runs, then the refresh callback", () => {
    const afterRun = vi.fn()
    const commands = commandsFromToolbarItems(items, context, afterRun)
    commands.find((command) => command.id === "toolbar:bold")?.run()
    expect(bold).toHaveBeenCalledWith(context)
    commands.find((command) => command.id === "toolbar:theme:warm-reading")?.run()
    expect(setTheme).toHaveBeenCalledWith(context, "warm-reading")
    expect(afterRun).toHaveBeenCalledTimes(2)
    expect(undo).not.toHaveBeenCalled()
  })
})
