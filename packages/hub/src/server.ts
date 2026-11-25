import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http"
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https"
import WebSocket, { WebSocketServer } from "ws"
import * as encoding from "lib0/encoding"
import * as decoding from "lib0/decoding"
import * as syncProtocol from "y-protocols/sync"
import * as awarenessProtocol from "y-protocols/awareness"
import * as Y from "yjs"
import { readDeletedRooms, recordDeletedRoom } from "./deleted-rooms"
import { createDriveTierRuntime, type DriveTierCredentials, type DriveTierRuntime } from "./drive/drive-tier-runtime"
import { describeError } from "./error-message"
import { readAllowedOrigins, readVersionGapMs } from "./hub-config"
import { isAllowedOrigin } from "./origin-policy"
import { createRoomPersistence, deleteRoomFile, roomFilePath, type RoomPersistence } from "./persistence"
import { validateRoomName } from "./room-name"
import { CA_CONTENT_TYPE, CA_DOWNLOAD_PATH, caCertificateDer, SETUP_PAGE_PATH, setupPageHtml, type IpadSetupInfo } from "./web-app/setup-page"
import { createWebAppFiles, type WebAppFiles } from "./web-app/web-app-files"
import {
  isTrashId,
  listTrash,
  parseTrashMetadata,
  purgeTrash,
  readTrashItem,
  removeTrashItem,
  TRASH_PURGE_INTERVAL_MS,
  TRASH_RETENTION_MS,
  writeTrashItem,
  type TrashMetadata,
} from "./trash"
import {
  hashState,
  isVersionId,
  isVersionRoom,
  listVersions,
  moveVersions,
  newestVersion,
  readVersion,
  thinVersions,
  VERSION_CAP_BYTES,
  VERSION_GAP_MS,
  VERSION_THIN_INTERVAL_MS,
  writeVersion,
  type VersionEntry,
  type VersionReason,
} from "./versions"
import {
  createVisualIssueStore,
  isVisualIssueId,
  VISUAL_ISSUE_BODY_LIMIT,
  VISUAL_ISSUE_NOTE_BODY_LIMIT,
  type VisualIssueAnswer,
  type VisualIssueStore,
} from "./visual-issues"
import { createImageStore, readLimitedBytes, type ImageAnswer, type ImageStore } from "./images"
import { IMAGE_BYTE_LIMIT } from "./image-names"
import { pictureKeyFromUrlPath } from "./picture-paths"
import { createPictureStore, type PictureAnswer, type PictureStore } from "./pictures"

// Wire framing matches `y-websocket`'s client exactly
// (`node_modules/y-websocket/src/y-websocket.js`, `messageSync` /
// `messageAwareness` / `messageQueryAwareness`). Reusing the same numbers
// is what lets an unmodified `WebsocketProvider` talk to this hand-rolled
// server. `y-websocket` 3.1.0 ships no server entry point of its own (its
// `package.json` `files` list is `["dist/*", "src/*"]`, no `bin/`), and
// `@y/websocket-server` depends on `yjs@^14.0.0-7`, the still-unreleased
// major version ADR Decision 2 explicitly defers. Neither is usable this
// round, so this file is the brief's named fallback: `ws` plus
// `y-protocols`.
const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
const MESSAGE_QUERY_AWARENESS = 3

interface HubConnection {
  socket: WebSocket
  room: string
  controlledClientIds: Set<number>
}

interface Room {
  name: string
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  connections: Set<HubConnection>
  persistence: RoomPersistence
  // Unit 25A: the timer of the unload after the last client left.
  unloadTimer: ReturnType<typeof setTimeout> | null
  // Unit 25A: the unload runs now. A new client then waits for its end and
  // loads the room again from disk.
  unloading: boolean
  // Unit 25A: the room left `rooms`, after an unload or a delete. Its
  // `Y.Doc` is destroyed, or about to be.
  closed: boolean
  // Unit 27B: the room changed since its last version, or since its load.
  versionDirty: boolean
  // Unit 27B: the timer of the next "edit" version, set by the first change
  // after a version.
  versionTimer: ReturnType<typeof setTimeout> | null
}

// Unit 25A: how long the hub keeps a room in memory after its last client
// left. WHY 10 seconds:
// - A reconnect of `y-websocket` after a short network drop comes within
//   about 1 to 3 seconds (its backoff starts at 100 ms and doubles), and a
//   switch back to the same document comes within seconds. Neither reads
//   the room file again.
// - The replication queue of each machine pulls one document at a time and
//   closes it at once, and it visits each document again only after 10
//   minutes. A longer grace keeps those rooms in memory for no reader.
// - The unload writes the room first (`persistence.ts`, `flush`), so the
//   grace is not about data safety. It only saves a file read.
export const ROOM_UNLOAD_GRACE_MS = 10_000

// Unit 25A: the close code and reason for a WebSocket to a room name that
// the hub deleted. WHY a code in 4400-4499: `y-websocket` does not reconnect
// after such a code (`defaultShouldReconnect` in
// `y-websocket/src/y-websocket.js`), and the pull of the replication queue
// ends with an error and no retry (`packages/sync/src/replicate-room.ts`).
export const DELETED_ROOM_CLOSE_CODE = 4404
export const DELETED_ROOM_CLOSE_REASON = "Room deleted"

export interface HubOptions {
  host?: string
  port?: number
  dataDir: string
  // Present only when `X_EDITOR_DRIVE=1` and both Google credential env
  // vars are set (Part 4.4 of the brief). `null` or omitted keeps the hub
  // on local file storage only, which is the default.
  drive?: DriveTierCredentials | null
  // Test-only seam, mirroring `hub-config.ts`'s `readHubPort(env = ...)`
  // override pattern: when present, this exact runtime is used instead
  // of building one from `drive` through a real Google OAuth client.
  // Lets a test prove the Drive-delete-on-room-delete policy over a
  // real HTTP call, backed by `InMemoryDriveApi`, with no real Google
  // account involved. `index.ts`, the one production caller, never sets
  // this and always goes through `drive` above.
  driveTierForTests?: DriveTierRuntime | null
  // Extra origins this hub serves, on top of the fixed rules in
  // `origin-policy.ts`. When this is omitted, `startHub` reads
  // `X_EDITOR_ALLOWED_ORIGINS` itself. WHY there: the CLI hub (`index.ts`)
  // and the Electron in-process hub (`packages/desktop`) both call
  // `startHub`, so both apply one policy with no second place to forget.
  // A test passes `[]` to stay independent of the environment.
  allowedOrigins?: readonly string[]
  // Unit 24B, test-only seams for the trash (`trash.ts`). `now` gives the
  // time of a delete and of a purge, so a test can move 30 days ahead
  // with no wait. `trashPurgeIntervalMs` sets the timer of the purge.
  // `index.ts` and the desktop app set neither.
  now?: () => number
  trashPurgeIntervalMs?: number
  // Unit 25A, test-only seam: the grace before the unload of a room with no
  // client. `index.ts` and the desktop app use `ROOM_UNLOAD_GRACE_MS`.
  roomUnloadGraceMs?: number
  // Unit 27B, the version history (`versions.ts`). `versionGapMs` is the
  // time from the first change after a version to the next version. When
  // it is omitted, `startHub` reads `X_EDITOR_VERSION_GAP_MS`, so a check of
  // the packaged app can use a short gap (`hub-config.ts`). The other two
  // are test-only seams for the thinning timer and the disk cap.
  versionGapMs?: number
  versionThinIntervalMs?: number
  versionCapBytes?: number
}

// Unit 26C-1: the TLS listener of the iPad web app (port 17018 in the
// desktop app). It shares the rooms, the routes, the unload, and the
// deleted-room guard of the plain listener, and it also serves the app
// shell of the editor.
export interface WebAppOptions {
  port: number
  host?: string
  key: string | Buffer
  cert: string | Buffer
  // The built editor (`packages/editor/dist`).
  staticDir: string
  // The page origins of the web app, for example
  // `https://my-mac.local:17018`. The listener allows these on top
  // of the rules of `origin-policy.ts`.
  origins: readonly string[]
  // More routes of this listener, for example the Drive files of the
  // desktop app. Returns true when it answers the request.
  routes?: (request: IncomingMessage, response: ServerResponse) => boolean
}

export interface WebAppListener {
  readonly port: number
  readonly origins: readonly string[]
  readonly build: string
}

export interface Hub {
  readonly port: number
  readonly host: string
  // Unit 25A: the names of the rooms in hub memory now, for tests and for
  // `scripts/measure-hub-memory.mjs`.
  loadedRooms(): string[]
  // Unit 26C-1: starts the TLS listener. Rejects with the error of the
  // listen (for example `EADDRINUSE`) and leaves the plain listener as it
  // is. Only one TLS listener runs at a time.
  startWebApp(options: WebAppOptions): Promise<WebAppListener>
  // Unit 26C-1: stops the TLS listener and drops its sockets. The rooms
  // stay.
  stopWebApp(): Promise<void>
  // Unit 26C-1: the facts of the setup page at `/ipad-setup`.
  setIpadSetup(info: IpadSetupInfo | null): void
  close(): Promise<void>
}

function sendRaw(socket: WebSocket, buffer: Uint8Array): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(buffer)
  }
}

function toUint8Array(data: WebSocket.RawData): Uint8Array {
  if (Buffer.isBuffer(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data))
  return new Uint8Array(data)
}

