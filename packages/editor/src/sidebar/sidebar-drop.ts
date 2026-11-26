import type { DropPlace, SectionKind } from "./sidebar-sections"

// Unit 38B: where the drag of a document row lands (Q-A 31.7). No DOM code,
// so `tests/sidebar-drop.test.ts` checks each rule under plain Node. The view
// (`sidebar-drag.ts`, `sidebar.ts`) finds what is under the pointer and asks
// this module what a drop there does.
//
// - Over a row: a line between two rows. The top half of a row puts the line
//   above it, the bottom half below it. The drop places the document there
//   and switches the sort to Custom.
// - Over a section header, or a part of a section with no row: into that
//   section, as before Unit 38B. The document goes to the end of the Custom
//   order of the section, because it has no key there.

export interface DropSection {
  key: string
  kind: SectionKind
  // The ids of the rows in the order that shows.
  rowIds: readonly string[]
}

export type PointerOver = { type: "row"; sectionKey: string; rowId: string; place: DropPlace } | { type: "section"; sectionKey: string } | null

export type RowDropAim =
  // Place the document before the row `beforeId` of the section, or at the
  // end for null. A section other than its own also moves it there.
  | { kind: "line"; sectionKey: string; beforeId: string | null }
  // Move the document into the section, with no place.
  | { kind: "into"; sectionKey: string }

export interface DraggedRow {
  id: string
  pinned: boolean
}

function sectionOf(sections: readonly DropSection[], id: string): DropSection | undefined {
  return sections.find((section) => section.rowIds.includes(id))
}

// The aim of a drop for the pointer `over`, or null when the drop does
// nothing.
// - No row can go into Pinned: a pin is a menu action, not a move.
// - A pinned row shows in Pinned only. WHY no line in another section for
//   it: the row stays in Pinned, so a line there would place nothing that
//   shows, and it would move the file on disk (Q-A 31.7, data safety). A drop
//   on the header of a group still moves it into the group, as before.
// - A drop on the own section header, or a line at the place where the row is
//   now, changes nothing.
export function rowDropAim(sections: readonly DropSection[], dragged: DraggedRow, over: PointerOver): RowDropAim | null {
  if (over === null) return null
  const own = sectionOf(sections, dragged.id)
  const target = sections.find((section) => section.key === over.sectionKey)
  if (!target) return null
  if (over.type === "section") {
    if (own?.key === target.key || target.kind === "pinned") return null
    return { kind: "into", sectionKey: target.key }
  }
  // A line in another section moves the row there. Pinned takes no row from
  // outside, and a pinned row leaves Pinned by no line.
  if (own?.key !== target.key && (target.kind === "pinned" || dragged.pinned)) return null
  if (over.rowId === dragged.id) return null
  const at = target.rowIds.indexOf(over.rowId)
  if (at < 0) return null
  const beforeId = over.place === "before" ? over.rowId : (target.rowIds[at + 1] ?? null)
  if (own?.key === target.key) {
    // The row after the dragged row is where it is now, so a line there is no
    // move.
    const from = target.rowIds.indexOf(dragged.id)
    const next = target.rowIds[from + 1] ?? null
    if (beforeId === dragged.id || beforeId === next) return null
  }
  return { kind: "line", sectionKey: target.key, beforeId }
}

// The start of a drag by pointer events (`sidebar-drag.ts`), as in x-pdf
// `list-drag.ts` (Q-A 31.7). WHY pointer events and not HTML drag events: the
// Safari of the iPad starts its own drag on a long press, and HTML drag events
// do not come from a finger there.
// - Mouse: the drag starts after a move of 6 px with the button down.
// - Touch and pen: a hold of 500 ms arms the drag, then a move of 8 px starts
//   it. A move of 8 px before the hold ends the press, so the list scrolls.
export const DRAG_HOLD_MS = 500
export const DRAG_MOUSE_START_PX = 6
export const DRAG_TOUCH_SLOP_PX = 8

export type PressState = "pressed" | "armed"
export type PressStep = "wait" | "start" | "cancel"

export function pressStep(pointerType: string, state: PressState, distance: number): PressStep {
  if (pointerType === "mouse") return distance > DRAG_MOUSE_START_PX ? "start" : "wait"
  if (distance <= DRAG_TOUCH_SLOP_PX) return "wait"
  return state === "armed" ? "start" : "cancel"
}

// The row ids of `rowIds` with `movingId` placed before `beforeId`, or at the
// end. The view uses it to draw the result, and the tests to state it.
export function placedOrder(rowIds: readonly string[], movingId: string, beforeId: string | null): string[] {
  const others = rowIds.filter((id) => id !== movingId)
  const at = beforeId === null ? -1 : others.indexOf(beforeId)
  others.splice(at < 0 ? others.length : at, 0, movingId)
  return others
}
