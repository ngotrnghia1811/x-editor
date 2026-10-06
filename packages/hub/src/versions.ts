import { createHash, randomBytes, randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { gunzip, gzip } from "node:zlib"
import * as Y from "yjs"
import { validateRoomName } from "./room-name"

// Unit 27B, S4: the version history of each document room. The hub saves
// the whole Yjs state of a room as a version while the user edits, when the
// room leaves memory, and before a restore. The editor lists the versions,
// shows one with its changes, and puts the text of one back.
//
// One version is two files in `<dataDir>/versions/<room>/`, where `<room>`
// is the room name through `encodeURIComponent`, the same rule as the room
// file (`persistence.ts`):
// - `<id>.ybin.gz`, the whole Yjs state of the room, gzip compressed.
// - `<id>.json`, the facts of the version: the room, the time, the reason,
//   the size, the length of the text, and a hash of the state.
// WHY gzip: a Yjs state holds the text almost as it is, and gzip makes it
// 4 to 10 times smaller (`tests/versions.test.ts` measures it). The cap of
// 500 MB then holds many more versions. `node:zlib` adds no dependency.
// WHY two files: the same reason as the trash (`trash.ts`). A list reads the
// small JSON files only. The state file is written first and the JSON file
// last, each through a temporary name and a rename, so a listed version
// always has its state.
// WHY the whole state and not only the text: a restore then has every
// detail of the old document, and the file has the same format as a room
// file, so the same tools read it.

export const VERSIONS_DIR_NAME = "versions"

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS

// The save gap: a room that changed gets a new version this long after the
// first change since its last version (`server.ts`).
export const VERSION_GAP_MS = 10 * MINUTE_MS
// One thinning pass an hour, the same rhythm as the trash purge.
export const VERSION_THIN_INTERVAL_MS = HOUR_MS
// The most disk space that all versions of all rooms take together.
export const VERSION_CAP_BYTES = 500 * 1024 * 1024
// A version older than this goes in every case.
export const VERSION_RETENTION_MS = 90 * DAY_MS
// A state file with no JSON file, or a temporary file, goes after this
// time. A crash between the two writes leaves such a file.
const ORPHAN_AGE_MS = DAY_MS

// The tiers of the thinning, the same as Time Machine: one version for
// each 10 minutes for 1 day, one for each hour for 7 days, and one for
// each day for 90 days. A tier holds the versions younger than `maxAgeMs`
// that no earlier tier holds.
export interface VersionTier {
  maxAgeMs: number
  bucketMs: number
}

export const VERSION_TIERS: readonly VersionTier[] = [
  { maxAgeMs: DAY_MS, bucketMs: 10 * MINUTE_MS },
  { maxAgeMs: 7 * DAY_MS, bucketMs: HOUR_MS },
  { maxAgeMs: VERSION_RETENTION_MS, bucketMs: DAY_MS },
]

// Why the hub saved a version:
// - "edit": the save gap ended while the room changed.
// - "close": the room left memory, or the hub closed, with a change that no
//   version holds.
// - "restore": the editor asked for it before a restore, so the restore can
//   be undone with this version.
export type VersionReason = "edit" | "close" | "restore"

const VERSION_REASONS: readonly VersionReason[] = ["edit", "close", "restore"]

export interface VersionEntry {
  id: string
  room: string
  createdAt: number
  reason: VersionReason
  // The size of the compressed state file.
  bytes: number
  // The number of characters of the text, or null when the state did not
  // parse.
  chars: number | null
  // The SHA-256 of the state, so the hub sees a state that a version holds
  // already.
  hash: string
}

export interface VersionItem {
  entry: VersionEntry
  state: Uint8Array
}

// `<ms since 1970, 13 digits>-<8 hex digits>`. The time first, so the names
// sort by time. WHY a strict pattern: the id becomes a file name, and the
// hub makes every id itself.
const VERSION_ID_PATTERN = /^\d{13}-[0-9a-f]{8}$/

export function isVersionId(value: unknown): value is string {
  return typeof value === "string" && VERSION_ID_PATTERN.test(value)
}

// The rooms that get versions: every room that the hub accepts, except the
// reserved rooms of the editor (`__index`, `__files`, see
// `packages/editor/src/collab/room.ts`). WHY no versions for them: they
// hold the document list and the file list, which change with each edit
// of any document, and a restore of them is not a feature. WHY "." and
// "..": `encodeURIComponent` keeps them as they are, and as a folder name
// they point at the versions folder or the data folder.
export function isVersionRoom(room: unknown): room is string {
  return typeof room === "string" && validateRoomName(room).valid && room !== "." && room !== ".." && !room.startsWith("__")
}

export function versionsDir(dataDir: string): string {
  return path.join(dataDir, VERSIONS_DIR_NAME)
}

// Throws for a room that `isVersionRoom` refuses, and for a folder outside
// the versions folder. The routes check the name first, so this is a second
// guard against path traversal.
export function roomVersionsDir(dataDir: string, room: string): string {
  if (!isVersionRoom(room)) throw new Error("This room has no versions.")
  const root = path.resolve(versionsDir(dataDir))
  const folder = path.resolve(root, encodeURIComponent(room))
  if (path.dirname(folder) !== root) throw new Error("This room has no versions.")
  return folder
}

function statePath(folder: string, id: string): string {
  return path.join(folder, `${id}.ybin.gz`)
}

function entryPath(folder: string, id: string): string {
  return path.join(folder, `${id}.json`)
}

export function hashState(state: Uint8Array): string {
  return createHash("sha256").update(state).digest("hex")
}

// The number of characters of the document text: the text nodes of the XML
// fragment that Milkdown binds (`prosemirror`), and one line break for each
// block, the same count as the search text of the editor
// (`packages/editor/src/search/plain-text.ts`). Null when the state does
// not parse.
export function textLength(state: Uint8Array): number | null {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    return lengthOf(doc.getXmlFragment("prosemirror"))
  } catch {
    return null
  } finally {
    doc.destroy()
  }
}

