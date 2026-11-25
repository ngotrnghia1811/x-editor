import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { validateRoomName } from "./room-name"

// Unit 24B, S2: the hub trash. A room delete (`server.ts`,
// `DELETE /rooms/:name`) moves the Yjs state of the room into this folder
// instead of removing it. The hub keeps each item for 30 days, then purges
// it at start and on a timer. The user can list the trash and restore an
// item as a NEW room (`POST /trash/:id/restore`).
//
// One item is two files in `<dataDir>/trash/`:
// - `<id>.ybin`, the whole Yjs state of the room, the same format as a room
//   file (`persistence.ts`).
// - `<id>.json`, the facts of the item: the old room name, the delete time,
//   and the index fields that the editor sent with the delete (title, title
//   flag, the two times, the pin, the former ids, the group, the template
//   mark, the daily date, and since Unit 34D the color tag).
// WHY two files: a list reads the small JSON files only, never the state.
// The state file is written first and the JSON file last, each through a
// temporary name and a rename, so a listed item always has its state. A
// crash between the two writes leaves a state file with no JSON file. The
// purge removes such a file after the same 30 days, by its file time.

export const TRASH_DIR_NAME = "trash"
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
// One purge an hour is enough for a limit of 30 days, and it costs one
// folder read.
export const TRASH_PURGE_INTERVAL_MS = 60 * 60 * 1000

// The longest title the hub keeps. A title longer than this did not come
// from the editor title field.
const MAX_TITLE_LENGTH = 1000

const TRASH_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// The index fields of a deleted document. `title` is null when the delete
// request carried none, for example from an editor build older than Unit
// 24B.
export interface TrashMetadata {
  title: string | null
  titleIsExplicit: boolean
  createdAt: number | null
  updatedAt: number | null
  pinned: boolean
  // Unit 27C, W3: the ids that the document had before this room, from
  // earlier restores. A restore answers with them and with the old room
  // name, so a link to any old id still finds the document.
  formerIds: string[]
  // Unit 27D, W2: the custom group, the template mark, and the daily date of
  // the document. A restore answers with them, and the editor puts the
  // document back into its group when the group still exists.
  groupId: string | null
  template: boolean
  dailyDate: string | null
  // Unit 34D, Q-A 9.7: the color tag of the document (Unit 34B), or null. A
  // restore answers with it, so the document keeps its tag.
  colorTag: TrashColorTag | null
}

// Unit 27D: the same shapes as the editor (`packages/editor/src/documents/
// index-fields.ts`).
const GROUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

// Unit 34D: the 9 names of `COLOR_NAMES` in `packages/editor/src/markdown/
// color-logic.ts`. WHY a copy: the hub does not import the editor. An
// unknown name reads as no tag, the rule of `isColorTag` in the editor.
export const TRASH_COLOR_TAGS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const
export type TrashColorTag = (typeof TRASH_COLOR_TAGS)[number]

export function isTrashColorTag(value: unknown): value is TrashColorTag {
  return typeof value === "string" && (TRASH_COLOR_TAGS as readonly string[]).includes(value)
}

// Unit 27C: the most former ids that the hub keeps, the same limit as the
// editor (`MAX_FORMER_IDS` in `packages/editor/src/documents/document-index.ts`).
export const MAX_FORMER_IDS = 20

export interface TrashEntry extends TrashMetadata {
  id: string
  room: string
  deletedAt: number
  // The time from which the purge removes this item.
  purgeAt: number
}

export const EMPTY_TRASH_METADATA: TrashMetadata = {
  title: null,
  titleIsExplicit: false,
  createdAt: null,
  updatedAt: null,
  pinned: false,
  formerIds: [],
  groupId: null,
  template: false,
  dailyDate: null,
  colorTag: null,
}

export function trashDir(dataDir: string): string {
  return path.join(dataDir, TRASH_DIR_NAME)
}

// WHY a strict pattern: the id becomes a file name, and the hub makes every
// id with `randomUUID`. Any other shape did not come from this hub.
export function isTrashId(value: unknown): value is string {
  return typeof value === "string" && TRASH_ID_PATTERN.test(value)
}

function statePath(dataDir: string, id: string): string {
  return path.join(trashDir(dataDir), `${id}.ybin`)
}

function entryPath(dataDir: string, id: string): string {
  return path.join(trashDir(dataDir), `${id}.json`)
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

// Reads the index fields from the body of a delete request. The body comes
// from the network, so every field is checked, and a missing or wrong field
// takes its empty value. Never throws.
export function parseTrashMetadata(value: unknown): TrashMetadata {
  if (typeof value !== "object" || value === null) return { ...EMPTY_TRASH_METADATA }
  const record = value as Record<string, unknown>
  const rawTitle = typeof record["title"] === "string" ? record["title"].trim() : ""
  return {
    title: rawTitle.length > 0 ? rawTitle.slice(0, MAX_TITLE_LENGTH) : null,
    titleIsExplicit: record["titleIsExplicit"] === true,
    createdAt: finiteOrNull(record["createdAt"]),
    updatedAt: finiteOrNull(record["updatedAt"]),
    pinned: record["pinned"] === true,
    formerIds: parseFormerIds(record["formerIds"]),
    groupId: typeof record["groupId"] === "string" && GROUP_ID_PATTERN.test(record["groupId"]) ? record["groupId"] : null,
    template: record["template"] === true,
    dailyDate: typeof record["dailyDate"] === "string" && DAILY_DATE_PATTERN.test(record["dailyDate"]) ? record["dailyDate"] : null,
    colorTag: isTrashColorTag(record["colorTag"]) ? record["colorTag"] : null,
  }
}

// Each former id must be a room name that this hub accepts, and not a
// reserved name. Any other item is left out.
function parseFormerIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids = value.filter((item): item is string => typeof item === "string" && validateRoomName(item).valid && !item.startsWith("__"))
  return [...new Set(ids)].slice(-MAX_FORMER_IDS)
}