// WHY no "empty name defaults to 'default'" fallback: the editor never
// opens a socket for an empty room name. When `?room=` is empty,
// `packages/editor/src/main.ts` (`resolveInitialRoom`) opens the newest
// document or creates a new one, so a request that reaches this hub with a
// genuinely empty room name did not come from the editor. Section 2.5 of the brief requires the hub to reject an empty name
// outright, so this function returns whatever the URL actually named,
// empty string included, and lets `validateRoomName` (`./room-name.ts`)
// make that call.
function roomNameFromUrl(url: string | undefined): string {
  const pathname = (url ?? "/").split("?")[0] ?? "/"
  return decodeURIComponent(pathname.replace(/^\//, ""))
}

function pathnameOf(url: string | undefined): string {
  return (url ?? "/").split("?")[0] ?? "/"
}

// Deletes every Drive object a room ever created, once the room's local
// file is already gone. Exported, not only called from `handleDeleteRoom`
// below, so `delete-room-drive-cleanup.test.ts` can prove this exact
// policy against `InMemoryDriveApi`, with no real Google account and no
// dependency on `startHub`'s own closures. `driveTier` is `null` on every
// hub with Drive off, which is the default, so that case returns with no
// log line and no Drive call at all.
export async function cleanupDriveForRoom(driveTier: DriveTierRuntime | null, room: string): Promise<void> {
  if (!driveTier) return
  try {
    const result = await driveTier.makeRoomStore(room).deleteRoom()
    const failedNote = result.failedIds.length > 0 ? `, ${result.failedIds.length} file(s) could not be deleted` : ""
    console.log(`[hub] drive cleanup for room "${room}": deleted ${result.deletedFileNames.length} file(s)${failedNote}`)
  } catch (error) {
    // WHY this never rethrows: by the time this runs, `handleDeleteRoom`
    // has already removed the room's local file, so the document IS gone
    // locally regardless of what happens here. Failing the HTTP response
    // at this point would tell the caller the delete failed when it did
    // not. ADR Decision 4 makes the same call for a Drive write: a Drive
    // failure never blocks local editing. This applies that same rule to
    // deletion, the caller's local delete always runs first and always
    // succeeds on its own, and a Drive failure here only ever gets logged.
    // `describeError`, never the raw object: see `error-message.ts`.
    console.error(`[hub] drive cleanup failed for room "${room}": ${describeError(error)}`)
  }
}

// Logs one line for each refused request, so an operator who serves the
// editor from a new address can see why it cannot connect and which
// variable fixes it. `JSON.stringify` quotes the header value, so a control
// character inside a hostile header cannot start a false second log line.
function logRefusedOrigin(request: string, origin: string | undefined): void {
  console.warn(
    `[hub] refused ${request} from origin ${JSON.stringify(origin)}. ` +
      "Add the origin to X_EDITOR_ALLOWED_ORIGINS to allow it."
  )
}

// The largest delete body the hub reads. Unit 25A: the body can carry the
// state vector of the document (`seenStateVector`). A state vector holds one
// entry for each Yjs client that ever wrote to the document, and each open
// of a document in the editor is a new client, so the limit leaves room for
// many thousands of them.
// Unit 34D: the body can also carry the Yjs snapshot of the document
// (`seenSnapshot`), that is, the state vector and the delete set. The delete
// set holds one range for each run of removed text, so a long edit history
// gives a large snapshot. The desktop bridge passes at most 900 KiB of
// vector text and 3 MiB of snapshot text, so 4 MiB holds both and the index
// fields.
export const MAX_DELETE_BODY_BYTES = 4 * 1024 * 1024

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" })
  response.end(`${JSON.stringify(body)}\n`)
}

type DeleteBody = { kind: "ok"; value: unknown } | { kind: "too-large" }

// Unit 24B: reads the JSON body of a delete request. Never rejects: a
// missing or broken body gives `null`, because the delete itself must still
// run for an older editor build that sends none. Unit 25A: a body above the
// limit is refused, because it can carry a state vector that the hub must
// not skip.
function readDeleteBody(request: IncomingMessage): Promise<DeleteBody> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    request.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_DELETE_BODY_BYTES) tooLarge = true
      else chunks.push(chunk)
    })
    request.on("error", () => resolve({ kind: "ok", value: null }))
    request.on("end", () => {
      if (tooLarge) {
        resolve({ kind: "too-large" })
        return
      }
      if (chunks.length === 0) {
        resolve({ kind: "ok", value: null })
        return
      }
      try {
        resolve({ kind: "ok", value: JSON.parse(Buffer.concat(chunks).toString("utf-8")) as unknown })
      } catch {
        resolve({ kind: "ok", value: null })
      }
    })
  })
}

// Unit 25A: the state vector that a delete request names, or `null` when it
// names none, or "invalid". An editor that queued a delete sends the state
// vector of the document as it knew it at the delete.
function readSeenStateVector(body: unknown): Map<number, number> | null | "invalid" {
  if (typeof body !== "object" || body === null) return null
  const raw = (body as Record<string, unknown>)["seenStateVector"]
  if (raw === undefined || raw === null) return null
  if (typeof raw !== "string") return "invalid"
  try {
    return Y.decodeStateVector(new Uint8Array(Buffer.from(raw, "base64")))
  } catch {
    return "invalid"
  }
}

// Unit 34D: the Yjs snapshot that a delete request names (`Y.encodeSnapshot`
// in base64: the state vector and the delete set of the document as the
// deleting machine knew it), or `null` when it names none, or "invalid".
export function readSeenSnapshot(body: unknown): Y.Snapshot | null | "invalid" {
  if (typeof body !== "object" || body === null) return null
  const raw = (body as Record<string, unknown>)["seenSnapshot"]
  if (raw === undefined || raw === null) return null
  if (typeof raw !== "string" || raw.length === 0) return "invalid"
  try {
    return Y.decodeSnapshot(new Uint8Array(Buffer.from(raw, "base64")))
  } catch {
    return "invalid"
  }
}

// Unit 34D: `true` when `state` holds an item or a removal that `seen` does
// not cover. WHY the snapshot: a change that only removes text adds no item,
// so the state vector rule (`hasUnseenChange`) does not see it. The delete
// set of the snapshot names every removal that the deleting machine saw.
// `Y.snapshotContainsUpdate` checks both: every item of `state` is inside
// the vector, and the removals of `state` add nothing to the delete set.
export function hasUnseenChangeOrRemoval(state: Uint8Array, seen: Y.Snapshot): boolean {
  return !Y.snapshotContainsUpdate(seen, state)
}

// Unit 25A: the room that an undo copied this room to, or null. The undo of
// a delete in the editor puts the state of the deleted room into a new room
// and then asks the hub to drop the old room with no trash item.
function readCopiedTo(body: unknown): string | null | "invalid" {
  if (typeof body !== "object" || body === null) return null
  const raw = (body as Record<string, unknown>)["copiedTo"]
  if (raw === undefined || raw === null) return null
  return typeof raw === "string" && validateRoomName(raw).valid ? raw : "invalid"
}

// Unit 25A: `true` when `state` holds an item that `seen` does not cover,
// that is, a change that the deleting machine did not have. A change that
// only removes text adds no item, so this rule does not see it. Unit 34D:
// the hub uses this rule only for a delete with no snapshot, that is, from
// an editor older than Unit 34D. `hasUnseenChangeOrRemoval` covers the rest.
export function hasUnseenChange(state: Uint8Array, seen: Map<number, number>): boolean {
  for (const [client, clock] of Y.decodeStateVector(Y.encodeStateVectorFromUpdate(state))) {
    if (clock > (seen.get(client) ?? 0)) return true
  }
  return false
}

// The whole state of `doc`, or null when no client ever wrote to it. A
// room with no data puts nothing in the trash.
function encodeNonEmptyState(doc: Y.Doc): Uint8Array | null {
  return doc.store.clients.size > 0 ? Y.encodeStateAsUpdate(doc) : null
}

// Unit 24B: the trash routes. They send titles and document text, so the
// hub serves them to an allowed origin only, for every method.
function isTrashPath(url: string | undefined): boolean {
  const pathname = pathnameOf(url)
  return pathname === "/trash" || pathname.startsWith("/trash/")
}

// Unit 27B: the version routes send document text too, so they follow the
// same rule as the trash routes.
function isVersionsPath(url: string | undefined): boolean {
  const pathname = pathnameOf(url)
  return pathname === "/versions" || pathname.startsWith("/versions/")
}

// Unit 34E: the visual issue routes send pictures of the screen and the
// text of a comment, so they follow the same rule as the trash routes: an
// allowed origin only, for every method.
function isVisualIssuesPath(url: string | undefined): boolean {
  const pathname = pathnameOf(url)
  return pathname === "/visual-issues" || pathname.startsWith("/visual-issues/")
}

// Unit 35A: the image routes follow the same rule. A page of a foreign
// origin must not read the list or write an image. A request with no
// `Origin` header (an `<img>` tag of an allowed page, the desktop main
// process) is allowed, as for every route.
function isImagesPath(url: string | undefined): boolean {
  const pathname = pathnameOf(url)
  return pathname === "/images" || pathname.startsWith("/images/")
}

const IMAGE_ONE_PATH = /^\/images\/([^/]+)$/

// Unit 35C: the picture routes follow the same origin rule as the images.
function isPicturesPath(url: string | undefined): boolean {
  const pathname = pathnameOf(url)
  return pathname === "/pictures" || pathname.startsWith("/pictures/")
}

const VISUAL_ISSUE_ONE_PATH = /^\/visual-issues\/([^/]+)$/
const VISUAL_ISSUE_PICTURE_PATH = /^\/visual-issues\/([^/]+)\/picture\.png$/
const VISUAL_ISSUE_RESOLVE_PATH = /^\/visual-issues\/([^/]+)\/resolve$/

type LimitedBody = { kind: "ok"; value: unknown } | { kind: "too-large" } | { kind: "bad-json" }

