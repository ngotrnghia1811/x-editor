import { effectiveGroupId, type GroupSummary } from "../documents/document-groups"
import type { DocumentSummary } from "../documents/document-index"
import type { ColorName } from "../markdown/color-logic"

// Unit 27D, W2: the sections of the sidebar list. No DOM code, so
// `tests/sidebar-sections.test.ts` checks each rule under plain Node.
//
// The order of the sections, from the top:
// 1. Pinned: every pinned document, and nothing else. A pinned document
//    shows here only, not in its group. Unpin returns it to its group.
// 2. One section for each custom group, in the order of the groups.
// 3. Templates, the built-in group: every template that is not pinned.
// 4. Ungrouped: every other document.
// Inside each section, the order of `listDocuments`: newest first.
//
// With no custom group and no template, the list has no headers, and it
// looks the same as before Unit 27D: the pinned rows, then the rest.

export type SectionKind = "pinned" | "group" | "templates" | "ungrouped"

export interface SidebarSection {
  kind: SectionKind
  // A key that stays the same across renders: "pinned", "templates",
  // "ungrouped", or "group:<id>".
  key: string
  name: string
  rows: DocumentSummary[]
  // For a custom group: its id, and its place among the groups.
  groupId?: string
  groupIndex?: number
  // Unit 34B: the color tag of a custom group. It tints the header and the
  // rows of the section.
  colorTag?: ColorName
}

export interface SidebarLayout {
  sections: SidebarSection[]
  // False when the list needs no section headers (no group, no template).
  showHeaders: boolean
}

export const TEMPLATES_SECTION_NAME = "Templates"
export const PINNED_SECTION_NAME = "Pinned"
export const UNGROUPED_SECTION_NAME = "Ungrouped"
export const TEMPLATES_KEY = "templates"

export function groupKey(groupId: string): string {
  return `group:${groupId}`
}

export function sidebarLayout(list: readonly DocumentSummary[], groups: readonly GroupSummary[]): SidebarLayout {
  const groupIds = new Set(groups.map((group) => group.id))
  const pinned: DocumentSummary[] = []
  const templates: DocumentSummary[] = []
  const ungrouped: DocumentSummary[] = []
  const byGroup = new Map<string, DocumentSummary[]>(groups.map((group) => [group.id, []]))
  for (const summary of list) {
    if (summary.pinned) pinned.push(summary)
    else if (summary.template === true) templates.push(summary)
    else {
      const groupId = effectiveGroupId(summary.groupId, groupIds)
      if (groupId === null) ungrouped.push(summary)
      else byGroup.get(groupId)?.push(summary)
    }
  }
  const showHeaders = groups.length > 0 || templates.length > 0
  const sections: SidebarSection[] = []
  if (pinned.length > 0) sections.push({ kind: "pinned", key: "pinned", name: PINNED_SECTION_NAME, rows: pinned })
  groups.forEach((group, index) => {
    sections.push({
      kind: "group",
      key: groupKey(group.id),
      name: group.name,
      rows: byGroup.get(group.id) ?? [],
      groupId: group.id,
      groupIndex: index,
      ...(group.colorTag ? { colorTag: group.colorTag } : {}),
    })
  })
  if (templates.length > 0) sections.push({ kind: "templates", key: TEMPLATES_KEY, name: TEMPLATES_SECTION_NAME, rows: templates })
  if (ungrouped.length > 0 || showHeaders) sections.push({ kind: "ungrouped", key: "ungrouped", name: UNGROUPED_SECTION_NAME, rows: ungrouped })
  return { sections, showHeaders }
}

// Where a document goes. The same rules for a drop, the Move picker, and
// the palette:
// - into a custom group: the document gets that group, and a template
//   loses its mark, because a template shows in Templates only,
// - to Ungrouped: the same with no group,
// - into Templates: the document gets the template mark and keeps its
//   group, so "Unmark as template" returns it there.
// A move never changes the pin.
export type MoveTarget = { kind: "group"; groupId: string } | { kind: "ungrouped" } | { kind: "templates" }

export interface MoveEffects {
  groupId?: string | null
  template?: boolean
}

