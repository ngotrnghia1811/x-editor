import * as Y from "yjs"
import type { ColorName } from "../markdown/color-logic"
import { listGroups, orderBetween, type GroupsMap, type GroupSummary } from "./document-groups"
import { isColorTag } from "./index-fields"

// Unit 38B: the virtual sections Pinned and Ungrouped of the sidebar
// (Q-A 31.6). A virtual section has no folder on disk. It has a color tag, a
// fold (local, `sidebar-sections.ts`), and a place in the order of the
// sections among the custom groups. Pure operations on Yjs maps, so
// `tests/section-order.test.ts` runs them on a bare `Y.Doc`.
//
// The tag and the place live in one more map of the `__index` document,
// `sections`, with flat keys: "pinned:order", "pinned:colorTag",
// "ungrouped:order", "ungrouped:colorTag". Each value is a plain number or
// string.
//
// WHY a map of its own and not two entries in `groups`: the folder writer
// (`folder-link/folder-writer.ts`) and the 34G join and merge rules
// (`document-groups.ts`) read `groups`. An entry there makes a folder
// "Pinned" or "Ungrouped" in the sync folder. Nothing on disk reads
// `sections`.
// WHY flat keys and not one `Y.Map` for each section: two machines that
// make the nested map at the same time keep one of the two maps, and the
// writes into the other one are lost. A flat key is one last-writer value.
// WHY an older build keeps working: it never calls `getMap("sections")`.
// Yjs keeps a root type that a client does not read, and sends it on with
// the rest of the document, so an older build passes the map on unchanged
// (`tests/section-order.test.ts`, "older client").

export const SECTIONS_MAP_NAME = "sections"

export type SectionsMap = Y.Map<unknown>

export const VIRTUAL_SECTION_KEYS = ["pinned", "ungrouped"] as const
export type VirtualSectionKey = (typeof VIRTUAL_SECTION_KEYS)[number]

export function isVirtualSectionKey(value: unknown): value is VirtualSectionKey {
  return value === "pinned" || value === "ungrouped"
}

export interface VirtualSection {
  // The place among the sections, on the same number line as the order of
  // the groups. Absent when nobody moved the section: Pinned then shows at
  // the top, and Ungrouped at the bottom, as before Unit 38B.
  order?: number
  colorTag?: ColorName
}

export type VirtualSections = Readonly<Record<VirtualSectionKey, VirtualSection>>

export const NO_VIRTUAL_SECTIONS: VirtualSections = { pinned: {}, ungrouped: {} }

function orderField(key: VirtualSectionKey): string {
  return `${key}:order`
}

function colorField(key: VirtualSectionKey): string {
  return `${key}:colorTag`
}

// WHY a check of each value: the map comes from the network, from any build.
export function readVirtualSections(sections: SectionsMap): VirtualSections {
  const read = (key: VirtualSectionKey): VirtualSection => {
    const order = sections.get(orderField(key))
    const colorTag = sections.get(colorField(key))
    return {
      ...(typeof order === "number" && Number.isFinite(order) ? { order } : {}),
      ...(isColorTag(colorTag) ? { colorTag } : {}),
    }
  }
  return { pinned: read("pinned"), ungrouped: read("ungrouped") }
}

// The key of a section in the order: "pinned", "ungrouped", or "group:<id>".
// The same keys as the sections of the sidebar (`sidebar-sections.ts`).
export function groupSectionKey(groupId: string): string {
  return `group:${groupId}`
}

export interface OrderedSection {
  key: string
  // The number of the place. For a virtual section with no stored order, the
  // number that its default place gives (`orderedSections`).
  order: number
  // True when the number is stored. False for a default place.
  stored: boolean
  groupId?: string
}

