import * as Y from "yjs"
import { createSyncClient, type SyncClient } from "@x-editor/sync"
import { INDEX_ROOM_NAME } from "../collab/room"
import { UNTITLED } from "./derive-title"
import type { ColorName } from "../markdown/color-logic"
import { createFolderGroupEntry, createGroupEntry, deleteGroupEntry, GROUPS_MAP_NAME, listGroups, mergeGroupEntry, moveGroupEntry, planGroupMerges, renameGroupEntry, setGroupColorTagEntry, type GroupsMap, type GroupSummary } from "./document-groups"
import { isColorTag, isDailyDate, isDocumentIcon, isGroupId } from "./index-fields"
import { isOrderKey } from "./order-key"
import { moveSectionEntry, placeNewGroupEntry, readVirtualSections, SECTIONS_MAP_NAME, setVirtualColorTagEntry, type SectionsMap, type VirtualSectionKey, type VirtualSections } from "./section-order"

export { isColorTag, isDailyDate, isDocumentIcon, isGroupId }

// Section 2.2 of the brief: the document index is its own Yjs document, in
// the reserved `__index` room, holding one `documents` map keyed by
// document id. It rides the same hub WebSocket and the same IndexedDB
// cache every other document uses, so a new document appears on every
// machine with no page reload and no separate sync path to build.
export const DOCUMENTS_MAP_NAME = "documents"

// Section 2.6: "debounce it to at most one write every 5 seconds", so a
// typing session writes the index once per quiet period, not once per
// keystroke.
const BODY_CHANGE_DEBOUNCE_MS = 5000

export type DocumentEntry = Y.Map<unknown>
export type DocumentsMap = Y.Map<DocumentEntry>

export interface DocumentSummary {
  id: string
  title: string
  titleIsExplicit: boolean
  createdAt: number
  updatedAt: number
  // Unit 24A, O2: a pinned document stays at the top of the list. The flag
  // lives in the synced index entry, so a pin reaches every machine.
  pinned: boolean
  // Unit 27C, W3: the ids that this document had before. A trash restore
  // and the undo of a delete put a document into a NEW room, so a link to
  // the old id resolves to this entry (`resolveDocumentId`). The list
  // lives in the synced index entry, so every machine follows it. Absent
  // for a document that never changed its id.
  formerIds?: readonly string[]
  // Unit 27D, W2: the id of the custom group of this document
  // (`document-groups.ts`). Absent for a document with no group. An id that
  // names no group, for example after a delete of the group on another
  // machine, counts as no group.
  groupId?: string
  // Unit 27D: true for a template. The built-in "Templates" group of the
  // sidebar holds every template. Absent for a document that is not one.
  template?: boolean
  // Unit 27D: the local date "YYYY-MM-DD" of a daily note. The daily note of
  // a day is the entry with this field, not the entry with the title, so a
  // rename never makes a second note for the same day.
  dailyDate?: string
  // Unit 34B: the color tag of the row, one of the 9 color names. Absent for
  // a document with no tag. The sidebar tints the row with it. The field
  // lives in the synced index entry, so a tag reaches every machine and the
  // iPad. An older build reads named fields only, so it ignores this one.
  colorTag?: ColorName
  // Unit 38F: the icon of the row, one emoji (`isDocumentIcon`). Absent for a
  // row that shows the page icon. The field lives in the synced index entry,
  // never in the .md file, so an icon reaches every machine and the iPad. An
  // older build reads named fields only, so it ignores this one.
  icon?: string
  // Unit 38B: the keys of the Custom sort, one for each section that the
  // document had a place in (`order-key.ts`). The map key is the section key:
  // "pinned", "templates", "ungrouped", or "group:<id>". Absent when the
  // document has no key. An older build reads named fields only, so it ignores
  // them, and its writes of other fields keep them.
  orderKeys?: Readonly<Record<string, string>>
}

// Unit 38B: the field of an entry that holds the Custom key of one section.
// WHY one flat field for each section and not one map: two machines that place
// the document in two sections at the same time write two fields, and both
// places stay.
export const ORDER_FIELD_PREFIX = "order:"

