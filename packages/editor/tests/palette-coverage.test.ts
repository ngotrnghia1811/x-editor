import { describe, expect, it } from "vitest"
import * as shortcuts from "../src/editor/shortcuts"
import { ABOUT_SECTION_ID } from "../src/settings/about-section"
import { HUB_SECTION_ID } from "../src/settings/hub-section"
import { THEME_SECTION_ID } from "../src/settings/theme-section"
import { PAGE_SETUP_SECTION_ID } from "../src/settings/page-setup-section"
import { SPELLING_SECTION_ID } from "../src/settings/spelling-section"
import { TOOLBAR_SECTION_ID } from "../src/settings/toolbar-section"
import { APP_COMMANDS, COMMAND_FAMILIES, PALETTE_OWN_SHORTCUT_NAMES, SESSION_COMMANDS, SETTINGS_COMMANDS } from "../src/palette/command-catalog"
import { FEATURES } from "../src/palette/feature-registry"
import { buildToolbarItems } from "../src/toolbar/toolbar-items"

// Unit 27A: the user asked that the palette reach every feature, with the
// key of each command on its row. These tests read the real catalog, the
// real toolbar items, and every `*_SHORTCUT` constant, so a feature or a
// key with no command fails here.

const toolbarCommands = buildToolbarItems().flatMap((item) => {
  if (item.kind === "separator") return []
  if (item.kind === "button") return [{ id: `toolbar:${item.id}`, label: item.label, shortcut: item.shortcut }]
  return item.options.map((option) => ({ id: `toolbar:${item.id}:${option.value}`, label: `${item.label}: ${option.label}`, shortcut: undefined }))
})

const catalogCommands = [APP_COMMANDS, SETTINGS_COMMANDS, SESSION_COMMANDS].flatMap((specs) =>
  Object.entries(specs).map(([id, spec]: [string, { label: string; shortcut?: string }]) => ({ id, label: spec.label, shortcut: spec.shortcut }))
)
const allCommands = [...catalogCommands, ...toolbarCommands]
const commandIds = new Set([...allCommands.map((command) => command.id), ...Object.keys(COMMAND_FAMILIES)])

describe("every feature has a palette command (unit 27A)", () => {
  it("names an existing command, the document rows, or a reason for each feature", () => {
    expect(FEATURES.length).toBeGreaterThanOrEqual(40)
    const missing = FEATURES.filter((entry) => "command" in entry.reach && !commandIds.has(entry.reach.command)).map((entry) => `${entry.feature} -> ${"command" in entry.reach ? entry.reach.command : ""}`)
    expect(missing).toEqual([])
    for (const entry of FEATURES) {
      if ("exempt" in entry.reach) expect(entry.reach.exempt.length, entry.feature).toBeGreaterThan(20)
    }
    // An exemption is the rare case.
    expect(FEATURES.filter((entry) => "exempt" in entry.reach).length).toBeLessThanOrEqual(4)
  })

  it("uses each command of the catalog for at least one feature, so no command stays unchecked", () => {
    const named = new Set(FEATURES.flatMap((entry) => ("command" in entry.reach ? [entry.reach.command] : [])))
    const catalogIds = [...catalogCommands.map((command) => command.id), ...Object.keys(COMMAND_FAMILIES)]
    expect(catalogIds.filter((id) => !named.has(id))).toEqual([])
  })

  it("gives each command one label, used by no other command", () => {
    const labels = allCommands.map((command) => command.label)
    expect(labels.filter((label, index) => labels.indexOf(label) !== index)).toEqual([])
  })

  it("opens each Settings section with its own command, with the ids of the section modules", () => {
    const sections = Object.values(SETTINGS_COMMANDS).flatMap((spec) => ("section" in spec ? [spec.section] : []))
    expect(sections).toEqual([HUB_SECTION_ID, THEME_SECTION_ID, PAGE_SETUP_SECTION_ID, TOOLBAR_SECTION_ID, "offline", "file-storage", SPELLING_SECTION_ID, "visual-issues", "shortcuts", ABOUT_SECTION_ID])
  })
})

describe("every key has a palette command that shows it (unit 27A)", () => {
  const constants = Object.entries(shortcuts).filter(([name, value]) => name.endsWith("_SHORTCUT") && typeof value === "string") as Array<[string, string]>

  it("maps each *_SHORTCUT constant to a command with that key, except the two keys that open the palette", () => {
    expect(constants.length).toBeGreaterThanOrEqual(15)
    const withKey = new Set(allCommands.flatMap((command) => (command.shortcut ? [command.shortcut] : [])))
    const missing = constants.filter(([name, value]) => !withKey.has(value) && !(PALETTE_OWN_SHORTCUT_NAMES as readonly string[]).includes(name)).map(([name]) => name)
    expect(missing).toEqual([])
    expect([...PALETTE_OWN_SHORTCUT_NAMES]).toEqual(["OPEN_COMMAND_PALETTE_SHORTCUT", "QUICK_OPEN_SHORTCUT"])
  })

  it("shows the key of each toolbar button on its command", () => {
    for (const item of buildToolbarItems()) {
      if (item.kind !== "button" || !item.shortcut) continue
      expect(toolbarCommands.find((command) => command.id === `toolbar:${item.id}`)?.shortcut).toBe(item.shortcut)
    }
  })
})
