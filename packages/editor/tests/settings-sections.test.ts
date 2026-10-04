import { describe, expect, it, vi } from "vitest"
import { formatShortcut, matchesShortcut } from "../src/palette/palette-logic"
import { OPEN_SETTINGS_SHORTCUT } from "../src/editor/shortcuts"
import { offlineSectionText } from "../src/settings/offline-section"
import { settingsPaletteCommands } from "../src/settings/settings-commands"

describe("settingsPaletteCommands (unit 26A)", () => {
  it("opens Settings with Open settings, and opens it at About with About x-editor", () => {
    const open = vi.fn()
    const commands = settingsPaletteCommands(open)
    expect(commands.map((command) => [command.id, command.label, command.shortcut])).toEqual([
      ["app:open-settings", "Open settings", "Mod-,"],
      ["app:about", "About x-editor", undefined],
    ])
    commands[0]?.run()
    commands[1]?.run()
    expect(open.mock.calls).toEqual([[], ["about"]])
  })
})

describe("the Settings key (unit 26A)", () => {
  const key = { key: ",", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }

  it("is Cmd+, on macOS and Ctrl+, on Linux", () => {
    expect(formatShortcut(OPEN_SETTINGS_SHORTCUT, true)).toBe("Cmd+,")
    expect(formatShortcut(OPEN_SETTINGS_SHORTCUT, false)).toBe("Ctrl+,")
    expect(matchesShortcut({ ...key, metaKey: true }, OPEN_SETTINGS_SHORTCUT, true)).toBe(true)
    expect(matchesShortcut({ ...key, ctrlKey: true }, OPEN_SETTINGS_SHORTCUT, false)).toBe(true)
    expect(matchesShortcut({ ...key, ctrlKey: true }, OPEN_SETTINGS_SHORTCUT, true)).toBe(false)
    expect(matchesShortcut({ ...key, metaKey: true, shiftKey: true }, OPEN_SETTINGS_SHORTCUT, true)).toBe(false)
  })
})

describe("offlineSectionText (unit 26A)", () => {
  const status = { total: 3, available: 2, pending: 1, paused: false }

  it("shows the same count and sentence as the sidebar line", () => {
    expect(offlineSectionText({ status, hubConfigured: true })).toEqual({
      summary: "2 of 3 documents available offline",
      detail: "Copying the other documents to this machine in the background.",
    })
    expect(offlineSectionText({ status: { total: 3, available: 3, pending: 0, paused: false }, hubConfigured: true }).summary).toBe(
      "All 3 documents available offline"
    )
  })

  it("names the reason when the sidebar line hides", () => {
    expect(offlineSectionText({ status, hubConfigured: false }).summary).toBe("No hub address is set. Every document stays on this machine only.")
    expect(offlineSectionText({ status: { total: 0, available: 0, pending: 0, paused: false }, hubConfigured: true }).summary).toBe("No documents yet.")
    expect(offlineSectionText(null).summary).toBe("The offline copy has not started yet.")
  })
})