export function orderField(sectionKey: string): string {
  return `${ORDER_FIELD_PREFIX}${sectionKey}`
}

// The section keys that can hold a Custom key. A field with another key reads
// as absent.
export function isOrderSectionKey(value: string): boolean {
  if (value === "pinned" || value === "templates" || value === "ungrouped") return true
  return value.startsWith("group:") && isGroupId(value.slice("group:".length))
}

function readOrderKeys(entry: DocumentEntry): { orderKeys?: Readonly<Record<string, string>> } {
  const keys: Record<string, string> = {}
  let found = false
  entry.forEach((value, field) => {
    if (!field.startsWith(ORDER_FIELD_PREFIX)) return
    const section = field.slice(ORDER_FIELD_PREFIX.length)
    if (!isOrderSectionKey(section) || !isOrderKey(value)) return
    keys[section] = value
    found = true
  })
  return found ? { orderKeys: keys } : {}
}

// Unit 27C: the most former ids that one entry keeps. WHY a limit: each
// restore adds one id, and a list with no limit grows with each delete and
// restore of the same document. 20 restores of one document is far more
// than normal use.
export const MAX_FORMER_IDS = 20

export interface CreateDocumentOptions {
  id?: string
  title?: string
  // Unit 27D: the date of a daily note.
  dailyDate?: string
}

function readSummary(id: string, entry: DocumentEntry): DocumentSummary {
  const title = entry.get("title")
  const createdAt = entry.get("createdAt")
  const updatedAt = entry.get("updatedAt")
  const groupId = entry.get("groupId")
  const dailyDate = entry.get("dailyDate")
  const colorTag = entry.get("colorTag")
  const icon = entry.get("icon")
  return {
    id,
    title: typeof title === "string" && title.length > 0 ? title : UNTITLED,
    titleIsExplicit: entry.get("titleIsExplicit") === true,
    createdAt: typeof createdAt === "number" ? createdAt : 0,
    updatedAt: typeof updatedAt === "number" ? updatedAt : 0,
    // WHY `=== true`: an entry that an older build wrote has no flag, and
    // it reads as not pinned.
    pinned: entry.get("pinned") === true,
    ...readFormerIds(entry.get("formerIds")),
    ...(isGroupId(groupId) ? { groupId } : {}),
    ...(entry.get("template") === true ? { template: true } : {}),
    ...(isDailyDate(dailyDate) ? { dailyDate } : {}),
    ...(isColorTag(colorTag) ? { colorTag } : {}),
    ...(isDocumentIcon(icon) ? { icon } : {}),
    ...readOrderKeys(entry),
  }
}

// WHY a check of each item: the entry comes from the network, from any
// build on any machine.
function readFormerIds(value: unknown): { formerIds?: readonly string[] } {
  if (!Array.isArray(value)) return {}
  const ids = value.filter((item): item is string => typeof item === "string" && item.length > 0)
  return ids.length > 0 ? { formerIds: ids } : {}
}

// Unit 27C: `snapshot` with `oldId` added to its former ids, newest last,
// with no repeat, and at most `MAX_FORMER_IDS` of them. The undo of a
// delete and a trash restore call this before they add the entry under
// its new id.
export function withFormerId(snapshot: DocumentSummary, oldId: string): DocumentSummary {
  const ids = [...(snapshot.formerIds ?? []).filter((id) => id !== oldId && id !== snapshot.id), oldId].slice(-MAX_FORMER_IDS)
  return { ...snapshot, formerIds: ids }
}

// ---------------------------------------------------------------------
// Pure operations on a `documents` map. Each one takes the map itself, not
// a client or a room, so `tests/document-index.test.ts` can exercise every
// one of them against a bare `Y.Doc`, with no `SyncClient` and no network.
// `createDocumentIndexClient` below is the only caller that binds them to
// a real, `__index`-room `SyncClient`.
// ---------------------------------------------------------------------

