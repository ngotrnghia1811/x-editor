import * as Y from "yjs"
import type { ColorName } from "../markdown/color-logic"
import type { DocumentsMap } from "./document-index"
import { isColorTag, isGroupId } from "./index-fields"

// Unit 27D, W2: the custom groups of the sidebar. They live in the same
// `__index` Yjs document as the document list, in one more map, `groups`,
// keyed by group id. Each value is a `Y.Map` with a name and an order. So
// a group reaches every machine and the iPad through the same sync as a
// document title. An older build never reads this map, and it ignores the
// `groupId` field of an entry, so it keeps working with a flat list.
//
// Each document entry names its group (`groupId` in `document-index.ts`).
// The group holds no list of documents. WHY: a document is then in one
// group at most, with no second list to keep in step.
//
// Pure operations on the two maps, like `document-index.ts`, so
// `tests/document-groups.test.ts` runs them on a bare `Y.Doc`.

export const GROUPS_MAP_NAME = "groups"

// The longest group name that the index keeps.
export const MAX_GROUP_NAME_LENGTH = 200

export type GroupEntry = Y.Map<unknown>
export type GroupsMap = Y.Map<GroupEntry>

export interface GroupSummary {
  id: string
  name: string
  // The place of the group in the sidebar, smallest first.
  order: number
  // Unit 34B: the color tag of the group, one of the 9 color names. The
  // sidebar tints the header and the rows of the group with it. Absent for a
  // group with no tag.
  colorTag?: ColorName
}

function readGroup(id: string, entry: GroupEntry): GroupSummary {
  const name = entry.get("name")
  const order = entry.get("order")
  const colorTag = entry.get("colorTag")
  return {
    id,
    name: typeof name === "string" && name.trim().length > 0 ? name : "Group",
    order: typeof order === "number" && Number.isFinite(order) ? order : 0,
    ...(isColorTag(colorTag) ? { colorTag } : {}),
  }
}

// The groups in sidebar order: the smallest order first, then the id, so
// two machines that made a group with the same order at the same time see
// the same order.
export function listGroups(groups: GroupsMap): GroupSummary[] {
  const summaries: GroupSummary[] = []
  groups.forEach((entry, id) => {
    if (isGroupId(id)) summaries.push(readGroup(id, entry))
  })
  return summaries.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function cleanGroupName(name: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, " ")
  return trimmed.length === 0 ? null : trimmed.slice(0, MAX_GROUP_NAME_LENGTH)
}

// Adds a group after the last group. Returns its id, or null for a blank
// name.
export function createGroupEntry(groups: GroupsMap, name: string, id: string = crypto.randomUUID()): string | null {
  const clean = cleanGroupName(name)
  if (clean === null || !isGroupId(id)) return null
  const last = listGroups(groups).at(-1)
  const entry: GroupEntry = new Y.Map()
  entry.set("name", clean)
  entry.set("order", last ? last.order + 1 : 0)
  entry.set("createdAt", Date.now())
  groups.set(id, entry)
  return id
}

export function renameGroupEntry(groups: GroupsMap, id: string, name: string): boolean {
  const entry = groups.get(id)
  const clean = cleanGroupName(name)
  if (!entry || clean === null || entry.get("name") === clean) return false
  entry.set("name", clean)
  return true
}

// Sets or clears the color tag of one group. The same rules as the tag of a
// document (`setDocumentColorTagEntry`): `false` when nothing changed.
export function setGroupColorTagEntry(groups: GroupsMap, id: string, color: ColorName | null): boolean {
  const entry = groups.get(id)
  if (!entry) return false
  const now = entry.get("colorTag")
  if (color === null) {
    if (now === undefined) return false
    entry.delete("colorTag")
    return true
  }
  if (!isColorTag(color) || now === color) return false
  entry.set("colorTag", color)
  return true
}

// Removes the group, and moves each of its documents that is still here to
// the list with no group. Never deletes a document. The caller runs this
// inside one Yjs transaction, so every machine sees the group and its
// members change together. A document that another machine moved into the
// group at the same time keeps an id that names no group, and the sidebar
// shows it with no group (`effectiveGroupId`).
// Unit 34B: the delete of a group from the sidebar first sends each of its
// documents to the Trash (`main.ts`), and calls this after that. So the
// documents that this call moves are the ones that a failed delete left.
export function deleteGroupEntry(groups: GroupsMap, documents: DocumentsMap, id: string): boolean {
  if (!groups.has(id)) return false
  documents.forEach((entry) => {
    if (entry.get("groupId") === id) entry.delete("groupId")
  })
  groups.delete(id)
  return true
}

// The order number for a group between `before` and `after` (the orders of
// its new neighbours, or null at an end). Null when no number fits between
// them, for example two neighbours with the same order.
export function orderBetween(before: number | null, after: number | null): number | null {
  if (before === null && after === null) return 0
  if (before === null) return (after as number) - 1
  if (after === null) return before + 1
  const middle = before + (after - before) / 2
  return middle > before && middle < after ? middle : null
}

// Moves one group to `toIndex` in the sidebar order. Returns false when
// nothing moved.
//
// Unit 28A: the move writes the order of the moved group only, a number
// between its new neighbours. WHY: two machines that move two different
// groups at the same time then write two different keys, so both moves
// stay after the sync. Two moves of the same group keep one of them, the
// same one on every machine. Only when no number fits between the two
// neighbours does the move write a new order for every group, 0, 1, 2, and
// so on. `listGroups` sorts by order and then by id, so every machine shows
// the same order after any sync.
export function moveGroupEntry(groups: GroupsMap, id: string, toIndex: number): boolean {
  const list = listGroups(groups)
  const from = list.findIndex((group) => group.id === id)
  if (from < 0) return false
  const target = Math.max(0, Math.min(list.length - 1, toIndex))
  if (target === from) return false
  const [moved] = list.splice(from, 1)
  if (!moved) return false
  list.splice(target, 0, moved)
  const order = orderBetween(list[target - 1]?.order ?? null, list[target + 1]?.order ?? null)
  if (order !== null) {
    groups.get(id)?.set("order", order)
    return true
  }
  list.forEach((group, index) => {
    const entry = groups.get(group.id)
    if (entry && entry.get("order") !== index) entry.set("order", index)
  })
  return true
}

// The group that a document shows in: its own group when that group exists,
// else null (no group).
export function effectiveGroupId(groupId: string | undefined, groups: ReadonlySet<string>): string | null {
  return groupId !== undefined && groups.has(groupId) ? groupId : null
}