// The movable sections in order: the custom groups and the two virtual
// sections. Templates is not in it, because it keeps its place (Q-A 31.6).
//
// - A virtual section with no stored order takes its default place: Pinned
//   one below the smallest number, Ungrouped one above the largest. So a list
//   that nobody moved looks as before Unit 38B.
// - Then all sort by number, and by key for the same number. WHY the key:
//   two machines that write the same number see the same order.
export function orderedSections(groups: readonly GroupSummary[], virtual: VirtualSections): OrderedSection[] {
  const items: OrderedSection[] = groups.map((group) => ({ key: groupSectionKey(group.id), order: group.order, stored: true, groupId: group.id }))
  for (const key of VIRTUAL_SECTION_KEYS) {
    const order = virtual[key].order
    if (order !== undefined) items.push({ key, order, stored: true })
  }
  const numbers = items.map((item) => item.order)
  const low = numbers.length > 0 ? Math.min(...numbers) - 1 : 0
  const high = numbers.length > 0 ? Math.max(...numbers) + 1 : 1
  if (virtual.pinned.order === undefined) items.push({ key: "pinned", order: low, stored: false })
  if (virtual.ungrouped.order === undefined) items.push({ key: "ungrouped", order: high, stored: false })
  return items.sort((a, b) => a.order - b.order || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

function writeOrder(groups: GroupsMap, sections: SectionsMap, item: OrderedSection, order: number): void {
  if (item.groupId !== undefined) {
    const entry = groups.get(item.groupId)
    if (entry && entry.get("order") !== order) entry.set("order", order)
  } else if (isVirtualSectionKey(item.key) && sections.get(orderField(item.key)) !== order) {
    sections.set(orderField(item.key), order)
  }
}

// Moves the section `key` to the place `toIndex` among `visibleKeys`, the
// movable sections that the sidebar shows now, in their order. An empty
// Pinned section does not show, so it is not in `visibleKeys`. Returns false
// when nothing moved. The caller runs this inside one Yjs transaction.
//
// The rule follows `moveGroupEntry` of Unit 28A: the move writes one number
// between the numbers of the two new neighbours. WHY: two machines that move
// two different sections at the same time write two different keys, and both
// moves stay. Only when no number fits does the move number every section
// again, 0, 1, 2, and so on.
// WHY the default places get stored first: the default place of Ungrouped is
// "one above the largest number". A group that moves below Ungrouped gets a
// larger number, and a default Ungrouped then jumps below it again.
export function moveSectionEntry(groups: GroupsMap, sections: SectionsMap, visibleKeys: readonly string[], key: string, toIndex: number): boolean {
  const all = orderedSections(listGroups(groups), readVirtualSections(sections))
  const visibleSet = new Set(visibleKeys)
  const visible = all.filter((item) => visibleSet.has(item.key))
  const from = visible.findIndex((item) => item.key === key)
  if (from < 0) return false
  const target = Math.max(0, Math.min(visible.length - 1, toIndex))
  if (target === from) return false
  // WHY only the shown sections: a hidden empty Pinned keeps its default
  // "one below the smallest number", so it stays on top when it shows again.
  for (const item of visible) if (!item.stored) writeOrder(groups, sections, item, item.order)
  const [moved] = visible.splice(from, 1)
  if (!moved) return false
  visible.splice(target, 0, moved)
  const before = visible[target - 1] ?? null
  const after = visible[target + 1] ?? null
  const order = orderBetween(before?.order ?? null, after?.order ?? null)
  if (order !== null) {
    writeOrder(groups, sections, moved, order)
    return true
  }
  // No number fits: number all sections again in the new order. A hidden
  // section keeps its place next to the same neighbour.
  const rest = all.filter((item) => item.key !== key)
  const at = before === null ? rest.findIndex((item) => item.key === after?.key) : rest.findIndex((item) => item.key === before.key) + 1
  rest.splice(Math.max(0, at), 0, moved)
  rest.forEach((item, index) => writeOrder(groups, sections, item, index))
  return true
}

// Sets or clears the color tag of a virtual section. The same rules as the
// tag of a group (`setGroupColorTagEntry`): false when nothing changed.
export function setVirtualColorTagEntry(sections: SectionsMap, key: VirtualSectionKey, color: ColorName | null): boolean {
  const field = colorField(key)
  const now = sections.get(field)
  if (color === null) {
    if (now === undefined) return false
    sections.delete(field)
    return true
  }
  if (!isColorTag(color) || now === color) return false
  sections.set(field, color)
  return true
}

// A new group goes after the last group, as before Unit 38B. `createGroupEntry`
// gives it "the last group + 1". When a stored virtual section sits right
// after the last group at that number or below it, the new group gets a
// number between the two, so it shows above that section and not below it.
// The caller runs this in the transaction of the create, for a NEW group only.
// WHY only the number of the new group: the order of the other groups stays,
// so the 34G rule "the first group in sidebar order" sees the same groups.
export function placeNewGroupEntry(groups: GroupsMap, sections: SectionsMap, id: string): boolean {
  const entry = groups.get(id)
  if (!entry) return false
  const all = orderedSections(
    listGroups(groups).filter((group) => group.id !== id),
    readVirtualSections(sections),
  )
  let lastGroup = -1
  all.forEach((item, index) => {
    if (item.groupId !== undefined) lastGroup = index
  })
  if (lastGroup < 0) return false
  const last = all[lastGroup] as OrderedSection
  const next = all[lastGroup + 1]
  const order = entry.get("order")
  if (next === undefined || typeof order !== "number" || order < next.order || (order === next.order && groupSectionKey(id) < next.key)) return false
  const between = orderBetween(last.order, next.order)
  if (between === null) return false
  entry.set("order", between)
  return true
}