function lengthOf(node: Y.XmlFragment | Y.XmlElement | Y.XmlText | Y.XmlHook): number {
  if (node instanceof Y.XmlText) return node.length
  if (node instanceof Y.XmlHook) return 0
  let total = node instanceof Y.XmlElement ? 1 : 0
  for (const child of node.toArray()) total += lengthOf(child)
  return total
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function parseEntry(value: unknown, id: string): VersionEntry | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  const room = record["room"]
  const createdAt = finiteOrNull(record["createdAt"])
  const bytes = finiteOrNull(record["bytes"])
  const reason = record["reason"]
  const hash = record["hash"]
  if (typeof room !== "string" || createdAt === null || bytes === null || typeof hash !== "string") return null
  if (!VERSION_REASONS.includes(reason as VersionReason)) return null
  return { id, room, createdAt, reason: reason as VersionReason, bytes, chars: finiteOrNull(record["chars"]), hash }
}

async function writeFileAtomic(filePath: string, data: Uint8Array | string): Promise<void> {
  const temporary = `${filePath}.${randomUUID()}.tmp`
  await writeFile(temporary, data)
  await rename(temporary, filePath)
}

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

export interface NewVersion {
  room: string
  state: Uint8Array
  createdAt: number
  reason: VersionReason
}

export async function writeVersion(dataDir: string, version: NewVersion): Promise<VersionEntry> {
  const folder = roomVersionsDir(dataDir, version.room)
  const id = `${String(Math.max(0, Math.floor(version.createdAt))).padStart(13, "0")}-${randomBytes(4).toString("hex")}`
  const compressed = await gzipAsync(version.state)
  const entry: VersionEntry = {
    id,
    room: version.room,
    createdAt: version.createdAt,
    reason: version.reason,
    bytes: compressed.length,
    chars: textLength(version.state),
    hash: hashState(version.state),
  }
  await mkdir(folder, { recursive: true })
  await writeFileAtomic(statePath(folder, id), compressed)
  const stored = { room: entry.room, createdAt: entry.createdAt, reason: entry.reason, bytes: entry.bytes, chars: entry.chars, hash: entry.hash }
  await writeFileAtomic(entryPath(folder, id), `${JSON.stringify(stored)}\n`)
  return entry
}