// Sorted newest-first, matching section 2.3's sidebar order. Unit 24A, O2:
// the pinned documents come first, newest-first among themselves, then the
// rest, newest-first.
export function listDocuments(documents: DocumentsMap): DocumentSummary[] {
  const summaries: DocumentSummary[] = []
  documents.forEach((entry, id) => summaries.push(readSummary(id, entry)))
  return summaries.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
}

export function createDocumentEntry(documents: DocumentsMap, options: CreateDocumentOptions = {}): string {
  const id = options.id ?? crypto.randomUUID()
  const trimmedTitle = options.title?.trim() ?? ""
  const now = Date.now()

  const entry: DocumentEntry = new Y.Map()
  entry.set("id", id)
  entry.set("title", trimmedTitle.length > 0 ? trimmedTitle : UNTITLED)
  entry.set("titleIsExplicit", trimmedTitle.length > 0)
  entry.set("createdAt", now)
  entry.set("updatedAt", now)
  if (isDailyDate(options.dailyDate)) entry.set("dailyDate", options.dailyDate)

  documents.set(id, entry)
  return id
}

// An explicit rename always wins over a derived title (section 2.6), which
// is exactly what setting `titleIsExplicit` to `true` here guarantees:
// `applyDerivedTitle` below refuses to touch a title once this flag is set.
export function renameDocumentEntry(documents: DocumentsMap, id: string, title: string): boolean {
  const entry = documents.get(id)
  if (!entry) return false
  const trimmed = title.trim()
  if (trimmed.length === 0) return false
  entry.set("title", trimmed)
  entry.set("titleIsExplicit", true)
  entry.set("updatedAt", Date.now())
  return true
}

// Round 22, title above the editor: an empty title field gives the title
// back to the document. The flag goes back to `false`, so section 2.6's
// derived title applies again, and `derivedTitle` is that title now (the
// first level-1 heading, or "Untitled"). Returns `false` when the id is not
// in the index, or when the title already follows the document.
export function clearExplicitTitleEntry(documents: DocumentsMap, id: string, derivedTitle: string): boolean {
  const entry = documents.get(id)
  if (!entry) return false
  if (entry.get("titleIsExplicit") !== true) return false
  const trimmed = derivedTitle.trim()
  entry.set("title", trimmed.length > 0 ? trimmed : UNTITLED)
  entry.set("titleIsExplicit", false)
  entry.set("updatedAt", Date.now())
  return true
}

// Unit 24A, O2: pins or unpins one document. WHY no `updatedAt` change: a
// pin is not an edit of the document, so the time in the sidebar stays.
// Returns `false` when the id is not in the index, or when the flag already
// has that value, so no empty Yjs update goes out.
export function setDocumentPinnedEntry(documents: DocumentsMap, id: string, pinned: boolean): boolean {
  const entry = documents.get(id)
  if (!entry) return false
  if ((entry.get("pinned") === true) === pinned) return false
  // WHY delete for unpin: an unpinned entry then looks the same as an entry
  // that was never pinned.
  if (pinned) entry.set("pinned", true)
  else entry.delete("pinned")
  return true
}

// Unit 27D, W2: marks one document as a template, or clears the mark. The
// same rules as the pin: no `updatedAt` change, a delete for "no", and
// `false` when nothing changed.
export function setDocumentTemplateEntry(documents: DocumentsMap, id: string, template: boolean): boolean {
  const entry = documents.get(id)
  if (!entry) return false
  if ((entry.get("template") === true) === template) return false
  if (template) entry.set("template", true)
  else entry.delete("template")
  return true
}