// Unit 34E: reads a JSON body of at most `limit` bytes. WHY its own limit:
// a report carries a PNG picture of up to 4 MB, and the delete body limit
// is 1 MiB. A body over the limit stops at once (the declared length) or
// while it streams. An empty body is `{}`. Never rejects.
function readLimitedJsonBody(request: IncomingMessage, limit: number): Promise<LimitedBody> {
  return new Promise((resolve) => {
    if (Number(request.headers["content-length"] ?? 0) > limit) {
      request.resume()
      resolve({ kind: "too-large" })
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let stopped = false
    request.on("data", (chunk: Buffer) => {
      if (stopped) return
      size += chunk.length
      if (size > limit) {
        stopped = true
        chunks.length = 0
        resolve({ kind: "too-large" })
        return
      }
      chunks.push(chunk)
    })
    request.on("error", () => {
      if (!stopped) resolve({ kind: "bad-json" })
      stopped = true
    })
    request.on("end", () => {
      if (stopped) return
      const text = Buffer.concat(chunks).toString("utf-8")
      try {
        resolve({ kind: "ok", value: text.trim() ? (JSON.parse(text) as unknown) : {} })
      } catch {
        resolve({ kind: "bad-json" })
      }
    })
  })
}

const VERSION_LIST_PATH = /^\/versions\/([^/]+)$/
const VERSION_ITEM_PATH = /^\/versions\/([^/]+)\/([^/]+)$/

// A path segment of a request, or null when its percent signs do not
// decode.
function decodeSegment(raw: string | undefined): string | null {
  try {
    return decodeURIComponent(raw ?? "")
  } catch {
    return null
  }
}

// Unit 27B: the facts of a version that the list and the read send. The
// hash stays on the hub.
function versionSummary(entry: VersionEntry): { id: string; createdAt: number; reason: VersionReason; bytes: number; chars: number | null } {
  return { id: entry.id, createdAt: entry.createdAt, reason: entry.reason, bytes: entry.bytes, chars: entry.chars }
}

export async function startHub(options: HubOptions): Promise<Hub> {
  const host = options.host ?? "0.0.0.0"
  const rooms = new Map<string, Room>()
  const allowedOrigins = options.allowedOrigins ?? readAllowedOrigins()
  const now = options.now ?? (() => Date.now())
  const unloadGraceMs = options.roomUnloadGraceMs ?? ROOM_UNLOAD_GRACE_MS
  const versionGapMs = options.versionGapMs ?? readVersionGapMs(VERSION_GAP_MS)
  const versionCapBytes = options.versionCapBytes ?? VERSION_CAP_BYTES
  // Unit 34E: the visual issue reports, in `<dataDir>/visual-issues/`.
  const visualIssues: VisualIssueStore = createVisualIssueStore(options.dataDir, now)
  // Unit 35A: the copies of dropped images, in `<dataDir>/images/`.
  const images: ImageStore = createImageStore(options.dataDir)
  const pictures: PictureStore = createPictureStore(options.dataDir)
  let closing = false

  // Unit 25A: every room name that this hub deleted: the names in
  // `deleted-rooms.jsonl`, and the old names of the trash items, because a
  // hub older than Unit 25A wrote only the trash. WHY before the listen: the
  // first client must meet the guard.
  const deletedRooms = await readDeletedRooms(options.dataDir)
  for (const entry of await listTrash(options.dataDir).catch(() => [])) deletedRooms.add(entry.room)

  // WHY this runs once per process, not once per room: every room shares
  // the same Google account and the same OAuth token, so there is exactly
  // one Drive tier to bootstrap regardless of how many rooms this hub ever
  // opens. `createDriveTierRuntime` never throws. A Drive that cannot
  // start leaves this `null`, and every room falls back to local-only
  // storage, per Part 4.4 of the brief.
  const driveTier: DriveTierRuntime | null =
    options.driveTierForTests !== undefined
      ? options.driveTierForTests
      : options.drive
        ? await createDriveTierRuntime(options.drive, options.dataDir)
        : null

  function broadcastUpdate(room: Room, update: Uint8Array, origin: unknown): void {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    const buffer = encoding.toUint8Array(encoder)
    for (const connection of room.connections) {
      if (connection === origin) continue
      sendRaw(connection.socket, buffer)
    }
  }

  function broadcastAwareness(room: Room, clientIds: number[], origin: unknown): void {
    if (clientIds.length === 0) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, clientIds))
    const buffer = encoding.toUint8Array(encoder)
    for (const connection of room.connections) {
      if (connection === origin) continue
      sendRaw(connection.socket, buffer)
    }
  }

  // Unit 25A: the tasks of each room name run one at a time: the load, the
  // unload, and the delete. WHY: each of them awaits disk or Drive I/O, and
  // two of them on one name at the same time can lose data. For example, an
  // unload that writes the room file after a delete removed it brings the
  // deleted room back.
  const roomTasks = new Map<string, Promise<void>>()
  function withRoomLock<T>(name: string, task: () => Promise<T>): Promise<T> {
    const previous = roomTasks.get(name) ?? Promise.resolve()
    const run = previous.then(task)
    const tail = run.then(
      () => undefined,
      () => undefined,
    )
    roomTasks.set(name, tail)
    void tail.then(() => {
      if (roomTasks.get(name) === tail) roomTasks.delete(name)
    })
    return run
  }

  // Unit 27B: every write to the versions folder runs one at a time: a
  // save, a move, and a thinning pass. WHY: a thinning pass that removes an
  // empty room folder while a save writes into it makes the save fail. The
  // order of the locks is always the room lock first and this lock second,
  // and this lock never waits for a room lock, so the two cannot wait for
  // each other.
  let versionTasks: Promise<void> = Promise.resolve()
  function withVersionLock<T>(task: () => Promise<T>): Promise<T> {
    const run = versionTasks.then(task)
    versionTasks = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  // Unit 27B: saves `state` as a version of `name`, unless the newest
  // version holds the same state already. A "restore" save also skips only
  // a "restore" version: a version of another reason can leave in the
  // thinning, and the version before a restore must stay for a day.
  async function saveVersionOfState(name: string, state: Uint8Array, reason: VersionReason): Promise<{ entry: VersionEntry; created: boolean }> {
    return withVersionLock(async () => {
      const newest = await newestVersion(options.dataDir, name)
      if (newest && newest.hash === hashState(state) && (reason !== "restore" || newest.reason === "restore")) return { entry: newest, created: false }
      return { entry: await writeVersion(options.dataDir, { room: name, state, createdAt: now(), reason }), created: true }
    })
  }

  // Unit 27B: saves a version of a room in memory when it changed since its
  // last version. The caller holds the room lock. Never throws: a failed
  // save keeps the change flag, and the next change or the unload tries
  // again.
  async function saveRoomVersionLocked(room: Room, reason: VersionReason): Promise<void> {
    if (room.versionTimer) clearTimeout(room.versionTimer)
    room.versionTimer = null
    if (!room.versionDirty || !isVersionRoom(room.name)) return
    // WHY before the encode: a change during the write below sets the flag
    // again, and the next save takes it.
    room.versionDirty = false
    const state = encodeNonEmptyState(room.doc)
    if (state === null) return
    try {
      await saveVersionOfState(room.name, state, reason)
    } catch (error) {
      room.versionDirty = true
      console.error(`[hub] could not save a version of room "${room.name}": ${describeError(error)}`)
    }
  }

  // Unit 27B: a change of a room. The first change after a version starts
  // the save gap. WHY the first change and not the last: a user who types
  // for an hour then gets a version every 10 minutes, and not one version
  // at the end. WHY `unref`: the timer alone must not keep the process
  // alive.
  function noteVersionChange(room: Room): void {
    if (!isVersionRoom(room.name)) return
    room.versionDirty = true
    if (room.versionTimer || closing) return
    room.versionTimer = setTimeout(() => {
      room.versionTimer = null
      void withRoomLock(room.name, async () => {
        if (room.closed || rooms.get(room.name) !== room) return
        await saveRoomVersionLocked(room, "edit")
      })
    }, versionGapMs)
    room.versionTimer.unref()
  }

  // Frees the memory of a room that left `rooms`.
  function discardRoom(room: Room): void {
    room.closed = true
    if (room.unloadTimer) clearTimeout(room.unloadTimer)
    room.unloadTimer = null
    if (room.versionTimer) clearTimeout(room.versionTimer)
    room.versionTimer = null
    room.persistence.dispose()
    // WHY `destroy`: an `Awareness` runs an interval timer of its own.
    room.awareness.destroy()
    room.doc.destroy()
  }

  // Unit 25A: starts the grace timer of a room that has no client now.
  function scheduleUnload(room: Room): void {
    if (closing || room.closed || room.connections.size > 0) return
    if (room.unloadTimer) clearTimeout(room.unloadTimer)
    room.unloadTimer = setTimeout(() => {
      room.unloadTimer = null
      void unloadRoom(room)
    }, unloadGraceMs)
  }

  // Unit 25A: writes the room to every tier, then drops it from memory. The
  // room stays when a tier did not take the state, and the unload runs
  // again after the next grace. A client that connects during the unload
  // waits for it (`openRoom`), and then loads the room from disk.
  async function unloadRoom(room: Room): Promise<void> {
    await withRoomLock(room.name, async () => {
      if (room.closed || rooms.get(room.name) !== room || room.connections.size > 0) return
      room.unloading = true
      let saved = false
      try {
        saved = await room.persistence.flush(room.doc)
      } catch (error) {
        console.error(`[hub] could not write room "${room.name}" before its unload, so it stays in memory: ${describeError(error)}`)
      }
      // Unit 27B: a room that changed since its last version gets one before
      // it leaves memory. WHY inside the unload: no client is in the room,
      // and a new client waits for the end of the unload, so the version
      // holds the state that the room file holds.
      if (saved) await saveRoomVersionLocked(room, "close")
      room.unloading = false
      if (!saved) {
        scheduleUnload(room)
        return
      }
      rooms.delete(room.name)
      discardRoom(room)
    })
  }

  // The room of `name` in memory, loaded from disk (and Drive) when needed.
  // Resolves null for a name that this hub deleted (Unit 25A).
  async function openRoom(name: string): Promise<Room | null> {
    if (deletedRooms.has(name)) return null
    const existing = rooms.get(name)
    if (existing && !existing.unloading) {
      if (existing.unloadTimer) clearTimeout(existing.unloadTimer)
      existing.unloadTimer = null
      return existing
    }
    return withRoomLock(name, async () => {
      if (deletedRooms.has(name)) return null
      const current = rooms.get(name)
      if (current) {
        if (current.unloadTimer) clearTimeout(current.unloadTimer)
        current.unloadTimer = null
        return current
      }
      return loadRoom(name)
    })
  }

  async function loadRoom(name: string): Promise<Room> {
    const doc = new Y.Doc()
    const awareness = new awarenessProtocol.Awareness(doc)
    // `new Awareness(doc)` seeds an empty (non-null) local state for its
    // own `doc.clientID` in its constructor. The hub is not a user and
    // must not appear as a phantom connected peer, so that seeded state is
    // cleared immediately, before any real client can observe it.
    awareness.setLocalState(null)

    const persistence = createRoomPersistence(options.dataDir, name, driveTier)
    try {
      await persistence.load(doc)
    } catch (error) {
      awareness.destroy()
      doc.destroy()
      throw error
    }

    const room: Room = {
      name,
      doc,
      awareness,
      connections: new Set(),
      persistence,
      unloadTimer: null,
      unloading: false,
      closed: false,
      versionDirty: false,
      versionTimer: null,
    }
    rooms.set(name, room)

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      // Unit 25A: a dropped room never schedules a write, so it cannot make
      // its file again after a delete.
      if (room.closed) return
      broadcastUpdate(room, update, origin)
      room.persistence.scheduleSave(room.doc)
      noteVersionChange(room)
    })

    awareness.on(
      "update",
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown
      ) => {
        broadcastAwareness(room, added.concat(updated).concat(removed), origin)
      }
    )

    return room
  }

  const DELETE_ROOM_PATH = /^\/rooms\/([^/]+)$/
  const TRASH_RESTORE_PATH = /^\/trash\/([^/]+)\/restore$/

  // Section 2.5 of the brief: "Add a small HTTP endpoint or a control
  // message. Choose one and explain your choice." This hub already runs
  // one plain HTTP server underneath the WebSocket upgrade (`httpServer`
  // below), so a `DELETE /rooms/:name` request costs no new port and no
  // new listener, only one more route on a server that already exists. A
  // control message would need a new entry in the `MESSAGE_SYNC` /
  // `MESSAGE_AWARENESS` wire protocol that `y-websocket`'s own client does
  // not know how to send, so the editor's `SyncClient` would need a raw
  // socket escape hatch just for this one action. An HTTP call needs
  // nothing from `SyncClient` at all: `workspace/hub-http.ts` builds the
  // URL from the same hub address already configured for the WebSocket.
  async function handleDeleteRoom(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const match = DELETE_ROOM_PATH.exec(pathnameOf(request.url))
    if (!match) {
      response.writeHead(404, { "content-type": "text/plain" })
      response.end("Not found\n")
      return
    }

    const roomName = decodeURIComponent(match[1] ?? "")
    const validation = validateRoomName(roomName)
    if (!validation.valid) {
      response.writeHead(400, { "content-type": "text/plain" })
      response.end(`Rejected room name: ${validation.reason ?? "invalid"}\n`)
      return
    }

    // Unit 24B: the editor sends the index fields of the document (its
    // title, for example) in the body, so the trash can list it by title.
    // A body that is missing or broken gives an item with no title.
    const body = await readDeleteBody(request)
    if (body.kind === "too-large") {
      sendJson(response, 413, { error: "The delete request is too large." })
      return
    }
    const metadata = parseTrashMetadata(body.value)
    const seen = readSeenStateVector(body.value)
    const seenSnapshot = readSeenSnapshot(body.value)
    const copiedTo = readCopiedTo(body.value)
    if (seen === "invalid" || seenSnapshot === "invalid" || copiedTo === "invalid" || copiedTo === roomName) {
      sendJson(response, 400, { error: "The state vector, the snapshot, or the copy room of the delete request is not valid." })
      return
    }

    // Unit 25A: the delete runs under the lock of the room name, so an
    // unload or a load of the same room cannot run in the middle of it.
    await withRoomLock(roomName, () => deleteRoomLocked(roomName, metadata, { vector: seen, snapshot: seenSnapshot }, copiedTo, response))
  }

  // Unit 25A: the whole state of a room from memory, or else from disk and
  // Drive, or null for a room with no data.
  async function currentRoomState(name: string): Promise<Uint8Array | null> {
    const room = rooms.get(name)
    return room ? encodeNonEmptyState(room.doc) : loadRoomState(name)
  }

  async function deleteRoomLocked(
    roomName: string,
    metadata: TrashMetadata,
    seen: { vector: Map<number, number> | null; snapshot: Y.Snapshot | null },
    copiedTo: string | null,
    response: ServerResponse,
  ): Promise<void> {
    // Unit 24B, S2: the room goes into the trash before its file goes.
    // The state comes from the open room, or else from the same load path
    // as a room open (`persistence.ts`, `load`): the local file, and the
    // Drive chunks when the Drive tier is on. So the trash holds the
    // Drive copy too, before the Drive cleanup below removes it.
    const room = rooms.get(roomName)
    const loadedState = room ? null : await loadRoomState(roomName)

    // Unit 25A: an editor that queued this delete sends the state vector of
    // the document as it knew it. A change on the hub that is not in that
    // vector came from another machine, and the delete does not remove it.
    // The room stays, and the editor puts the document back in its list.
    // Unit 34D: an editor of Unit 34D or later also sends the snapshot of the
    // document, so a change that only removed text keeps the room too. WHY
    // the vector rule stays: an older editor sends only the vector, and
    // the hub keeps the rule that it had for that editor.
    const currentState = room ? encodeNonEmptyState(room.doc) : loadedState
    const unseen = (): boolean => {
      if (currentState === null) return false
      if (seen.snapshot !== null) return hasUnseenChangeOrRemoval(currentState, seen.snapshot)
      return seen.vector !== null && hasUnseenChange(currentState, seen.vector)
    }
    if (copiedTo === null && unseen()) {
      console.log(`[hub] kept room "${roomName}": it holds a change that the deleting machine did not see`)
      sendJson(response, 409, { error: "The room holds a change that the delete did not see. The room was not deleted.", reason: "unseen-change" })
      return
    }

    // Unit 25A: the undo of a delete names the new room that holds the
    // state now. The old room then leaves with no trash item, so a restore
    // from the trash can never make a second document. WHY the check: the
    // old room goes only when the new room on this hub holds every item of
    // it. Until the new room reaches the hub, the answer is 412, and the
    // editor asks again later.
    if (copiedTo !== null && currentState !== null) {
      const copyState = await currentRoomState(copiedTo)
      if (copyState === null || hasUnseenChange(currentState, Y.decodeStateVector(Y.encodeStateVectorFromUpdate(copyState)))) {
        sendJson(response, 412, { error: "The copy room does not hold the whole room yet. The room was not deleted.", reason: "copy-missing" })
        return
      }
    }

    // A room already open in this process must stop writing to disk and
    // disconnect its sockets BEFORE the file is removed. Otherwise a
    // pending debounced `scheduleSave` timer (`persistence.ts`) would
    // recreate the very file this request is about to delete, and a
    // connected client would keep editing a room whose file just vanished
    // underneath it with no signal that anything changed.
    if (room) {
      room.persistence.dispose()
      for (const connection of room.connections) {
        connection.socket.close(4400, "Room deleted")
      }
      rooms.delete(roomName)
    }

    const state = copiedTo === null ? currentState : null
    if (state !== null) {
      try {
        await writeTrashItem(options.dataDir, { room: roomName, state, deletedAt: now(), metadata })
      } catch (error) {
        // WHY stop here: the room file is the only copy left. The delete
        // must not remove it when the trash did not take the state. The
        // flush writes the newest state of an open room back to its file,
        // because the `dispose` above cancelled its pending write.
        console.error(`[hub] could not move room "${roomName}" to the trash, so the room stays: ${describeError(error)}`)
        if (room) {
          await room.persistence.flush(room.doc).catch(() => false)
          discardRoom(room)
        }
        response.writeHead(500, { "content-type": "text/plain" })
        response.end("The hub could not move the room to the trash. The room was not deleted.\n")
        return
      }
    }
    if (room) discardRoom(room)

    await deleteRoomFile(options.dataDir, roomName)

    // Unit 25A: from now on, a client that opens this name gets the close
    // code `DELETED_ROOM_CLOSE_CODE`, and no room loads for it.
    deletedRooms.add(roomName)
    await recordDeletedRoom(options.dataDir, roomName, now())

    // Unit 27B: the versions of a deleted room stay under the old name,
    // where no route serves them, and the thinning removes them in 90 days.
    // A restore from the trash moves them to the new room. The undo of a
    // delete moves them to the copy room here, so the history follows the
    // document. A version never makes a room file, so it cannot bring the
    // deleted room back.
    if (copiedTo !== null) await moveRoomVersions(roomName, copiedTo)

    // Runs AFTER the local delete above, and its own errors never reach
    // this response. See `cleanupDriveForRoom`'s own WHY comment for the
    // full reasoning: the document is already gone locally by this line,
    // so a Drive-side failure here must never turn into a failed
    // response for a delete that, from the user's point of view, worked.
    //
    // Unit 24B, S2: the Drive delete stays at the time of the delete, and
    // does not wait for the 30-day purge. WHY:
    // - The trash item above already holds the Drive copy, because the
    //   state load reads the Drive chunks too.
    // - A restore makes a NEW room, so it never reads the Drive chunks of
    //   the old room.
    // - Drive chunks that stay under the old room name bring that room
    //   back to life when any client opens the old name again, because a
    //   room open reads Drive (`persistence.ts`, `load`).
    // `tests/trash-drive.test.ts` covers this rule with `InMemoryDriveApi`.
    await cleanupDriveForRoom(driveTier, roomName)

    response.writeHead(204)
    response.end()
  }

  // The whole state of a room that is not open in this process, read
  // through a throwaway `Y.Doc`. Returns null for a room with no data, so
  // a delete of a room that the hub never saw puts nothing in the trash.
  async function loadRoomState(name: string): Promise<Uint8Array | null> {
    const doc = new Y.Doc()
    try {
      const persistence = createRoomPersistence(options.dataDir, name, driveTier)
      await persistence.load(doc)
      persistence.dispose()
      return encodeNonEmptyState(doc)
    } catch (error) {
      // A room file that Yjs cannot read still goes to the trash as it is,
      // so the delete never destroys bytes that a later tool can read.
      // Unit 27B: a version save uses the same path, and keeps the file as
      // it is too.
      console.error(`[hub] could not read room "${name}", so the trash or the version takes its file as it is: ${describeError(error)}`)
      try {
        return new Uint8Array(await readFile(roomFilePath(options.dataDir, name)))
      } catch {
        return null
      }
    } finally {
      doc.destroy()
    }
  }

  // Unit 24B, S2: `GET /trash` lists the trash, newest delete first.
  async function handleListTrash(response: ServerResponse): Promise<void> {
    try {
      const entries = await listTrash(options.dataDir)
      sendJson(response, 200, {
        retentionDays: TRASH_RETENTION_MS / (24 * 60 * 60 * 1000),
        items: entries.map((entry) => ({ id: entry.id, title: entry.title, deletedAt: entry.deletedAt, purgeAt: entry.purgeAt })),
      })
    } catch (error) {
      console.error(`[hub] could not list the trash: ${describeError(error)}`)
      sendJson(response, 500, { error: "The hub could not read the trash." })
    }
  }

  // The ids of the restores that run now. WHY: two restore requests for
  // one item at the same time both read it before either removes it, and
  // that makes two new documents.
  const restoresInFlight = new Set<string>()

  // Unit 24B, S2: `POST /trash/:id/restore` puts the state of one item into
  // a NEW room, with a new name from this hub, and removes the item. WHY a
  // new room: every machine already removed its local copy of the old
  // room, and those removals run on their own. A new room cannot meet a
  // late removal of the old one. The undo of a delete follows the same rule
  // (`packages/editor/src/documents/document-index.ts`,
  // `restoreDocumentEntry`). The answer carries the new room name, the
  // index fields, and the state, so the editor can add the index entry and
  // seed its local copy before it opens the document.
  async function handleRestoreTrash(id: string, response: ServerResponse): Promise<void> {
    if (!isTrashId(id)) {
      sendJson(response, 400, { error: "This is not a trash item id." })
      return
    }
    if (restoresInFlight.has(id)) {
      sendJson(response, 409, { error: "A restore of this item runs already." })
      return
    }
    restoresInFlight.add(id)
    try {
      const item = await readTrashItem(options.dataDir, id)
      if (!item) {
        sendJson(response, 404, { error: "The trash has no such item. It was restored or purged already." })
        return
      }
      const newRoomName = randomUUID()
      await withRoomLock(newRoomName, async () => {
        // Unit 27B: the history of the deleted room goes with the document.
        await moveRoomVersions(item.entry.room, newRoomName)
        const room = await loadRoom(newRoomName)
        Y.applyUpdate(room.doc, item.state, "hub-trash-restore")
        // WHY a flush and not the debounced save: the item leaves the trash
        // on the next line, so the new room file must exist first.
        await room.persistence.flush(room.doc)
        // Unit 25A: no client holds the new room yet. The editor opens it
        // after this answer, within the grace, or the room leaves memory.
        scheduleUnload(room)
      })
      await removeTrashItem(options.dataDir, id)
      const { entry } = item
      sendJson(response, 200, {
        room: newRoomName,
        title: entry.title,
        titleIsExplicit: entry.titleIsExplicit,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        pinned: entry.pinned,
        deletedAt: entry.deletedAt,
        // Unit 27C, W3: the old room name and the earlier ids. The editor
        // keeps them as former ids of the new entry, so a link to an old id
        // opens the restored document.
        formerRoom: entry.room,
        formerIds: entry.formerIds,
        // Unit 27D, W2: the group, the template mark, and the daily date.
        groupId: entry.groupId,
        template: entry.template,
        dailyDate: entry.dailyDate,
        // Unit 34D, Q-A 9.7: the color tag, so a restore keeps it as the undo
        // does.
        colorTag: entry.colorTag,
        state: Buffer.from(item.state).toString("base64"),
      })
    } catch (error) {
      console.error(`[hub] could not restore trash item ${id}: ${describeError(error)}`)
      sendJson(response, 500, { error: "The hub could not restore the item." })
    } finally {
      restoresInFlight.delete(id)
    }
  }

  // Unit 24B, S2: removes the items that are 30 days old. Never throws.
  async function runTrashPurge(): Promise<void> {
    try {
      const purged = await purgeTrash(options.dataDir, now())
      if (purged.length > 0) console.log(`[hub] purged ${purged.length} trash item(s) older than 30 days`)
    } catch (error) {
      console.error(`[hub] the trash purge failed: ${describeError(error)}`)
    }
  }

  // Unit 27B: moves the versions of `from` to `to`. Never throws: the
  // document works with no history.
  async function moveRoomVersions(from: string, to: string): Promise<void> {
    try {
      await withVersionLock(() => moveVersions(options.dataDir, from, to))
    } catch (error) {
      console.error(`[hub] could not move the versions of room "${from}" to room "${to}": ${describeError(error)}`)
    }
  }

  // Unit 27B: `GET /versions/<room>` lists the versions of a room, newest
  // first.
  async function handleListVersions(room: string, response: ServerResponse): Promise<void> {
    const entries = await listVersions(options.dataDir, room)
    sendJson(response, 200, {
      gapMinutes: versionGapMs / 60_000,
      items: entries.map(versionSummary),
    })
  }

  // Unit 27B: `GET /versions/<room>/<id>` sends one version with its whole
  // state in base64, for the preview and the restore of the editor.
  async function handleReadVersion(room: string, id: string, response: ServerResponse): Promise<void> {
    if (!isVersionId(id)) {
      sendJson(response, 400, { error: "This is not a version id." })
      return
    }
    const item = await readVersion(options.dataDir, room, id)
    if (!item) {
      sendJson(response, 404, { error: "The hub has no such version. The thinning removed it, or it never existed." })
      return
    }
    sendJson(response, 200, { ...versionSummary(item.entry), state: Buffer.from(item.state).toString("base64") })
  }

  // Unit 27B: `POST /versions/<room>` saves the state of the room now as a
  // version with the reason "restore". The editor calls it before a
  // restore, so the user can undo the restore with this version. The state
  // comes from the room in memory, or else from the disk through a
  // throwaway `Y.Doc` (`loadRoomState`), so this route never keeps a room in
  // memory. The room lock keeps it apart from an unload and a delete of the
  // same room. The answer names the version that holds the state now, or
  // `id: null` for a room with no data.
  async function handleSaveVersion(room: string, response: ServerResponse): Promise<void> {
    const result = await withRoomLock(room, async () => {
      if (deletedRooms.has(room)) return "deleted" as const
      const open = rooms.get(room)
      if (open) {
        if (open.versionTimer) clearTimeout(open.versionTimer)
        open.versionTimer = null
        open.versionDirty = false
        const state = encodeNonEmptyState(open.doc)
        if (state === null) return null
        try {
          return await saveVersionOfState(room, state, "restore")
        } catch (error) {
          open.versionDirty = true
          throw error
        }
      }
      const state = await loadRoomState(room)
      return state === null ? null : saveVersionOfState(room, state, "restore")
    })
    if (result === "deleted") {
      sendJson(response, 404, { error: "The room was deleted." })
      return
    }
    if (result === null) {
      sendJson(response, 200, { id: null, created: false })
      return
    }
    sendJson(response, 200, { ...versionSummary(result.entry), created: result.created })
  }

  function handleVersionRequest(request: IncomingMessage, response: ServerResponse): boolean {
    if (!isVersionsPath(request.url)) return false
    const pathname = pathnameOf(request.url)
    const item = VERSION_ITEM_PATH.exec(pathname)
    const list = item ? null : VERSION_LIST_PATH.exec(pathname)
    const match = item ?? list
    if (!match) {
      sendJson(response, 404, { error: "Not found." })
      return true
    }
    const room = decodeSegment(match[1])
    if (room === null || !isVersionRoom(room)) {
      sendJson(response, 400, { error: "This room has no version history." })
      return true
    }
    if (deletedRooms.has(room)) {
      sendJson(response, 404, { error: "The room was deleted." })
      return true
    }
    let task: Promise<void> | null = null
    if (list && request.method === "GET") task = handleListVersions(room, response)
    else if (list && request.method === "POST") task = handleSaveVersion(room, response)
    else if (item && request.method === "GET") task = handleReadVersion(room, decodeSegment(item[2]) ?? "", response)
    if (task === null) {
      sendJson(response, 405, { error: "This method is not allowed here." })
      return true
    }
    task.catch((error: unknown) => {
      console.error(`[hub] a version request for room "${room}" failed: ${describeError(error)}`)
      if (!response.headersSent) sendJson(response, 500, { error: "The hub could not read or write the versions." })
    })
    return true
  }

  // Unit 27B: one thinning pass of the versions. Never throws.
  async function runVersionThinning(): Promise<void> {
    try {
      const result = await withVersionLock(() => thinVersions(options.dataDir, now(), { capBytes: versionCapBytes }))
      if (result.removed.length > 0) {
        console.log(`[hub] thinned ${result.removed.length} version(s). The versions take ${(result.totalBytes / (1024 * 1024)).toFixed(1)} MB now`)
      }
    } catch (error) {
      console.error(`[hub] the version thinning failed: ${describeError(error)}`)
    }
  }

  function handleTrashRequest(request: IncomingMessage, response: ServerResponse): boolean {
    const pathname = pathnameOf(request.url)
    if (pathname === "/trash" && request.method === "GET") {
      void handleListTrash(response)
      return true
    }
    const restore = TRASH_RESTORE_PATH.exec(pathname)
    if (restore && request.method === "POST") {
      void handleRestoreTrash(decodeURIComponent(restore[1] ?? ""), response)
      return true
    }
    return false
  }

  // Unit 34E: the visual issue routes (`visual-issues.ts`). Both listeners
  // run this handler, because `handleHttp` is shared. The origin rule ran
  // before it (a foreign origin gets 403 for every method).
  //   GET  /visual-issues[?status=open|resolved]  counts and reports
  //   GET  /visual-issues/:id                      one report
  //   GET  /visual-issues/:id/picture.png          the picture
  //   POST /visual-issues                          a new report, 201
  //   POST /visual-issues/:id/resolve              { note }, 200, or 409
  // No route deletes or reopens a report.
  function handleVisualIssueRequest(request: IncomingMessage, response: ServerResponse): boolean {
    if (!isVisualIssuesPath(request.url)) return false
    const pathname = pathnameOf(request.url)
    const method = request.method
    const answer = (result: VisualIssueAnswer): void => {
      response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" })
      response.end(`${JSON.stringify(result.body)}\n`)
    }
    const fail = (error: unknown): void => {
      console.error(`[hub] a visual issue request failed: ${describeError(error)}`)
      if (!response.headersSent) sendJson(response, 500, { error: "The hub could not read or write the reports." })
    }
    const notAllowed = (): boolean => {
      sendJson(response, 405, { error: "This method is not allowed here." })
      return true
    }
    // The body, then the action. A body over the limit gets 413.
    const withBody = (limit: number, tooLarge: string, action: (value: unknown) => Promise<VisualIssueAnswer>): boolean => {
      void (async () => {
        const body = await readLimitedJsonBody(request, limit)
        if (body.kind === "too-large") return answer({ status: 413, body: { error: tooLarge } })
        if (body.kind === "bad-json") return answer({ status: 400, body: { error: "The body is not valid JSON." } })
        answer(await action(body.value))
      })().catch(fail)
      return true
    }

    if (pathname === "/visual-issues") {
      if (method === "POST") {
        return withBody(VISUAL_ISSUE_BODY_LIMIT, "The picture is larger than 4 MB. Select a smaller area.", async (value) => {
          const result = await visualIssues.create(value)
          if (result.status === 201) console.log(`[hub] visual issue ${(result.body as { id: string }).id} sent`)
          return result
        })
      }
      if (method !== "GET") return notAllowed()
      const status = new URL(request.url ?? "/", "http://hub").searchParams.get("status")
      visualIssues.list(status).then(answer, fail)
      return true
    }
    const resolve = VISUAL_ISSUE_RESOLVE_PATH.exec(pathname)
    if (resolve) {
      if (method !== "POST") return notAllowed()
      const id = decodeSegment(resolve[1]) ?? ""
      return withBody(VISUAL_ISSUE_NOTE_BODY_LIMIT, "The resolution note is too long.", async (value) => {
        const result = await visualIssues.resolve(id, value)
        if (result.status === 200) console.log(`[hub] visual issue ${id} resolved`)
        return result
      })
    }
    const picture = VISUAL_ISSUE_PICTURE_PATH.exec(pathname)
    if (picture) {
      if (method !== "GET") return notAllowed()
      const id = decodeSegment(picture[1]) ?? ""
      visualIssues.picture(id).then((result) => {
        if (result.bytes) {
          response.writeHead(200, { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" })
          response.end(result.bytes)
          return
        }
        answer({ status: result.status, body: result.body })
      }, fail)
      return true
    }
    const one = VISUAL_ISSUE_ONE_PATH.exec(pathname)
    if (one) {
      if (method !== "GET") return notAllowed()
      const id = decodeSegment(one[1]) ?? ""
      // An id with the wrong form is a missing report, not a path error.
      if (!isVisualIssueId(id)) {
        answer({ status: 404, body: { error: "No report has this id." } })
        return true
      }
      visualIssues.read(id).then(answer, fail)
      return true
    }
    sendJson(response, 404, { error: "Not found." })
    return true
  }

  // Unit 35A (Q-A 14.4): the routes of the dropped images.
  //   GET /images           the list { images: [{ name, bytes }] }
  //   GET /images/:name     the bytes, with the type of the extension
  //   PUT /images/:name     the raw bytes, 201 created, 200 same bytes,
  //                         409 other bytes under this name, 413 too large
  // No route deletes or replaces an image.
  function handleImageRequest(request: IncomingMessage, response: ServerResponse): boolean {
    if (!isImagesPath(request.url)) return false
    const pathname = pathnameOf(request.url)
    const method = request.method
    const answer = (result: ImageAnswer): void => {
      response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" })
      response.end(`${JSON.stringify(result.body)}\n`)
    }
    const fail = (error: unknown): void => {
      console.error(`[hub] an image request failed: ${describeError(error)}`)
      if (!response.headersSent) sendJson(response, 500, { error: "The hub could not read or write the image." })
    }
    if (pathname === "/images") {
      if (method !== "GET") {
        sendJson(response, 405, { error: "This method is not allowed here." })
        return true
      }
      images.list().then(answer, fail)
      return true
    }
    const one = IMAGE_ONE_PATH.exec(pathname)
    if (!one) {
      sendJson(response, 404, { error: "Not found." })
      return true
    }
    const name = decodeSegment(one[1]) ?? ""
    if (method === "GET") {
      images.read(name).then((result) => {
        if (result.bytes) {
          // WHY the sandbox: an SVG that a person opens as a page must not
          // run its scripts. In an `<img>` tag it never runs them.
          response.writeHead(200, {
            "content-type": result.type ?? "application/octet-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
            // WHY: the iPad page and the desktop page load the picture from
            // another origin than the hub.
            "cross-origin-resource-policy": "cross-origin",
          })
          response.end(result.bytes)
          return
        }
        answer({ status: result.status, body: result.body })
      }, fail)
      return true
    }
    if (method === "PUT") {
      void (async () => {
        const body = await readLimitedBytes(request, IMAGE_BYTE_LIMIT)
        // WHY no early close: the reader drains the rest of the body, so
        // the client finishes its write and then reads the 413.
        if (body.kind === "too-large") return answer({ status: 413, body: { error: "The image is larger than 20 MB." } })
        const result = await images.write(name, body.bytes)
        if (result.status === 201) console.log(`[hub] image ${name} stored`)
        answer(result)
      })().catch(fail)
      return true
    }
    sendJson(response, 405, { error: "This method is not allowed here." })
    return true
  }

  // Unit 35C (Q-A 19.5): the routes of the pictures of the sync folder.
  //   GET /pictures            the list { pictures: [{ path, bytes, sha256, mtimeMs }] }
  //   GET /pictures/<path>     the bytes, with the type of the extension
  //   PUT /pictures/<path>     the raw bytes, 201 created, 200 same or replaced,
  //                            400 bad path or bytes, 409 a file blocks it,
  //                            413 too large
  // <path> is the relative path inside the sync folder, one URL part per
  // folder, for example /pictures/blog-figures/fig.png. No route deletes.
  function handlePictureRequest(request: IncomingMessage, response: ServerResponse): boolean {
    if (!isPicturesPath(request.url)) return false
    const pathname = pathnameOf(request.url)
    const method = request.method
    const answer = (result: PictureAnswer): void => {
      response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" })
      response.end(`${JSON.stringify(result.body)}\n`)
    }
    const fail = (error: unknown): void => {
      console.error(`[hub] a picture request failed: ${describeError(error)}`)
      if (!response.headersSent) sendJson(response, 500, { error: "The hub could not read or write the picture." })
    }
    if (pathname === "/pictures") {
      if (method !== "GET") {
        sendJson(response, 405, { error: "This method is not allowed here." })
        return true
      }
      pictures.list().then(answer, fail)
      return true
    }
    const key = pictureKeyFromUrlPath(pathname.slice("/pictures/".length))
    if (key === null) {
      sendJson(response, method === "GET" || method === "PUT" ? 404 : 405, { error: "No picture has this path." })
      return true
    }
    if (method === "GET") {
      pictures.read(key).then((result) => {
        if (result.bytes) {
          // WHY the sandbox: an SVG that a person opens as a page must not
          // run its scripts. In an `<img>` tag it never runs them.
          response.writeHead(200, {
            "content-type": result.type ?? "application/octet-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
            "cross-origin-resource-policy": "cross-origin",
            // WHY the hash: a client compares it with its own record and
            // never reads the bytes of a picture that did not change.
            etag: `"${result.sha256 ?? ""}"`,
            "x-picture-sha256": result.sha256 ?? "",
          })
          response.end(result.bytes)
          return
        }
        answer({ status: result.status, body: result.body })
      }, fail)
      return true
    }
    if (method === "PUT") {
      void (async () => {
        const body = await readLimitedBytes(request, IMAGE_BYTE_LIMIT)
        // WHY no early close: the reader drains the rest of the body, so
        // the client finishes its write and then reads the 413.
        if (body.kind === "too-large") return answer({ status: 413, body: { error: "The picture is larger than 20 MB." } })
        const result = await pictures.write(key, body.bytes)
        if (result.status === 201) console.log(`[hub] picture ${key} stored`)
        answer(result)
      })().catch(fail)
      return true
    }
    sendJson(response, 405, { error: "This method is not allowed here." })
    return true
  }

  // Unit 26C-1: the rules of one listener. The plain listener allows the
  // origins of `origin-policy.ts`. The TLS listener of the web app also
  // allows the page origins of the web app, and serves the app shell and
  // the extra routes.
  interface ListenerPolicy {
    allowedOrigins: readonly string[]
    web: { files: WebAppFiles; routes: WebAppOptions["routes"] } | null
  }
  const plainPolicy: ListenerPolicy = { allowedOrigins, web: null }
  let ipadSetup: IpadSetupInfo | null = null

  // Unit 26C-1: `GET /ipad-setup` and the CA download. Both answer on
  // every listener, for any origin, because they hold no document and no
  // secret.
  function handleSetupRequest(req: IncomingMessage, res: ServerResponse): boolean {
    if (req.method !== "GET" && req.method !== "HEAD") return false
    const pathname = pathnameOf(req.url)
    if (pathname === SETUP_PAGE_PATH || pathname === `${SETUP_PAGE_PATH}/`) {
      const body = setupPageHtml(ipadSetup)
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
      res.end(req.method === "HEAD" ? undefined : body)
      return true
    }
    if (pathname === CA_DOWNLOAD_PATH) {
      const pem = ipadSetup?.caPem ?? null
      if (pem === null) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
        res.end("The hub has no CA certificate for the iPad web app.\n")
        return true
      }
      let der: Buffer
      try {
        der = caCertificateDer(pem)
      } catch (error) {
        console.error(`[hub] the CA certificate of the iPad web app does not parse: ${describeError(error)}`)
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        res.end("The CA certificate of the hub does not parse.\n")
        return true
      }
      res.writeHead(200, { "content-type": CA_CONTENT_TYPE, "content-length": String(der.length), "cache-control": "no-store" })
      res.end(req.method === "HEAD" ? undefined : der)
      return true
    }
    return false
  }

  function handleHttp(req: IncomingMessage, res: ServerResponse, policy: ListenerPolicy): void {
    // WHY CORS headers exist at all: the editor page and the hub are two
    // different origins (the Vite dev server on one port, this hub on
    // another), and `DELETE` is not a CORS "simple method". A browser
    // therefore sends an `OPTIONS` preflight before the real
    // `DELETE /rooms/:name` request (`workspace/hub-http.ts`), and it
    // blocks that preflight when the response carries no
    // `Access-Control-Allow-Origin` header. Node's own `fetch` does not
    // enforce CORS, so only a real browser check catches a missing header.
    //
    // WHY the header echoes the request origin instead of `*` (audit
    // Major 1): `*` let every web page in the user's browser delete a
    // room. The hub now names only an origin that `origin-policy.ts`
    // allows, and it refuses a `DELETE` or `OPTIONS` from any other origin
    // with 403 before any handler runs. A request with no `Origin` header
    // comes from a non-browser client, which ignores CORS headers, so the
    // hub sets none for it.
    const origin = req.headers.origin
    const originAllowed = isAllowedOrigin(origin, policy.allowedOrigins)
    // WHY `vary: origin`: the CORS headers of a response now depend on the
    // request origin. This header stops a cache from serving a response
    // built for one origin to a request from another origin.
    res.setHeader("vary", "origin")
    if (origin !== undefined && originAllowed) {
      res.setHeader("access-control-allow-origin", origin)
      res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS")
      res.setHeader("access-control-allow-headers", "content-type")
    }

    // Unit 24B: `POST` joins the refused methods. WHY: a browser sends a
    // `POST` with a plain body with no preflight, so without this check any
    // web page could restore a trash item. The trash routes also refuse a
    // `GET` from a disallowed origin, because the list names documents.
    const refusedMethod = req.method === "DELETE" || req.method === "OPTIONS" || req.method === "POST" || req.method === "PUT"
    if (!originAllowed && (refusedMethod || isTrashPath(req.url) || isVersionsPath(req.url) || isVisualIssuesPath(req.url) || isImagesPath(req.url) || isPicturesPath(req.url))) {
      logRefusedOrigin(`an HTTP ${req.method} request`, origin)
      res.writeHead(403, { "content-type": "text/plain" })
      res.end("Forbidden origin\n")
      return
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204)
      res.end()
      return
    }
    if (req.method === "DELETE") {
      // Unit 24B: the delete now reads files and writes the trash, so an
      // error that nothing expected still gets an answer.
      handleDeleteRoom(req, res).catch((error: unknown) => {
        console.error(`[hub] a room delete failed: ${describeError(error)}`)
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "text/plain" })
          res.end("The room delete failed.\n")
        }
      })
      return
    }
    if (handleTrashRequest(req, res)) return
    if (handleVersionRequest(req, res)) return
    if (handleVisualIssueRequest(req, res)) return
    if (handleImageRequest(req, res)) return
    if (handlePictureRequest(req, res)) return
    if (handleSetupRequest(req, res)) return
    const web = policy.web
    if (web) {
      if (web.routes?.(req, res)) return
      web.files.serve(req, res).then(
        (served) => {
          if (served) return
          res.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
          res.end("Not found\n")
        },
        (error: unknown) => {
          console.error(`[hub] a web app file did not load: ${describeError(error)}`)
          if (!res.headersSent) {
            res.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
            res.end("The hub could not read the file.\n")
          } else {
            res.destroy()
          }
        },
      )
      return
    }
    res.writeHead(200, { "content-type": "text/plain" })
    res.end("x-editor hub\n")
  }

  const httpServer: HttpServer = createServer((req, res) => handleHttp(req, res, plainPolicy))

  // Unit 26C-1: one WebSocket server for each listener, each with the
  // origin rule of its listener. Both hand a socket to `handleConnection`,
  // so both reach the same rooms.
  function createWebSocketServer(server: HttpServer | HttpsServer, policy: ListenerPolicy): WebSocketServer {
    const socketServer = new WebSocketServer({
      server,
      verifyClient: (info, callback) => {
        const origin: string | undefined = info.origin
        if (isAllowedOrigin(origin, policy.allowedOrigins)) {
          callback(true)
          return
        }
        logRefusedOrigin("a WebSocket upgrade", origin)
        callback(false, 403, "Forbidden origin")
      },
    })
    socketServer.on("connection", handleConnection)
    return socketServer
  }

  const wss = new WebSocketServer({
    server: httpServer,
    // Audit Major 1: refuse a WebSocket from a disallowed origin with HTTP
    // 403, before the upgrade completes. WHY `verifyClient` and not a
    // hand-written `upgrade` listener: the installed `ws@8.21.3` source
    // (`lib/websocket-server.js`, `handleUpgrade`) calls the two-argument
    // form of `verifyClient` before `completeUpgrade`, and passes the
    // status code to `abortHandshake`, which writes the HTTP response and
    // destroys the socket. A hand-written listener needs `noServer: true`,
    // and that mode removes the `error` re-emit that the `EADDRINUSE`
    // handling below depends on. The one-argument form always answers 401,
    // so this code uses the two-argument form to answer 403.
    verifyClient: (info, callback) => {
      // `@types/ws` types `origin` as `string`, but `ws` reads the raw
      // header, which is `undefined` when a client sends none.
      const origin: string | undefined = info.origin
      if (isAllowedOrigin(origin, allowedOrigins)) {
        callback(true)
        return
      }
      logRefusedOrigin("a WebSocket upgrade", origin)
      callback(false, 403, "Forbidden origin")
    },
  })

  // WHY this listener exists, and why it is attached to `wss`, not to
  // `httpServer`: `ws`'s own `WebSocketServer`, constructed with
  // `{ server: httpServer }`, attaches its own `error` listener directly
  // onto `httpServer` and re-emits that event on itself
  // (`ws/lib/websocket-server.js`'s `addListeners` call in its
  // constructor, read from the installed `ws@8.21.3` source). An
  // `EventEmitter`'s default behavior for an unhandled `error` event is
  // to throw, so `wss`'s re-emitted copy crashes the process with a raw
  // stack trace even when `httpServer` itself has its own listener. This
  // is exactly the bare `Error: listen EADDRINUSE` trace a user saw when
  // a five-day-old stale hub still held the port (Part 2 of the brief).
  // A permanent listener, not a `.once`, because a startup failure is not
  // the only time this can fire, and this file already logs a
  // per-connection socket error the same way instead of letting it crash
  // the hub (see `socket.on("error", ...)` below).
  let startupSettled = false
  wss.on("error", (error: Error) => {
    if (startupSettled) {
      console.error(`[hub] websocket server error: ${describeError(error)}`)
    }
  })

  wss.on("connection", handleConnection)

  function handleConnection(socket: WebSocket, request: IncomingMessage): void {
    const roomName = roomNameFromUrl(request.url)

    const validation = validateRoomName(roomName)
    if (!validation.valid) {
      // Close before any room is created and before a single message is
      // read, so a rejected name never reaches `persistence.ts`'s
      // `roomFilePath`. Code 4400 sits inside the 4400-4499 range
      // `WebsocketProvider`'s own `defaultShouldReconnect` treats as
      // permanent (`y-websocket/src/y-websocket.js`, referenced in the
      // `MESSAGE_SYNC` comment above), so the client stops retrying and
      // surfaces an "error" connection state instead of hammering a room
      // name the hub will never accept.
      socket.close(4400, `Rejected room name: ${validation.reason ?? "invalid"}`)
      return
    }

    // Unit 25A: a name that this hub deleted loads no room and makes no
    // file. WHY refuse and not open and drop at once: an open reads the
    // disk and Drive, and a client that got a sync answer from an empty
    // room would send its own copy of the old text into it. The refusal
    // happens before any message is read. `openRoom` checks the name again
    // inside the room lock, for a delete that ends while this client waits.
    if (deletedRooms.has(roomName)) {
      refuseDeletedRoom(socket, roomName)
      return
    }

    // WHY: `getOrCreateRoom` performs real disk I/O the first time a
    // persisted room loads in this process, which is exactly what happens
    // right after a hub restart. The socket can already be emitting
    // `message` events while that `await` is in flight, and a listener
    // attached only once the promise resolves would miss them, silently
    // dropping the client's opening sync step 1. This buffers raw frames
    // until the room is ready, then replays them in order. A hub restart
    // test caught this race the first time this file was written.
    const bufferedMessages: WebSocket.RawData[] = []
    let roomReady = false
    let closedBeforeReady = false
    const bufferListener = (data: WebSocket.RawData): void => {
      if (!roomReady) bufferedMessages.push(data)
    }
    socket.on("message", bufferListener)
    socket.once("close", () => {
      if (!roomReady) closedBeforeReady = true
    })

    void openRoom(roomName).then(
      (room) => {
        socket.off("message", bufferListener)
        roomReady = true
        if (room === null) {
          if (!closedBeforeReady) refuseDeletedRoom(socket, roomName)
          return
        }
        if (closedBeforeReady) {
          scheduleUnload(room)
          return
        }
        if (room.closed) {
          socket.close(4400, "Room deleted")
          return
        }
        joinRoom(socket, roomName, room, bufferedMessages)
      },
      (error: unknown) => {
        // Unit 25A: a room that could not load, for example a file that
        // cannot be read. Before, this rejection had no handler.
        console.error(`[hub] could not open room "${roomName}": ${describeError(error)}`)
        socket.close(1011, "The hub could not open the room")
      },
    )
  }

  function refuseDeletedRoom(socket: WebSocket, roomName: string): void {
    console.log(`[hub] refused a connection to deleted room "${roomName}"`)
    socket.close(DELETED_ROOM_CLOSE_CODE, DELETED_ROOM_CLOSE_REASON)
  }

  function joinRoom(socket: WebSocket, roomName: string, room: Room, bufferedMessages: WebSocket.RawData[]): void {
    const connection: HubConnection = { socket, room: roomName, controlledClientIds: new Set() }
    room.connections.add(connection)

    const trackAwareness = (
      { added, updated }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown
    ): void => {
      if (origin !== connection) return
      for (const id of added.concat(updated)) connection.controlledClientIds.add(id)
    }
    room.awareness.on("update", trackAwareness)

    // Server-initiated half of the handshake: send our state vector so
    // the client's reply (sync step 2) carries exactly what we are
    // missing. `WebsocketProvider` sends its own sync step 1 on open
    // regardless (`node_modules/y-websocket/src/y-websocket.js`,
    // `websocket.onopen`), so both directions converge either way. This
    // hub also pushes step 1 first so a client that briefly appears
    // before ever sending anything (there is none today, but nothing
    // here depends on client-side timing) still receives the room.
    const syncEncoder = encoding.createEncoder()
    encoding.writeVarUint(syncEncoder, MESSAGE_SYNC)
    syncProtocol.writeSyncStep1(syncEncoder, room.doc)
    sendRaw(socket, encoding.toUint8Array(syncEncoder))

    if (room.awareness.getStates().size > 0) {
      const awarenessEncoder = encoding.createEncoder()
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS)
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(room.awareness.getStates().keys()))
      )
      sendRaw(socket, encoding.toUint8Array(awarenessEncoder))
    }

    function handleMessage(data: WebSocket.RawData): void {
      // Unit 25A: a message that arrives after a delete of the room, before
      // the close of this socket ends, must not change the dropped room.
      if (room.closed) return
      const decoder = decoding.createDecoder(toUint8Array(data))
      const messageType = decoding.readVarUint(decoder)
      switch (messageType) {
        case MESSAGE_SYNC: {
          const encoder = encoding.createEncoder()
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, connection)
          if (encoding.length(encoder) > 1) {
            sendRaw(socket, encoding.toUint8Array(encoder))
          }
          break
        }
        case MESSAGE_AWARENESS: {
          awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), connection)
          break
        }
        case MESSAGE_QUERY_AWARENESS: {
          const encoder = encoding.createEncoder()
          encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(room.awareness.getStates().keys()))
          )
          sendRaw(socket, encoding.toUint8Array(encoder))
          break
        }
        default:
          console.error(`[hub] unknown message type ${messageType} in room "${roomName}"`)
      }
    }

    socket.on("message", handleMessage)
    for (const data of bufferedMessages) handleMessage(data)

    socket.on("close", () => {
      room.connections.delete(connection)
      room.awareness.off("update", trackAwareness)
      awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(connection.controlledClientIds), connection)
      // Unit 25A: the last client left, so the grace timer starts.
      scheduleUnload(room)
    })

    socket.on("error", (error: Error) => {
      console.error(`[hub] socket error in room "${roomName}": ${describeError(error)}`)
    })
  }

  // Listening on `wss`, not on `httpServer` directly, is what actually
  // catches a bind failure such as `EADDRINUSE`: see the `wss.on("error",
  // ...)` comment above for why `httpServer`'s own `error` event is not
  // enough by itself. Converting it into a rejected promise lets the
  // caller (`index.ts`'s `main`) catch `EADDRINUSE` specifically and
  // print a message naming the port and the process holding it, instead
  // of a bare stack trace.
  await new Promise<void>((resolve, reject) => {
    const handleStartupError = (error: Error): void => {
      startupSettled = true
      reject(error)
    }
    wss.once("error", handleStartupError)
    httpServer.listen(options.port ?? 0, host, () => {
      wss.off("error", handleStartupError)
      startupSettled = true
      resolve()
    })
  })

  const address = httpServer.address()
  const port = typeof address === "object" && address !== null ? address.port : (options.port ?? 0)

  // Unit 24B, S2: the trash purge runs once at start and then on a timer.
  // WHY after the listen: a failed start (a busy port, for example) must
  // not touch the data folder. WHY `unref`: the timer alone must not keep
  // the process alive after `close()`.
  await runTrashPurge()
  const purgeTimer = setInterval(() => void runTrashPurge(), options.trashPurgeIntervalMs ?? TRASH_PURGE_INTERVAL_MS)
  purgeTimer.unref()
  // Unit 27B: the version thinning follows the same rules as the purge.
  await runVersionThinning()
  const thinTimer = setInterval(() => void runVersionThinning(), options.versionThinIntervalMs ?? VERSION_THIN_INTERVAL_MS)
  thinTimer.unref()

  // Unit 26C-1: the TLS listener of the web app, or null.
  let webApp: { server: HttpsServer; wss: WebSocketServer; listener: WebAppListener } | null = null
  let webAppStarting = false

  async function startWebApp(webOptions: WebAppOptions): Promise<WebAppListener> {
    if (closing) throw new Error("The hub is closing, so the web app listener did not start.")
    if (webApp || webAppStarting) throw new Error("The web app listener runs already.")
    webAppStarting = true
    try {
      const files = await createWebAppFiles(webOptions.staticDir, webOptions.origins)
      const policy: ListenerPolicy = { allowedOrigins: [...allowedOrigins, ...webOptions.origins], web: { files, routes: webOptions.routes } }
      const server = createHttpsServer({ key: webOptions.key, cert: webOptions.cert }, (req, res) => handleHttp(req, res, policy))
      // A client that does not finish the TLS handshake, for example a
      // browser that does not trust the certificate yet, costs one log line.
      server.on("tlsClientError", (error) => {
        console.warn(`[hub] a TLS handshake on the web app listener failed: ${describeError(error)}`)
      })
      const socketServer = createWebSocketServer(server, policy)
      // The same reason as the `error` listener of the plain listener: `ws`
      // re-emits each error of the server, and an unhandled `error` event
      // ends the process.
      let settled = false
      socketServer.on("error", (error: Error) => {
        if (settled) console.error(`[hub] web app websocket server error: ${describeError(error)}`)
      })
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (error: Error): void => {
            settled = true
            reject(error)
          }
          socketServer.once("error", onError)
          server.listen(webOptions.port, webOptions.host ?? host, () => {
            socketServer.off("error", onError)
            settled = true
            resolve()
          })
        })
      } catch (error) {
        socketServer.close()
        server.close()
        throw error
      }
      const webAddress = server.address()
      const webPort = typeof webAddress === "object" && webAddress !== null ? webAddress.port : webOptions.port
      const listener: WebAppListener = { port: webPort, origins: [...webOptions.origins], build: files.build }
      webApp = { server, wss: socketServer, listener }
      return listener
    } finally {
      webAppStarting = false
    }
  }

  async function stopWebApp(): Promise<void> {
    const current = webApp
    webApp = null
    if (!current) return
    const socketsClosed = new Promise<void>((resolve) => current.wss.close(() => resolve()))
    const serverClosed = new Promise<void>((resolve) => current.server.close(() => resolve()))
    // The rooms stay in memory. Each dropped socket leaves its room, and the
    // unload grace of that room starts as usual.
    for (const client of current.wss.clients) client.terminate()
    current.server.closeAllConnections()
    await Promise.all([socketsClosed, serverClosed])
  }

  return {
    port,
    host,
    loadedRooms(): string[] {
      return [...rooms.keys()]
    },
    startWebApp,
    stopWebApp,
    setIpadSetup(info: IpadSetupInfo | null): void {
      ipadSetup = info
    },
    async close(): Promise<void> {
      clearInterval(purgeTimer)
      clearInterval(thinTimer)
      // Unit 25A: no unload starts from now on. The flush below writes every
      // room that is still in memory, after the room tasks that run now.
      closing = true
      for (const room of rooms.values()) {
        if (room.unloadTimer) clearTimeout(room.unloadTimer)
        room.unloadTimer = null
        // Unit 27B: the version save below replaces a waiting "edit" save.
        if (room.versionTimer) clearTimeout(room.versionTimer)
        room.versionTimer = null
      }
      // Unit 26C-1: the TLS listener stops first. It drops its sockets at
      // once, and the flush below still writes every room.
      const webAppClosed = stopWebApp()
      // Order matters (Part 1.3 of the brief): stop accepting new work
      // first, then flush, then release handles. These two calls only
      // REGISTER the close intent, they do not wait for it, so no new
      // connection or room can start from this line on, before a single
      // byte of the flush below has run.
      const wssClosed = new Promise<void>((resolve, reject) => {
        wss.close((error) => (error ? reject(error) : resolve()))
      })
      const httpClosed = new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()))
      })

      await Promise.all([...roomTasks.values()])
      for (const room of rooms.values()) {
        await room.persistence.flush(room.doc)
        // Unit 27B: an app quit ends an edit session too, so a room that
        // changed since its last version gets one.
        await saveRoomVersionLocked(room, "close")
      }
      // Unit 27B: a thinning pass or a save from a route that runs now ends
      // before the hub reports that it closed.
      await versionTasks

      // Release handles. `socket.close()` performs a graceful WebSocket
      // handshake that waits for the peer to send its own close frame
      // back, and an unresponsive peer gets up to `ws`'s own 30 second
      // `CLOSE_TIMEOUT` (installed at
      // `ws/lib/constants.js`, read directly, not assumed) before the
      // library forces the socket shut on its own. A laptop that went to
      // sleep mid-session, one WiFi drop away on any of the 3 machines
      // this hub serves, never sends that frame, so `wss.close()` above
      // (which waits for every tracked client to finish closing) and
      // `httpServer.close()` right behind it both stall on exactly this,
      // which is the confirmed cause of Part 1's incident: a real repro
      // with one unresponsive client held the process alive for 30.08s,
      // matching that constant exactly. Every room already flushed
      // above, so no data depends on a graceful handshake finishing.
      // `terminate()` drops the TCP socket immediately, with no round
      // trip to a peer that may never answer.
      for (const room of rooms.values()) {
        for (const connection of room.connections) {
          connection.socket.terminate()
        }
      }
      // Covers a socket `wss` never tracked at all, for example an idle
      // HTTP keep-alive connection that made one plain request (the
      // `DELETE /rooms/:name` caller, or a CORS preflight) and never
      // upgraded to WebSocket. `httpServer.close()` on its own waits for
      // a connection like that to end on its own timing, with no bound.
      httpServer.closeAllConnections()

      await Promise.all([wssClosed, httpClosed, webAppClosed])
    },
  }
}
