import { isDocumentIcon } from "../documents/index-fields"
import type { ColorName } from "../markdown/color-logic"
import { tintOf } from "./row-menu-logic"
import type { SidebarLayout } from "./sidebar-sections"

// Unit 38F (Q-A 34.3, 34.4): the icon of a document row and the icon rail. No
// DOM code, so `tests/item-icon-logic.test.ts` checks each rule under plain
// Node.
// - Every row shows an icon. An emoji from the synced index (`icon`) wins.
//   Without one, the row shows the page icon in the color of its tag.
// - The rail is the 44 px strip of the closed sidebar. It lists the same files
//   in the same order as the sidebar.

// The small picker offers these emoji. WHY a fixed list and not a library: the
// picker needs no new dependency, and a text field takes any other emoji.
// Every value must pass `isDocumentIcon` (`tests/item-icon-logic.test.ts`).
export interface EmojiGroup {
  label: string
  emoji: readonly string[]
}

export const EMOJI_GROUPS: readonly EmojiGroup[] = [
  { label: "Documents", emoji: ["📄", "📝", "📋", "📌", "📎", "📁", "📂", "🗂️", "📚", "📖", "🔖", "🧾"] },
  { label: "Work", emoji: ["💡", "🎯", "🚀", "⭐", "🔥", "✅", "⚠️", "❗", "❓", "🔒", "🔑", "🛠️"] },
  { label: "Science and tech", emoji: ["🧪", "🔬", "📐", "📊", "📈", "🧮", "🧠", "⚙️", "💻", "🌐", "📡", "🔋"] },
  { label: "Life", emoji: ["🏠", "🛒", "✈️", "🎵", "🎨", "📷", "🍎", "☕", "🌱", "🌍", "❤️", "😀"] },
]

export const EMOJI_CHOICES: readonly string[] = EMOJI_GROUPS.flatMap((group) => group.emoji)

export const ICON_INPUT_HINT = "Type or paste one emoji."

// The picker shows 6 emoji in a row. 12 emoji in a group make 2 full rows.
export const ICON_GRID_COLUMNS = 6

// The key moves of the emoji grid. The arrow keys move by one emoji or by one
// row, and stay in the grid. Home and End go to the first and the last emoji.
// Any other key gives null, so the key keeps its normal job.
export function gridMoveIndex(index: number, key: string, columns: number, count: number): number | null {
  if (count <= 0 || columns <= 0) return null
  const last = count - 1
  if (key === "ArrowRight") return Math.min(index + 1, last)
  if (key === "ArrowLeft") return Math.max(index - 1, 0)
  if (key === "ArrowDown") return Math.min(index + columns, last)
  if (key === "ArrowUp") return Math.max(index - columns, 0)
  if (key === "Home") return 0
  if (key === "End") return last
  return null
}

// The text of the picker field to an icon. Surrounding space goes away. Text
// that is not one emoji gives null, and the field says so. WHY no cut to the
// first emoji: a silent cut hides that "two emoji" is not one icon.
export function iconFromInput(text: string): string | null {
  const trimmed = text.trim()
  return isDocumentIcon(trimmed) ? trimmed : null
}

export type RowIconView = { kind: "emoji"; emoji: string } | { kind: "page" }

export function rowIconView(icon: string | undefined): RowIconView {
  return icon !== undefined && isDocumentIcon(icon) ? { kind: "emoji", emoji: icon } : { kind: "page" }
}

// One icon of the rail.
export interface RailItem {
  id: string
  title: string
  // The emoji, or null for the page icon.
  icon: string | null
  // The tag that tints the page icon: the tag of the document, else the tag of
  // its section (the same rule as the tint of the row).
  tint: ColorName | null
  sectionKey: string
  // True for the first item of a section after the first one. The rail shows a
  // small gap before it.
  sectionStart: boolean
}

// The files of the layout, in the order of the sidebar. WHY every section,
// also a folded one: the fold hides rows in the list, but the rail shows every
// file, so a click reaches any file.
export function railItems(layout: SidebarLayout): RailItem[] {
  const items: RailItem[] = []
  for (const section of layout.sections) {
    const groupTint = section.kind === "templates" ? null : (section.colorTag ?? null)
    section.rows.forEach((row, index) => {
      items.push({
        id: row.id,
        title: row.title,
        icon: rowIconView(row.icon).kind === "emoji" ? (row.icon ?? null) : null,
        tint: tintOf(row.colorTag, groupTint),
        sectionKey: section.key,
        sectionStart: index === 0 && items.length > 0,
      })
    })
  }
  return items
}