// Unit 34B: sets or clears the color tag of one document. The same rules as
// the pin: no `updatedAt` change, a delete for "no tag", and `false` when
// nothing changed. A name that is not one of the 9 colors changes nothing.
// WHY a per-field `set` on the entry: an older build that renames the same
// document writes its own fields only, so the tag stays.
export function setDocumentColorTagEntry(documents: DocumentsMap, id: string, color: ColorName | null): boolean {
  const entry = documents.get(id)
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

// Unit 38F: sets or clears the icon of one document. The same rules as the
// color tag: no `updatedAt` change, a delete for "no icon" (the row goes back
// to the page icon), and `false` when nothing changed. A value that is not one
// emoji (`isDocumentIcon`) changes nothing. WHY a per-field `set`: an older
// build that renames the same document writes its own fields only, so the icon
// stays.
export function setDocumentIconEntry(documents: DocumentsMap, id: string, icon: string | null): boolean {
  const entry = documents.get(id)
  if (!entry) return false
  const now = entry.get("icon")
  if (icon === null) {
    if (now === undefined) return false
    entry.delete("icon")
    return true
  }
  if (!isDocumentIcon(icon) || now === icon) return false
  entry.set("icon", icon)
  return true
}

// Unit 27D: puts one document into a custom group, or into no group with
// `groupId` null. The group keeps no list of its documents. Each entry
// names its group, so a document is in one group at most, and two machines
// that move the same document at the same time end with one group (the
// last write of Yjs wins). No `updatedAt` change: a move is not an edit.
export function setDocumentGroupEntry(documents: DocumentsMap, id: string, groupId: string | null): boolean {
  const entry = documents.get(id)
  if (!entry) return false
  const now = entry.get("groupId")
  if (groupId === null) {
    if (now === undefined) return false
    entry.delete("groupId")
    return true
  }
  if (!isGroupId(groupId) || now === groupId) return false
  entry.set("groupId", groupId)
  return true
}

// Unit 38B: writes the Custom keys of one section (`order-key.ts`
// `placeKeys`), one field for each document. An id that is not in the index
// and an invalid key change nothing. No `updatedAt` change: a move in the list
// is not an edit. Returns the count of fields that changed. The caller runs
// this inside one Yjs transaction.
export function setDocumentOrderKeysEntry(documents: DocumentsMap, sectionKey: string, keys: ReadonlyMap<string, string>): number {
  if (!isOrderSectionKey(sectionKey)) return 0
  const field = orderField(sectionKey)
  let changed = 0
  keys.forEach((key, id) => {
    const entry = documents.get(id)
    if (!entry || !isOrderKey(key) || entry.get(field) === key) return
    entry.set(field, key)
    changed++
  })
  return changed
}

// Unit 27D: the daily note of `date` ("YYYY-MM-DD"). When two machines made
// a note for the same day while they were apart, the index holds two
// entries with the same date after the sync. The rule: the oldest entry
// (the smallest `createdAt`, then the smallest id) is the daily note of
// that day, on every machine. The other entry stays a normal document.
export function findDailyNoteId(documents: DocumentsMap, date: string): string | null {
  let found: { id: string; createdAt: number } | null = null
  documents.forEach((entry, id) => {
    if (entry.get("dailyDate") !== date) return
    const raw = entry.get("createdAt")
    const createdAt = typeof raw === "number" ? raw : 0
    if (found === null || createdAt < found.createdAt || (createdAt === found.createdAt && id < found.id)) found = { id, createdAt }
  })
  return (found as { id: string } | null)?.id ?? null
}

export function deleteDocumentEntry(documents: DocumentsMap, id: string): void {
  documents.delete(id)
}

// Round 22, delete with undo: the index fields of one entry, read before
// the delete. `null` when the id is not in the index.
export function snapshotDocumentEntry(documents: DocumentsMap, id: string): DocumentSummary | null {
  const entry = documents.get(id)
  return entry ? readSummary(id, entry) : null
}

// Round 22, delete with undo: adds the entry of `snapshot` back under a NEW
// id, with the same title, the same title flag, and the same two times.
// The sidebar sorts by `updatedAt`, so the entry returns to its old place.
// WHY a new id: the delete already removed the old room from the hub and
// from the local copy of every machine, and those removals run on their
// own. A new room cannot meet a late removal of the old one.
// Unit 27D: `hasGroup` tells whether the group of the snapshot still
// exists. The rule for a delete undo, a trash restore, and a kept hub
// delete: the document goes back into its group when the group still
// exists, else it has no group. The template mark and the daily date stay.
export function restoreDocumentEntry(
  documents: DocumentsMap,
  snapshot: DocumentSummary,
  id: string = crypto.randomUUID(),
  hasGroup: (groupId: string) => boolean = () => false,
): string {
  const entry: DocumentEntry = new Y.Map()
  entry.set("id", id)
  entry.set("title", snapshot.title)
  entry.set("titleIsExplicit", snapshot.titleIsExplicit)
  entry.set("createdAt", snapshot.createdAt)
  entry.set("updatedAt", snapshot.updatedAt)
  // Unit 24A, O2: the undo of a delete keeps the pin.
  if (snapshot.pinned) entry.set("pinned", true)
  // Unit 27C: a link to an old id of the document still finds it.
  const formerIds = (snapshot.formerIds ?? []).filter((formerId) => formerId !== id)
  if (formerIds.length > 0) entry.set("formerIds", formerIds.slice(-MAX_FORMER_IDS))
  if (isGroupId(snapshot.groupId) && hasGroup(snapshot.groupId)) entry.set("groupId", snapshot.groupId)
  if (snapshot.template === true) entry.set("template", true)
  if (isDailyDate(snapshot.dailyDate)) entry.set("dailyDate", snapshot.dailyDate)
  // Unit 34B: the color tag stays.
  if (isColorTag(snapshot.colorTag)) entry.set("colorTag", snapshot.colorTag)
  // Unit 38F: the icon stays.
  if (isDocumentIcon(snapshot.icon)) entry.set("icon", snapshot.icon)
  // Unit 38B: the Custom places stay, so the undo of a delete puts the row back
  // where it was.
  for (const [section, key] of Object.entries(snapshot.orderKeys ?? {})) {
    if (isOrderSectionKey(section) && isOrderKey(key)) entry.set(orderField(section), key)
  }
  documents.set(id, entry)
  return id
}

// Unit 27C, W3: the id that a document link goes to now. The id itself
// while the index holds it. Else the entry that lists the id among its
// former ids, the newest such entry when more than one does. Null when no
// entry has the id, for example a document in the trash.
export function resolveDocumentId(documents: DocumentsMap, id: string): string | null {
  if (documents.has(id)) return id
  let found: string | null = null
  let foundUpdatedAt = -Infinity
  documents.forEach((entry, key) => {
    const formerIds = readFormerIds(entry.get("formerIds")).formerIds
    if (!formerIds?.includes(id)) return
    const updatedAt = entry.get("updatedAt")
    const time = typeof updatedAt === "number" ? updatedAt : 0
    if (found === null || time > foundUpdatedAt) {
      found = key
      foundUpdatedAt = time
    }
  })
  return found
}

// Unit 27C: every id that a link to this document can carry: its id now
// and its former ids.
export function documentAliases(documents: DocumentsMap, id: string): string[] {
  const entry = documents.get(id)
  return [id, ...(entry ? (readFormerIds(entry.get("formerIds")).formerIds ?? []) : [])]
}

export function touchUpdatedAt(documents: DocumentsMap, id: string): void {
  const entry = documents.get(id)
  if (!entry) return
  entry.set("updatedAt", Date.now())
}

// Section 2.6: a derived title only ever applies while the document has no
// explicit title of its own, and only ever writes when the derived value
// actually changed, so an unchanged heading does not add a no-op Yjs
// update on every debounce cycle.
export function applyDerivedTitle(documents: DocumentsMap, id: string, derivedTitle: string): void {
  const entry = documents.get(id)
  if (!entry) return
  if (entry.get("titleIsExplicit") === true) return
  if (entry.get("title") === derivedTitle) return
  entry.set("title", derivedTitle)
}

// Returns the ids of the entries that one change to the `documents` map
// removed. Round 18, part 2.5: `main.ts` deletes the local IndexedDB copy
// of each removed document, whether this machine or another machine
// deleted it. Yjs reports `action: "delete"` only for a key that existed
// before the change. A key added and removed inside one transaction, for
// example while an old IndexedDB history loads, reports nothing.
export function removedDocumentIds(event: Y.YMapEvent<DocumentEntry>): string[] {
  const removed: string[] = []
  event.changes.keys.forEach((change, key) => {
    if (change.action === "delete") removed.push(key)
  })
  return removed
}

export interface BodyChangeScheduler {
  // `deriveTitle` runs only once the debounce window actually elapses, not
  // on every keystroke, because reading `view.state.doc` is cheap but
  // still real work the caller should not repeat on every character typed.
  schedule(id: string, deriveTitle: () => string): void
  // Unit 38C: true when a timer was pending. A pane that closes while
  // another pane edits the same room hands the stamp over (see
  // `DocumentSessionOptions.handOffBodyChange`).
  cancel(id: string): boolean
}

export function createBodyChangeScheduler(documents: DocumentsMap): BodyChangeScheduler {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  return {
    schedule(id, deriveTitle): void {
      const existing = timers.get(id)
      if (existing) clearTimeout(existing)
      const timer = setTimeout(() => {
        timers.delete(id)
        applyDerivedTitle(documents, id, deriveTitle())
        touchUpdatedAt(documents, id)
      }, BODY_CHANGE_DEBOUNCE_MS)
      timers.set(id, timer)
    },
    cancel(id): boolean {
      const existing = timers.get(id)
      if (!existing) return false
      clearTimeout(existing)
      timers.delete(id)
      return true
    },
  }
}

// ---------------------------------------------------------------------
// The live client: one `SyncClient` bound to the reserved `__index` room,
// kept open for the whole page session. Section 2.4 requires the switch
// between two open documents to leave this connection alone.
// ---------------------------------------------------------------------

export interface DocumentIndexClient {
  readonly syncClient: SyncClient
  readonly documents: DocumentsMap
  // Unit 27D, W2: the custom groups (`document-groups.ts`).
  readonly groups: GroupsMap
  // Unit 38B: the color tag and the place of Pinned and Ungrouped
  // (`section-order.ts`).
  readonly sections: SectionsMap
  whenReady(): Promise<void>
  list(): DocumentSummary[]
  listGroups(): GroupSummary[]
  virtualSections(): VirtualSections
  // Calls `listener` after each change of the documents, the groups, or the
  // sections.
  subscribe(listener: () => void): () => void
  // Calls `listener` with the ids of documents that left the index, after
  // a local delete or a delete synced from another machine.
  onDocumentsRemoved(listener: (ids: string[]) => void): () => void
  createDocument(title?: string, options?: CreateDocumentOptions): string
  renameDocument(id: string, title: string): boolean
  clearExplicitTitle(id: string, derivedTitle: string): boolean
  setDocumentPinned(id: string, pinned: boolean): boolean
  // Unit 27D: the template mark, the group of a document, and the groups.
  setDocumentTemplate(id: string, template: boolean): boolean
  setDocumentGroup(id: string, groupId: string | null): boolean
  // Unit 34B: the color tag of a document and of a custom group, or null for
  // no tag.
  setDocumentColorTag(id: string, color: ColorName | null): boolean
  setGroupColorTag(id: string, color: ColorName | null): boolean
  // Unit 38F: the emoji icon of a document, or null for the page icon.
  setDocumentIcon(id: string, icon: string | null): boolean
  createGroup(name: string): string | null
  // Unit 34G: the group of a new folder of the sync folder. It joins a group
  // with the same name, else makes the group of the folder id.
  createFolderGroup(name: string): string | null
  renameGroup(id: string, name: string): boolean
  deleteGroup(id: string): boolean
  moveGroup(id: string, toIndex: number): boolean
  // Unit 38B: moves one section (a group, "pinned", or "ungrouped") to a place
  // among the movable sections that the sidebar shows (`moveSectionEntry`).
  moveSection(visibleKeys: readonly string[], key: string, toIndex: number): boolean
  setSectionColorTag(key: VirtualSectionKey, color: ColorName | null): boolean
  // Unit 38B: the Custom keys of one section (`setDocumentOrderKeysEntry`).
  placeDocuments(sectionKey: string, keys: ReadonlyMap<string, string>): number
  findDailyNote(date: string): string | null
  deleteDocument(id: string): void
  snapshotDocument(id: string): DocumentSummary | null
  restoreDocument(snapshot: DocumentSummary, id?: string): string
  // Unit 27C, W3: see `resolveDocumentId` and `documentAliases`.
  resolveDocumentId(id: string): string | null
  documentAliases(id: string): string[]
  scheduleBodyChange(id: string, deriveTitle: () => string): void
  cancelBodyChange(id: string): boolean
  destroy(): Promise<void>
}

// Unit 34G: joins each group with the name of a folder group into that
// folder group (`planGroupMerges`), after every change of the groups. It
// runs one microtask later, outside the observer, in one transaction. Every
// machine computes the same merges, so two machines that merge at the same
// time write the same values. Returns a stop function for tests.
export function watchGroupMerges(doc: Y.Doc, groups: GroupsMap, documents: DocumentsMap): () => void {
  let queued = false
  const run = (): void => {
    queued = false
    const merges = planGroupMerges(groups)
    if (merges.length === 0) return
    doc.transact(() => {
      for (const merge of merges) mergeGroupEntry(groups, documents, merge.from, merge.into)
    })
  }
  const handler = (): void => {
    if (queued) return
    queued = true
    queueMicrotask(run)
  }
  groups.observeDeep(handler)
  handler()
  return () => groups.unobserveDeep(handler)
}

export function createDocumentIndexClient(): DocumentIndexClient {
  // Unit 24A fix: the unload journal keeps an index change (a pin, a rename,
  // a delete) that is less than one IndexedDB commit old when the page
  // reloads or closes (`@x-editor/sync`, `unload-journal.ts`).
  const syncClient = createSyncClient({ room: INDEX_ROOM_NAME, unloadJournal: true })
  const documents: DocumentsMap = syncClient.doc.getMap(DOCUMENTS_MAP_NAME)
  const groups: GroupsMap = syncClient.doc.getMap(GROUPS_MAP_NAME)
  const sections: SectionsMap = syncClient.doc.getMap(SECTIONS_MAP_NAME)
  const scheduler = createBodyChangeScheduler(documents)
  watchGroupMerges(syncClient.doc, groups, documents)

  return {
    syncClient,
    documents,
    groups,
    sections,

    whenReady(): Promise<void> {
      return syncClient.whenIndexedDbSynced
    },

    list(): DocumentSummary[] {
      return listDocuments(documents)
    },

    listGroups(): GroupSummary[] {
      return listGroups(groups)
    },

    virtualSections(): VirtualSections {
      return readVirtualSections(sections)
    },

    // `observeDeep` catches both a change to the `documents` map itself
    // (an entry added or removed) and a change inside one nested entry
    // (a rename, a derived-title update, a timestamp bump), which is
    // exactly the set of changes the sidebar needs to repaint for.
    // Unit 27D: the groups map too, for the group sections of the sidebar.
    // A change inside one transaction that touches both maps, for example
    // a group delete, calls `listener` twice.
    subscribe(listener: () => void): () => void {
      const handler = (): void => listener()
      documents.observeDeep(handler)
      groups.observeDeep(handler)
      sections.observe(handler)
      return () => {
        documents.unobserveDeep(handler)
        groups.unobserveDeep(handler)
        sections.unobserve(handler)
      }
    },

    // `observe`, not `observeDeep`: an entry leaves the index only through
    // a key change on the `documents` map itself.
    onDocumentsRemoved(listener: (ids: string[]) => void): () => void {
      const handler = (event: Y.YMapEvent<DocumentEntry>): void => {
        const ids = removedDocumentIds(event)
        if (ids.length > 0) listener(ids)
      }
      documents.observe(handler)
      return () => documents.unobserve(handler)
    },

    createDocument(title, options = {}): string {
      return createDocumentEntry(documents, { ...options, ...(title ? { title } : {}) })
    },

    renameDocument(id, title) {
      return renameDocumentEntry(documents, id, title)
    },

    clearExplicitTitle(id, derivedTitle) {
      return clearExplicitTitleEntry(documents, id, derivedTitle)
    },

    setDocumentPinned(id, pinned) {
      return setDocumentPinnedEntry(documents, id, pinned)
    },

    setDocumentTemplate(id, template) {
      return setDocumentTemplateEntry(documents, id, template)
    },

    setDocumentGroup(id, groupId) {
      // WHY the check: a move into a group that another machine just
      // deleted does nothing.
      if (groupId !== null && !groups.has(groupId)) return false
      return setDocumentGroupEntry(documents, id, groupId)
    },

    setDocumentColorTag(id, color) {
      return setDocumentColorTagEntry(documents, id, color)
    },

    setDocumentIcon(id, icon) {
      return setDocumentIconEntry(documents, id, icon)
    },
    setGroupColorTag(id, color) {
      return setGroupColorTagEntry(groups, id, color)
    },

    // Unit 38B: a new group shows above a moved Ungrouped section that follows
    // the last group (`placeNewGroupEntry`).
    createGroup(name) {
      let id: string | null = null
      syncClient.doc.transact(() => {
        id = createGroupEntry(groups, name)
        if (id !== null) placeNewGroupEntry(groups, sections, id)
      })
      return id
    },

    // WHY the check of the ids before: a folder that joins a group that exists
    // must not move that group (34G).
    createFolderGroup(name) {
      let id: string | null = null
      syncClient.doc.transact(() => {
        const before = new Set(groups.keys())
        id = createFolderGroupEntry(groups, name)
        if (id !== null && !before.has(id)) placeNewGroupEntry(groups, sections, id)
      })
      return id
    },

    renameGroup(id, name) {
      return renameGroupEntry(groups, id, name)
    },

    deleteGroup(id) {
      let deleted = false
      syncClient.doc.transact(() => {
        deleted = deleteGroupEntry(groups, documents, id)
      })
      return deleted
    },

    moveGroup(id, toIndex) {
      let moved = false
      syncClient.doc.transact(() => {
        moved = moveGroupEntry(groups, id, toIndex)
      })
      return moved
    },

    moveSection(visibleKeys, key, toIndex) {
      let moved = false
      syncClient.doc.transact(() => {
        moved = moveSectionEntry(groups, sections, visibleKeys, key, toIndex)
      })
      return moved
    },

    setSectionColorTag(key, color) {
      return setVirtualColorTagEntry(sections, key, color)
    },

    placeDocuments(sectionKey, keys) {
      let changed = 0
      syncClient.doc.transact(() => {
        changed = setDocumentOrderKeysEntry(documents, sectionKey, keys)
      })
      return changed
    },

    findDailyNote(date) {
      return findDailyNoteId(documents, date)
    },

    deleteDocument(id): void {
      scheduler.cancel(id)
      deleteDocumentEntry(documents, id)
    },

    snapshotDocument(id) {
      return snapshotDocumentEntry(documents, id)
    },

    restoreDocument(snapshot, id) {
      return restoreDocumentEntry(documents, snapshot, id, (groupId) => groups.has(groupId))
    },

    resolveDocumentId(id) {
      return resolveDocumentId(documents, id)
    },

    documentAliases(id) {
      return documentAliases(documents, id)
    },

    scheduleBodyChange(id, deriveTitle): void {
      scheduler.schedule(id, deriveTitle)
    },

    cancelBodyChange(id): boolean {
      return scheduler.cancel(id)
    },

    // Section 2.4: "Keep the index connection ALIVE across a switch. Do
    // not tear down the __index provider." Nothing in this module calls
    // this during a document switch. It exists only for a full page
    // teardown, which this application never triggers today (a page
    // unload discards everything anyway), and for tests.
    async destroy(): Promise<void> {
      await syncClient.destroy()
    },
  }
}