async function readEntry(folder: string, id: string): Promise<VersionEntry | null> {
  try {
    return parseEntry(JSON.parse(await readFile(entryPath(folder, id), "utf-8")), id)
  } catch {
    return null
  }
}

async function listNames(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch {
    // No folder yet: the room has no version.
    return []
  }
}

async function readEntries(folder: string): Promise<VersionEntry[]> {
  const entries: VersionEntry[] = []
  for (const name of await listNames(folder)) {
    if (!name.endsWith(".json")) continue
    const id = name.slice(0, -".json".length)
    if (!isVersionId(id)) continue
    const entry = await readEntry(folder, id)
    if (entry) entries.push(entry)
  }
  return entries
}

// Newest first. A version with a broken JSON file is left out, and the
// thinning removes its files after a day.
export async function listVersions(dataDir: string, room: string): Promise<VersionEntry[]> {
  if (!isVersionRoom(room)) return []
  const entries = await readEntries(roomVersionsDir(dataDir, room))
  return entries.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
}

export async function newestVersion(dataDir: string, room: string): Promise<VersionEntry | null> {
  return (await listVersions(dataDir, room))[0] ?? null
}

export async function readVersion(dataDir: string, room: string, id: string): Promise<VersionItem | null> {
  if (!isVersionRoom(room) || !isVersionId(id)) return null
  const folder = roomVersionsDir(dataDir, room)
  const entry = await readEntry(folder, id)
  if (!entry) return null
  try {
    return { entry, state: new Uint8Array(await gunzipAsync(await readFile(statePath(folder, id)))) }
  } catch {
    return null
  }
}

// Removes one version. The JSON file goes first, so the version leaves the
// list before its state goes.
async function removeVersionFiles(folder: string, id: string): Promise<void> {
  await rm(entryPath(folder, id), { force: true })
  await rm(statePath(folder, id), { force: true })
}

// Unit 27B: moves every version of `from` to `to`. A restore from the trash
// and the undo of a delete give the document a NEW room name, and its
// history goes with it. Each version keeps its id, because an id holds the
// time and random digits, so two rooms cannot hold the same id. Never
// throws for one file: a file that does not move stays for the thinning.
export async function moveVersions(dataDir: string, from: string, to: string): Promise<number> {
  if (!isVersionRoom(from) || !isVersionRoom(to) || from === to) return 0
  const source = roomVersionsDir(dataDir, from)
  const target = roomVersionsDir(dataDir, to)
  const names = await listNames(source)
  if (names.length === 0) return 0
  await mkdir(target, { recursive: true })
  let moved = 0
  // The state files first and the JSON files last, so a moved version that
  // is listed always has its state.
  const ordered = [...names.filter((name) => !name.endsWith(".json")), ...names.filter((name) => name.endsWith(".json"))]
  for (const name of ordered) {
    try {
      await rename(path.join(source, name), path.join(target, name))
      if (name.endsWith(".json")) moved += 1
    } catch {
      // The thinning removes a leftover file later.
    }
  }
  await rmdir(source).catch(() => {})
  return moved
}

// The pure rule of the tiers. Returns the ids to remove from the versions
// of ONE room at `now`:
// - every version that is 90 days old or older,
// - in each tier, every version except the newest of its time bucket. A
//   bucket is a 10-minute, 1-hour, or 1-day slot of the clock, by the time
//   of the version.
// A version with reason "restore" that is younger than 1 day always stays.
// WHY: the user undoes a restore with that version, and a version that the
// room saves a few minutes after the restore lands in the same 10-minute
// slot.
export function versionsToThin(entries: readonly VersionEntry[], now: number, tiers: readonly VersionTier[] = VERSION_TIERS): Set<string> {
  const remove = new Set<string>()
  const newestOfBucket = new Map<string, VersionEntry>()
  const lastTier = tiers[tiers.length - 1]
  const retentionMs = lastTier ? lastTier.maxAgeMs : VERSION_RETENTION_MS
  for (const entry of entries) {
    const age = Math.max(0, now - entry.createdAt)
    if (age >= retentionMs) {
      remove.add(entry.id)
      continue
    }
    const tierIndex = tiers.findIndex((tier) => age < tier.maxAgeMs)
    const tier = tiers[tierIndex]
    if (!tier) continue
    if (tierIndex === 0 && entry.reason === "restore") continue
    const key = `${tierIndex}:${Math.floor(entry.createdAt / tier.bucketMs)}`
    const kept = newestOfBucket.get(key)
    if (!kept) {
      newestOfBucket.set(key, entry)
    } else if (entry.createdAt > kept.createdAt || (entry.createdAt === kept.createdAt && entry.id > kept.id)) {
      remove.add(kept.id)
      newestOfBucket.set(key, entry)
    } else {
      remove.add(entry.id)
    }
  }
  return remove
}

