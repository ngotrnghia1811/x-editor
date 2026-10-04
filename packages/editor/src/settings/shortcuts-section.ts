import { formatShortcut } from "../palette/palette-logic"
import type { SettingsSection } from "./settings-registry"
import type { ShortcutRow } from "./shortcut-list"

// Unit 26A: the read-only "Keyboard shortcuts" section of Settings. The
// rows come from `shortcut-list.ts`, which reads the same values as the key
// bindings.

export const SHORTCUTS_SECTION_ID = "shortcuts"

export function createShortcutsSection(rows: readonly ShortcutRow[], isMac: boolean): SettingsSection {
  const table = document.createElement("table")
  table.className = "x-settings-shortcuts"

  const head = document.createElement("thead")
  const headRow = document.createElement("tr")
  for (const name of ["Action", "Keys"]) {
    const cell = document.createElement("th")
    cell.scope = "col"
    cell.textContent = name
    headRow.appendChild(cell)
  }
  head.appendChild(headRow)

  const body = document.createElement("tbody")
  for (const row of rows) {
    const tr = document.createElement("tr")
    tr.dataset["shortcut"] = row.shortcut
    const action = document.createElement("td")
    action.textContent = row.label
    const keys = document.createElement("td")
    const kbd = document.createElement("kbd")
    kbd.textContent = formatShortcut(row.shortcut, isMac)
    keys.appendChild(kbd)
    tr.append(action, keys)
    body.appendChild(tr)
  }

  table.append(head, body)

  return { id: SHORTCUTS_SECTION_ID, label: "Keyboard shortcuts", render: () => table }
}