export function moveEffects(summary: DocumentSummary, target: MoveTarget): MoveEffects {
  if (target.kind === "templates") return summary.template === true ? {} : { template: true }
  const groupId = target.kind === "group" ? target.groupId : null
  const effects: MoveEffects = {}
  if ((summary.groupId ?? null) !== groupId) effects.groupId = groupId
  if (summary.template === true) effects.template = false
  return effects
}

// The section where a document shows now, for the Move picker ("Here now").
export function currentTarget(summary: DocumentSummary, groupIds: ReadonlySet<string>): MoveTarget {
  if (summary.template === true) return { kind: "templates" }
  const groupId = effectiveGroupId(summary.groupId, groupIds)
  return groupId === null ? { kind: "ungrouped" } : { kind: "group", groupId }
}

export function sameTarget(a: MoveTarget, b: MoveTarget): boolean {
  if (a.kind !== b.kind) return false
  return a.kind !== "group" || (b.kind === "group" && a.groupId === b.groupId)
}

// Unit 27D: the collapsed sections of this machine, in `localStorage`.
// WHY per machine and not synced: a collapse is a view of one screen, like
// the collapsed sidebar, and a collapse on the iPad must not hide a group
// on the desktop. The value is a JSON list of section keys.
export const COLLAPSED_SECTIONS_STORAGE_KEY = "x-editor.collapsed-sections"

export function parseCollapsedSections(raw: string | null): Set<string> {
  if (raw === null) return new Set()
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return new Set()
    return new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 200))
  } catch {
    return new Set()
  }
}

// Keeps only the keys of sections that exist, so the stored list does not
// grow with each deleted group.
export function serializeCollapsedSections(collapsed: ReadonlySet<string>, existingKeys: ReadonlySet<string>): string {
  return JSON.stringify([...collapsed].filter((key) => existingKeys.has(key)).sort())
}

// Unit 28A: the drag of a group header onto another group header. `place`
// says where the pointer is: on the top half of the target ("before") or on
// the bottom half ("after"). Returns the new index of the dragged group for
// `moveGroup`, or null when the drop changes nothing (a drop on itself, or
// on the place where the group is now).
export type DropPlace = "before" | "after"

export function groupDropIndex(order: readonly string[], draggedId: string, targetId: string, place: DropPlace): number | null {
  const from = order.indexOf(draggedId)
  const at = order.indexOf(targetId)
  if (from < 0 || at < 0 || draggedId === targetId) return null
  // The index among the other groups, then the place of the drop there.
  const others = order.filter((id) => id !== draggedId)
  const targetIndex = others.indexOf(targetId)
  const to = place === "before" ? targetIndex : targetIndex + 1
  return to === from ? null : to
}

// Where a drop lands for a pointer at `y` over a header from `top` to
// `bottom`.
export function dropPlaceAt(y: number, top: number, bottom: number): DropPlace {
  return y < top + (bottom - top) / 2 ? "before" : "after"
}

// Unit 28A: the confirmation before a group delete. The user chose "Confirm
// before a group delete".
// Unit 34B: the delete sends every document of the group to the Trash, where
// it stays for 30 days (Q-A 6.4). `count` is the number of documents of the
// group, pinned, template, and daily-note documents too.
export function groupDeleteTitle(name: string, count: number): string {
  if (count === 0) return `Delete the group "${name}"?`
  return `Delete the group "${name}" and its ${count === 1 ? "1 document" : `${count} documents`}?`
}

export function groupDeleteMessage(name: string, count: number): string {
  if (count === 0) return `The group "${name}" is empty. No document changes.`
  return `${count === 1 ? "The document goes" : "The documents go"} to Trash for 30 days. You can restore ${count === 1 ? "it" : "them"} from Trash.`
}

// The text of the toast after a group delete.
export function groupDeletedNotice(name: string, count: number): string {
  if (count === 0) return `Deleted the group "${name}"`
  return `Deleted the group "${name}" and ${count === 1 ? "1 document" : `${count} documents`}. ${count === 1 ? "It is" : "They are"} in Trash.`
}
