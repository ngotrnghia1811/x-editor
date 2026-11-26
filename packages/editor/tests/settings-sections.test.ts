import { describe, expect, it, vi } from "vitest"
import { formatShortcut, matchesShortcut } from "../src/palette/palette-logic"
import { OPEN_SETTINGS_SHORTCUT } from "../src/editor/shortcuts"
import { offlineSectionText } from "../src/settings/offline-section"
import { spellingNote } from "../src/settings/spelling-section"
import { settingsPaletteCommands } from "../src/settings/settings-commands"

describe("settingsPaletteCommands (unit 26A, unit 27A)", () => {
  it("opens Settings with Open settings, at each section with its own command, and at About with About x-editor", () => {
    const open = vi.fn()
    const commands = settingsPaletteCommands(open)
    expect(commands.map((command) => [command.id, command.label, command.shortcut])).toEqual([
      ["app:open-settings", "Open settings", "Mod-,"],
      ["app:settings-hub", "Settings: Hub connection", undefined],
      ["app:settings-theme", "Settings: Theme and left margin", undefined],
      ["app:settings-page-setup", "Open page setup", undefined],
      ["app:settings-toolbar", "Settings: Toolbar", undefined],
      ["app:settings-offline", "Settings: Offline copy", undefined],
      ["app:settings-file-storage", "Settings: File storage", undefined],
      ["app:settings-spelling", "Settings: Spelling", undefined],
      ["app:settings-visual-issues", "Settings: Visual issues", undefined],
      ["app:settings-shortcuts", "Settings: Keyboard shortcuts", undefined],
      ["app:about", "About x-editor", undefined],
    ])
    for (const command of commands) command.run()
    expect(open.mock.calls).toEqual([[], ["hub"], ["theme"], ["page-setup"], ["toolbar"], ["offline"], ["file-storage"], ["spelling"], ["visual-issues"], ["shortcuts"], ["about"]])
  })

  it("leaves out the command of a section that the page does not have, for example Spelling in a browser (unit 28D)", () => {
    const ids = settingsPaletteCommands(() => {}, (section) => section !== "spelling").map((command) => command.id)
    expect(ids).not.toContain("app:settings-spelling")
    expect(ids).toContain("app:settings-file-storage")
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

describe("spellingNote (unit 28D)", () => {
  const base = { enabled: true, language: null, languages: [], active: [] }

  it("names the system languages on macOS and the dictionary download on Linux", () => {
    expect(spellingNote(null)).toBe("Reading the spelling state of this machine.")
    expect(spellingNote({ ...base, platform: "darwin" })).toContain("System Settings, Keyboard, Text Input")
    expect(spellingNote({ ...base, platform: "linux" })).toContain("downloads the dictionary of a language from Google")
    expect(spellingNote({ ...base, platform: "linux" })).toContain("Code, inline code, and the Markdown source show no red lines.")
  })
})
