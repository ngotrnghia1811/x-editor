import { buildCommands, SETTINGS_COMMANDS, type CommandHandler, type SettingsCommandId } from "../palette/command-catalog"
import type { PaletteItem } from "../palette/palette-commands"

// Unit 26A: the palette commands that open Settings. "About x-editor"
// opened a read-only palette list before. It now opens Settings at the
// About section. Unit 27A: one command for each section, from
// `palette/command-catalog.ts`. Pure, for `tests/settings-sections.test.ts`.
// Unit 28D: `hasSection` leaves out the command of a section that this page
// does not have, for example Spelling in a browser tab.
export function settingsPaletteCommands(openSettings: (sectionId?: string) => void, hasSection: (sectionId: string) => boolean = () => true): PaletteItem[] {
  const handlers = {} as Record<SettingsCommandId, CommandHandler>
  for (const id of Object.keys(SETTINGS_COMMANDS) as SettingsCommandId[]) {
    const spec = SETTINGS_COMMANDS[id]
    const section = "section" in spec ? spec.section : undefined
    handlers[id] = section === undefined ? () => openSettings() : hasSection(section) ? () => openSettings(section) : null
  }
  return buildCommands(SETTINGS_COMMANDS, handlers)
}
