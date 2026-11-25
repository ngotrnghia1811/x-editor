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

// Unit 34G: the key that two group names share when they name the same
// folder. No case and NFC, the same compare as `pathKey` of the desktop
// plan, because the disk of macOS compares names the same way. Null for a
// blank name.
export function groupNameKey(name: string): string | null {
  const clean = cleanGroupName(name)
  return clean === null ? null : clean.normalize("NFC").toLowerCase()
}

// Unit 34G: the id of the group that a new folder makes. It comes from the
// name key only. WHY: two Macs that see the same new folder before the index
// syncs make the same key in the `groups` map, so Yjs keeps one group, and
// every document of both Macs names that one group. Two FNV-1a hashes of 32
// bits with two seeds give 16 hex digits, inside the shape of `isGroupId`.
export function folderGroupId(name: string): string | null {
  const key = groupNameKey(name)
  if (key === null) return null
  const hash = (seed: number): string => {
    let value = seed
    for (let index = 0; index < key.length; index += 1) {
      value ^= key.charCodeAt(index)
      value = Math.imul(value, 0x01000193) >>> 0
    }
    return value.toString(16).padStart(8, "0")
  }
  return `folder-${hash(0x811c9dc5)}${hash(0x9747b28c)}`
}

function isFolderGroup(id: string, name: string): boolean {
  return folderGroupId(name) === id
}

// Unit 34G: the group that a new folder with this name joins, or null. The
// group of the folder id wins, else the first group in sidebar order, which
// is the group that the desktop plan gives the folder name without " 2".
export function findGroupByName(groups: GroupsMap, name: string): string | null {
  const key = groupNameKey(name)
  if (key === null) return null
  const same = listGroups(groups).filter((group) => groupNameKey(group.name) === key)
  return (same.find((group) => isFolderGroup(group.id, group.name)) ?? same[0])?.id ?? null
}

// Unit 34G: the group of a new folder of the sync folder. A folder whose
// name equals a group joins that group (Q-A 20.2). Else the group gets the
// folder id. A folder id that a renamed group holds gives a random id.
export function createFolderGroupEntry(groups: GroupsMap, name: string): string | null {
  const joined = findGroupByName(groups, name)
  if (joined !== null) return joined
  const id = folderGroupId(name)
  if (id === null) return null
  return createGroupEntry(groups, name, groups.has(id) ? crypto.randomUUID() : id)
}

export interface GroupMerge {
  from: string
  into: string
}

// Unit 34G: the groups that join a folder group. When a name key holds the
// group of the folder id and other groups, each other group joins the folder
// group. This ends the race of a new folder on one Mac and a join on another
// Mac. Groups with the same name and no folder group stay apart. WHY: the
// user made them in the app on purpose, and they keep the " 2" folder names.
export function planGroupMerges(groups: GroupsMap): GroupMerge[] {
  const byKey = new Map<string, GroupSummary[]>()
  for (const group of listGroups(groups)) {
    const key = groupNameKey(group.name)
    if (key === null) continue
    byKey.set(key, [...(byKey.get(key) ?? []), group])
  }
  const merges: GroupMerge[] = []
  for (const same of byKey.values()) {
    const into = same.find((group) => isFolderGroup(group.id, group.name))
    if (!into) continue
    for (const group of same) if (group.id !== into.id) merges.push({ from: group.id, into: into.id })
  }
  return merges
}

// Unit 34G: moves every document of `from` into `into`, keeps the color tag
// of `from` when `into` has none, and removes `from`. Never deletes a
// document and never sends one to the Trash. The caller runs this inside one
// Yjs transaction.
export function mergeGroupEntry(groups: GroupsMap, documents: DocumentsMap, from: string, into: string): boolean {
  const source = groups.get(from)
  const target = groups.get(into)
  if (!source || !target || from === into) return false
  documents.forEach((entry) => {
    if (entry.get("groupId") === from) entry.set("groupId", into)
  })
  const colorTag = source.get("colorTag")
  if (isColorTag(colorTag) && !isColorTag(target.get("colorTag"))) target.set("colorTag", colorTag)
  groups.delete(from)
  return true
}

// The group that a document shows in: its own group when that group exists,
// else null (no group).
export function effectiveGroupId(groupId: string | undefined, groups: ReadonlySet<string>): string | null {
  return groupId !== undefined && groups.has(groupId) ? groupId : null
}
