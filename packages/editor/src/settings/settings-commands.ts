import { OPEN_SETTINGS_SHORTCUT } from "../editor/shortcuts"
import type { PaletteItem } from "../palette/palette-commands"
import { ABOUT_SECTION_ID } from "./about-section"

// Unit 26A: the two palette commands that open Settings. "About x-editor"
// opened a read-only palette list before. It now opens Settings at the
// About section. Pure, for `tests/settings-commands.test.ts`.
export function settingsPaletteCommands(openSettings: (sectionId?: string) => void): PaletteItem[] {
  return [
    { id: "app:open-settings", label: "Open settings", shortcut: OPEN_SETTINGS_SHORTCUT, run: () => openSettings() },
    { id: "app:about", label: "About x-editor", run: () => openSettings(ABOUT_SECTION_ID) },
  ]
}