function parseEntry(value: unknown, id: string): TrashEntry | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const room = record["room"]
  const deletedAt = finiteOrNull(record["deletedAt"])
  if (typeof room !== "string" || deletedAt === null) return null
  return { ...parseTrashMetadata(record), id, room, deletedAt, purgeAt: deletedAt + TRASH_RETENTION_MS }
}

async function writeFileAtomic(filePath: string, data: Uint8Array | string): Promise<void> {
  const temporary = `${filePath}.${randomUUID()}.tmp`
  await writeFile(temporary, data)
  await rename(temporary, filePath)
}

export interface NewTrashItem {
  room: string
  state: Uint8Array
  deletedAt: number
  metadata: TrashMetadata
}

export async function writeTrashItem(dataDir: string, item: NewTrashItem): Promise<TrashEntry> {
  const id = randomUUID()
  await mkdir(trashDir(dataDir), { recursive: true })
  await writeFileAtomic(statePath(dataDir, id), item.state)
  const stored = { room: item.room, deletedAt: item.deletedAt, ...item.metadata }
  await writeFileAtomic(entryPath(dataDir, id), `${JSON.stringify(stored)}\n`)
  return { ...item.metadata, id, room: item.room, deletedAt: item.deletedAt, purgeAt: item.deletedAt + TRASH_RETENTION_MS }
}

async function readEntry(dataDir: string, id: string): Promise<TrashEntry | null> {
  try {
    return parseEntry(JSON.parse(await readFile(entryPath(dataDir, id), "utf-8")), id)
  } catch {
    return null
  }
}

async function listNames(dataDir: string): Promise<string[]> {
  try {
    return await readdir(trashDir(dataDir))
  } catch {
    // No trash folder yet: nothing was ever deleted.
    return []
  }
}

// Newest delete first. An item with a broken JSON file is left out of the
// list, and the purge removes it by its file time.
export async function listTrash(dataDir: string): Promise<TrashEntry[]> {
  const entries: TrashEntry[] = []
  for (const name of await listNames(dataDir)) {
    if (!name.endsWith(".json")) continue
    const id = name.slice(0, -".json".length)
    if (!isTrashId(id)) continue
    const entry = await readEntry(dataDir, id)
    if (entry) entries.push(entry)
  }
  return entries.sort((a, b) => b.deletedAt - a.deletedAt)
}

export interface TrashItem {
  entry: TrashEntry
  state: Uint8Array
}

export async function readTrashItem(dataDir: string, id: string): Promise<TrashItem | null> {
  if (!isTrashId(id)) return null
  const entry = await readEntry(dataDir, id)
  if (!entry) return null
  try {
    return { entry, state: new Uint8Array(await readFile(statePath(dataDir, id))) }
  } catch {
    return null
  }
}

// Removes one item. The JSON file goes first, so the item leaves the list
// before its state goes.
export async function removeTrashItem(dataDir: string, id: string): Promise<void> {
  if (!isTrashId(id)) return
  await rm(entryPath(dataDir, id), { force: true })
  await rm(statePath(dataDir, id), { force: true })
}

// Removes every item that is 30 days old or older at `now`, and every file
// in the folder that belongs to no readable item and is that old by its
// file time (a crash between the two writes, or a temporary file). Returns
// the ids of the removed items. Never throws for one file: a file that
// cannot be removed stays for the next purge.
export async function purgeTrash(dataDir: string, now: number, retentionMs: number = TRASH_RETENTION_MS): Promise<string[]> {
  const purged: string[] = []
  const names = await listNames(dataDir)
  const liveIds = new Set<string>()
  for (const name of names) {
    if (!name.endsWith(".json")) continue
    const id = name.slice(0, -".json".length)
    if (!isTrashId(id)) continue
    const entry = await readEntry(dataDir, id)
    if (!entry) continue
    if (now - entry.deletedAt >= retentionMs) {
      try {
        await removeTrashItem(dataDir, id)
        purged.push(id)
      } catch {
        liveIds.add(id)
      }
    } else {
      liveIds.add(id)
    }
  }
  for (const name of names) {
    const id = name.split(".")[0] ?? ""
    if (liveIds.has(id) || purged.includes(id)) continue
    const filePath = path.join(trashDir(dataDir), name)
    try {
      const info = await stat(filePath)
      if (now - info.mtimeMs >= retentionMs) await rm(filePath, { force: true })
    } catch {
      // Gone already, or not readable. The next purge tries again.
    }
  }
  return purged
}
