import { FILE_ACTION_BUTTONS } from "../file-transfer/file-transfer-controls"
import { PARAGRAPH_MARK } from "./heading-label"
import { barItems } from "./toolbar"
import { SPLIT_LAYOUT_GLYPHS } from "../split/split-logic"
import { DEFAULT_ORDER, EXPORT_ENTRY_ID, IMPORT_ENTRY_ID, SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID } from "./toolbar-layout"

// Unit 38A: the name and the icon of each button of the bar, for the list in
// Settings, Toolbar. The registry of ids is `toolbar-layout.ts`. The names
// come from the items of `toolbar-items.ts`, so a rename shows in both.
export interface ToolbarEntryInfo {
  id: string
  name: string
  // The glyph of the button, or the text that it shows.
  icon: string
}

export const VIEW_SWITCH_NAME = "View mode"
const VIEW_SWITCH_ICON = "\u25EB"
export const SPLIT_LAYOUT_NAME = "Split view"

export function toolbarEntryInfos(): Map<string, ToolbarEntryInfo> {
  const infos = new Map<string, ToolbarEntryInfo>()
  for (const item of barItems()) {
    if (item.kind === "dropdown") infos.set(item.id, { id: item.id, name: item.menuButton?.label ?? item.label, icon: PARAGRAPH_MARK })
    else infos.set(item.id, { id: item.id, name: item.label, icon: item.glyph })
  }
  infos.set(EXPORT_ENTRY_ID, { id: EXPORT_ENTRY_ID, name: FILE_ACTION_BUTTONS.export.label, icon: FILE_ACTION_BUTTONS.export.glyph })
  infos.set(IMPORT_ENTRY_ID, { id: IMPORT_ENTRY_ID, name: FILE_ACTION_BUTTONS.import.label, icon: FILE_ACTION_BUTTONS.import.glyph })
  infos.set(SPLIT_LAYOUT_ENTRY_ID, { id: SPLIT_LAYOUT_ENTRY_ID, name: SPLIT_LAYOUT_NAME, icon: SPLIT_LAYOUT_GLYPHS["2x2"] })
  infos.set(VIEW_SWITCH_ENTRY_ID, { id: VIEW_SWITCH_ENTRY_ID, name: VIEW_SWITCH_NAME, icon: VIEW_SWITCH_ICON })
  return infos
}

// Each id of the default order has a name and an icon.
export function missingEntryInfo(): string[] {
  const infos = toolbarEntryInfos()
  return DEFAULT_ORDER.filter((id) => !infos.has(id))
}
