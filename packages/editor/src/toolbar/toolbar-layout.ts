// Unit 38A: the order, the groups, and the hidden set of the toolbar buttons.
// The code has no DOM, so `tests/toolbar-layout.test.ts` runs it under plain
// Node. `toolbar-prefs.ts` stores the order and the hidden set on this
// device, `toolbar.ts` and `floating-toolbar.ts` draw them, and
// `settings/toolbar-section.ts` edits them. The model is the toolbar of
// x-pdf: a registry, a saved order that drops unknown ids and puts a new
// button at its default place, and a hidden set.

// A group is a run of buttons with a separator line on each side. WHY the
// separators come from the groups and not from saved items: a user can hide
// or move a button, and a line must never stand at the end of the bar or
// twice in a row.
export type BarGroup = "history" | "style" | "marks" | "color" | "link" | "lists" | "blocks" | "view" | "file" | "switch"

export interface BarEntry {
  readonly id: string
  readonly group: BarGroup
}

// The ids of the entries that `toolbar-items.ts` does not hold. Export and
// Import are the buttons of `file-transfer/file-transfer-controls.ts`, and
// the view switch is `view-mode/view-mode.ts`.
export const EXPORT_ENTRY_ID = "export"
export const IMPORT_ENTRY_ID = "import"
export const VIEW_SWITCH_ENTRY_ID = "view-switch"
// Unit 38C: the layout button of the split view (`split/split-layout-button.ts`).
export const SPLIT_LAYOUT_ENTRY_ID = "split-layout"

// The default order of the bar. `tests/toolbar-layout.test.ts` makes sure
// that each button of `buildToolbarItems()` that shows on the bar has one
// entry here, and no entry has no button.
export const BAR_ENTRIES: readonly BarEntry[] = [
  { id: "undo", group: "history" },
  { id: "redo", group: "history" },
  { id: "heading", group: "style" },
  { id: "bold", group: "marks" },
  { id: "italic", group: "marks" },
  { id: "strikethrough", group: "marks" },
  { id: "inline-code", group: "marks" },
  { id: "highlight", group: "color" },
  { id: "size", group: "color" },
  { id: "color", group: "color" },
  { id: "link", group: "link" },
  { id: "bullet-list", group: "lists" },
  { id: "ordered-list", group: "lists" },
  { id: "task-list", group: "lists" },
  { id: "blockquote", group: "blocks" },
  { id: "code-block", group: "blocks" },
  { id: "table", group: "blocks" },
  { id: "hr", group: "blocks" },
  { id: "image", group: "blocks" },
  { id: "line-numbers", group: "view" },
  { id: EXPORT_ENTRY_ID, group: "file" },
  { id: IMPORT_ENTRY_ID, group: "file" },
  { id: SPLIT_LAYOUT_ENTRY_ID, group: "switch" },
  { id: VIEW_SWITCH_ENTRY_ID, group: "switch" },
]

export const DEFAULT_ORDER: readonly string[] = BAR_ENTRIES.map((entry) => entry.id)

const GROUP_OF = new Map<string, BarGroup>(BAR_ENTRIES.map((entry) => [entry.id, entry.group]))

export function isBarId(value: unknown): value is string {
  return typeof value === "string" && GROUP_OF.has(value)
}

export function groupOf(id: string): BarGroup | null {
  return GROUP_OF.get(id) ?? null
}

// The ids of a list, with each unknown value and each repeat left out.
function knownIds(raw: unknown, isKnown: (id: string) => boolean): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const ids: string[] = []
  for (const value of raw) {
    if (typeof value !== "string" || !isKnown(value) || seen.has(value)) continue
    seen.add(value)
    ids.push(value)
  }
  return ids
}

// Puts each id of `defaults` that `ids` lacks right after its nearest
// earlier neighbour of the default order that `ids` holds, or at the start.
// WHY: a button that a later version adds shows next to its default
// neighbours, and the order of the user stays as it is.
function withMissing(ids: string[], defaults: readonly string[]): string[] {
  const result = [...ids]
  defaults.forEach((id, index) => {
    if (result.includes(id)) return
    let at = 0
    for (let before = index - 1; before >= 0; before -= 1) {
      const position = result.indexOf(defaults[before] ?? "")
      if (position >= 0) {
        at = position + 1
        break
      }
    }
    result.splice(at, 0, id)
  })
  return result
}

// The saved order of the bar. Anything that is not a list gives the default
// order.
export function parseToolbarOrder(raw: unknown): string[] {
  return withMissing(knownIds(raw, isBarId), DEFAULT_ORDER)
}

// The saved hidden set, in the default order, with no unknown id.
export function parseHiddenButtons(raw: unknown): string[] {
  const hidden = new Set(knownIds(raw, isBarId))
  return DEFAULT_ORDER.filter((id) => hidden.has(id))
}

export function withHidden(hidden: readonly string[], id: string, hide: boolean): string[] {
  const next = new Set(hidden)
  if (!isBarId(id)) return parseHiddenButtons([...next])
  if (hide) next.add(id)
  else next.delete(id)
  return DEFAULT_ORDER.filter((entry) => next.has(entry))
}

// Moves `id` to the place before or after `target`. An unknown id, the same
// id, or a missing target leaves the order as it is.
export function moveButton(order: readonly string[], id: string, target: string, place: "before" | "after"): string[] {
  if (id === target || !order.includes(id) || !order.includes(target)) return [...order]
  const without = order.filter((entry) => entry !== id)
  const at = without.indexOf(target) + (place === "after" ? 1 : 0)
  without.splice(at, 0, id)
  return without
}

export type BarSlot = { kind: "button"; id: string } | { kind: "separator" }

// The buttons that show, in order, with a separator between two neighbours
// of different groups. The view switch has no separator, because it sits
// at the end of the row (`toolbar.css`).
export function barSlots(order: readonly string[], hidden: readonly string[]): BarSlot[] {
  const hiddenSet = new Set(hidden)
  const slots: BarSlot[] = []
  let previous: string | null = null
  for (const id of order) {
    if (hiddenSet.has(id) || !isBarId(id)) continue
    const group = groupOf(id)
    const before = previous === null ? null : groupOf(previous)
    if (previous !== null && group !== before && group !== "switch" && before !== "switch") slots.push({ kind: "separator" })
    slots.push({ kind: "button", id })
    previous = id
  }
  return slots
}

// Unit 38C: the first button of the run of 'switch' buttons that ends the
// row, or null when the row does not end with one. It gets the auto margin
// that pushes the run to the right edge (`toolbar.ts` sets
// `data-bar-end="true"` on it). The other switch buttons follow it.
export function trailingSwitchStart(order: readonly string[], hidden: readonly string[]): string | null {
  const ids = visibleIds(order, hidden)
  let start: string | null = null
  for (let at = ids.length - 1; at >= 0; at -= 1) {
    const id = ids[at] as string
    if (groupOf(id) !== "switch") break
    start = id
  }
  return start
}

// The ids of the buttons that show, in order.
export function visibleIds(order: readonly string[], hidden: readonly string[]): string[] {
  const hiddenSet = new Set(hidden)
  return order.filter((id) => isBarId(id) && !hiddenSet.has(id))
}