export interface ThinOptions {
  capBytes?: number
  tiers?: readonly VersionTier[]
}

export interface ThinResult {
  // `<room>/<id>` of each removed version.
  removed: string[]
  // The disk space of all versions after the pass.
  totalBytes: number
}

async function fileSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size
  } catch {
    return 0
  }
}

async function listRoomFolders(dataDir: string): Promise<string[]> {
  try {
    const entries = await readdir(versionsDir(dataDir), { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch {
    return []
  }
}

// One thinning pass over the versions of every room:
// 1. the tiers (`versionsToThin`),
// 2. the files that belong to no readable version and are 1 day old,
// 3. the cap: while all versions take more than `capBytes`, the oldest
//    version goes first. The newest version of each room always stays, so
//    each document keeps one version.
// Never throws for one file: a file that cannot be removed stays for the
// next pass.
export async function thinVersions(dataDir: string, now: number, options: ThinOptions = {}): Promise<ThinResult> {
  const capBytes = options.capBytes ?? VERSION_CAP_BYTES
  const removed: string[] = []
  type Kept = { folder: string; folderName: string; entry: VersionEntry; size: number; newest: boolean }
  const kept: Kept[] = []
  let totalBytes = 0

  for (const folderName of await listRoomFolders(dataDir)) {
    const folder = path.join(versionsDir(dataDir), folderName)
    const names = await listNames(folder)
    const entries = await readEntries(folder)
    const thin = versionsToThin(entries, now, options.tiers)
    const live = new Set<string>()
    for (const entry of entries) {
      if (thin.has(entry.id)) {
        try {
          await removeVersionFiles(folder, entry.id)
          removed.push(`${folderName}/${entry.id}`)
          continue
        } catch {
          // Stays for the next pass.
        }
      }
      live.add(entry.id)
    }
    // Files of no live version: a crash between the two writes, a
    // temporary file, or a version that the tiers removed in part.
    for (const name of names) {
      const id = name.split(".")[0] ?? ""
      if (live.has(id)) continue
      const filePath = path.join(folder, name)
      try {
        const info = await stat(filePath)
        if (thin.has(id) || now - info.mtimeMs >= ORPHAN_AGE_MS) await rm(filePath, { force: true })
        else totalBytes += info.size
      } catch {
        // Gone already.
      }
    }
    const liveEntries = entries.filter((entry) => live.has(entry.id)).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
    for (const [index, entry] of liveEntries.entries()) {
      const size = (await fileSize(statePath(folder, entry.id))) + (await fileSize(entryPath(folder, entry.id)))
      totalBytes += size
      kept.push({ folder, folderName, entry, size, newest: index === 0 })
    }
    if (liveEntries.length === 0) await rmdir(folder).catch(() => {})
  }

  if (totalBytes > capBytes) {
    const oldestFirst = kept.filter((item) => !item.newest).sort((a, b) => a.entry.createdAt - b.entry.createdAt)
    for (const item of oldestFirst) {
      if (totalBytes <= capBytes) break
      try {
        await removeVersionFiles(item.folder, item.entry.id)
        removed.push(`${item.folderName}/${item.entry.id}`)
        totalBytes -= item.size
      } catch {
        // Stays for the next pass.
      }
    }
  }
  return { removed, totalBytes }
}
