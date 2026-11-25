import * as Y from "yjs"
import { IndexeddbPersistence, PREFERRED_TRIM_SIZE, storeState } from "y-indexeddb"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import * as syncProtocol from "y-protocols/sync"
import { roomDatabaseName } from "./local-room-data"
import { isLocalOnlyRoom } from "./local-only-room"

// Unit 24C, S1: the offline copy of a document that is not open. The
// replication queue of the editor calls `replicateRoom` for one document
// at a time. It opens the local IndexedDB copy, pulls the hub state into
// it, reads what the caller needs from it, and closes everything.
//
// WHY a pull only, and not a `WebsocketProvider`: a provider answers the
// sync step 1 of the hub with every update that the local copy holds. When
// the hub deleted the room (a delete from another machine that this
// machine does not know yet), that answer writes the old text into a new,
// empty room of the same name, and the hub saves it to disk. The deleted
// document is then back on the hub. `packages/hub/tests/replicate-room.test.ts`
// shows that a provider does this, and that this pull does not. This client
// sends its state vector and applies the answer of the hub. It never sends
// an update, so it cannot write to any room on the hub.
//
// The cost of the pull-only rule: an edit that this machine made while the
// hub was away, in a document that is closed now, still reaches the hub
// only when the document opens again. That is the same as before Unit 24C.

// The wire numbers of `y-websocket` (`y-websocket/src/y-websocket.js`) and
// of the hub (`packages/hub/src/server.ts`).
const MESSAGE_SYNC = 0

// The origin of the updates that a pull applies to the local copy.
const REPLICATION_ORIGIN = Symbol("x-editor replication pull")

// A key in the `custom` store of the local copy: the time of the last pull
// that finished. The local copy then counts as available offline at the
// next start too, before the hub answers again. The key goes with the
// database when the document is deleted (`clearLocalRoomData`).
const PULLED_AT_KEY = "x-editor.pulledAt"

// How long one pull waits for the answer of the hub. A LAN hub answers in a
// few milliseconds, so this only ends a pull that hangs.
const DEFAULT_PULL_TIMEOUT_MS = 15_000

type WebSocketPolyfill = new (url: string) => WebSocket

export interface ReplicateRoomOptions<T> {
  room: string
  // `null` reads the local copy only, with no network.
  hubUrl: string | null
  // Runs on the local copy after the pull, before the close.
  read: (doc: Y.Doc) => T
  signal?: AbortSignal
  timeoutMs?: number
  webSocketPolyfill?: WebSocketPolyfill
  // The row count of the local copy at which the job compacts it. Tests set
  // a small number.
  compactAtRows?: number
}

export interface ReplicateRoomResult<T> {
  // The hub answered, and the local copy holds its state now.
  pulled: boolean
  // Why the pull did not finish, or null.
  pullError: string | null
  // The local copy can show the document with no hub: it holds data, or a
  // pull finished once (now or at an earlier time).
  availableOffline: boolean
  value: T
}

export class ReplicationAbortedError extends Error {
  constructor(room: string) {
    super(`The replication of "${room}" stopped before its end.`)
    this.name = "ReplicationAbortedError"
  }
}

export async function replicateRoom<T>(options: ReplicateRoomOptions<T>): Promise<ReplicateRoomResult<T>> {
  const { room, signal } = options
  const throwIfAborted = (): void => {
    if (signal?.aborted) throw new ReplicationAbortedError(room)
  }
  throwIfAborted()
  const doc = new Y.Doc()
  const persistence = new IndexeddbPersistence(roomDatabaseName(room), doc)
  try {
    await persistence.whenSynced
    throwIfAborted()
    const hadLocalData = doc.store.clients.size > 0

    let pulled = false
    let pullError: string | null = null
    // Unit 35B: a local-only room never asks the hub (`./local-only-room.ts`).
    if (options.hubUrl !== null && !isLocalOnlyRoom(room)) {
      try {
        await pullFromHub(options.hubUrl, room, doc, options.timeoutMs ?? DEFAULT_PULL_TIMEOUT_MS, signal, options.webSocketPolyfill)
        pulled = true
      } catch (error) {
        throwIfAborted()
        pullError = error instanceof Error ? error.message : String(error)
      }
    }
    throwIfAborted()

    if (pulled) await persistence.set(PULLED_AT_KEY, Date.now())
    const pulledBefore = pulled || (await persistence.get(PULLED_AT_KEY)) !== undefined
    await compactIfLarge(persistence, options.compactAtRows ?? PREFERRED_TRIM_SIZE)
    throwIfAborted()

    return {
      pulled,
      pullError,
      availableOffline: hadLocalData || pulledBefore || doc.store.clients.size > 0,
      value: options.read(doc),
    }
  } finally {
    // `destroy` closes the database. IndexedDB lets the writes that started
    // before the close finish, so the pulled state stays.
    await persistence.destroy()
    doc.destroy()
  }
}

// WHY: `y-indexeddb` adds one row for each open and each update, and it
// merges the rows only from a timer that runs 1 second after an update. A
// replication job closes the copy before that timer runs, so without this
// the rows of a document that is never opened grow with each pass.
async function compactIfLarge(persistence: IndexeddbPersistence, compactAtRows: number): Promise<void> {
  const db = persistence.db
  if (!db) return
  // WHY a count of its own: `y-indexeddb` sets its row count after it
  // resolves `whenSynced`, so that count can still be 0 here.
  if ((await countUpdateRows(db)) < compactAtRows) return
  await storeState(persistence, true)
  // `storeState` resolves before its write ends. This read-only request
  // starts only after that write ends.
  await countUpdateRows(db)
}

function countUpdateRows(db: NonNullable<IndexeddbPersistence["db"]>): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(["updates"], "readonly").objectStore("updates").count()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// Resolves after the hub sent its sync step 2 and `doc` holds it. Never
// sends an update to the hub (see the top of this file).
export function pullFromHub(
  hubUrl: string,
  room: string,
  doc: Y.Doc,
  timeoutMs: number,
  signal?: AbortSignal,
  webSocketPolyfill?: WebSocketPolyfill,
): Promise<void> {
  // Unit 35B: the last line of the guard, for a caller that skips
  // `replicateRoom`.
  if (isLocalOnlyRoom(room)) return Promise.reject(new Error(`"${room}" is a local-only room. It never reaches the hub.`))
  return new Promise((resolve, reject) => {
    const SocketClass = webSocketPolyfill ?? WebSocket
    // The same address form as `y-websocket`: the room name after one slash.
    const socket = new SocketClass(`${hubUrl}/${room}`)
    socket.binaryType = "arraybuffer"
    let settled = false

    const finish = (error: Error | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      socket.onopen = null
      socket.onmessage = null
      socket.onclose = null
      socket.onerror = null
      try {
        socket.close()
      } catch {
        // A socket that never opened can throw here. Nothing is left to close.
      }
      if (error) reject(error)
      else resolve()
    }
    const onAbort = (): void => finish(new ReplicationAbortedError(room))
    const timer = setTimeout(() => finish(new Error(`The hub did not answer within ${timeoutMs} ms.`)), timeoutMs)
    signal?.addEventListener("abort", onAbort)

    socket.onopen = () => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      syncProtocol.writeSyncStep1(encoder, doc)
      socket.send(encoding.toUint8Array(encoder))
    }
    socket.onmessage = (event: MessageEvent) => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer))
        if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return
        const type = decoding.readVarUint(decoder)
        // The sync step 1 of the hub asks for the updates of this client.
        // This client does not answer it, on purpose.
        if (type === syncProtocol.messageYjsSyncStep2) {
          syncProtocol.readSyncStep2(decoder, doc, REPLICATION_ORIGIN)
          finish(null)
        } else if (type === syncProtocol.messageYjsUpdate) {
          syncProtocol.readUpdate(decoder, doc, REPLICATION_ORIGIN)
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)))
      }
    }
    socket.onclose = (event: CloseEvent) => {
      finish(new Error(`The hub closed the connection (code ${event.code}) before it sent the document.`))
    }
    socket.onerror = () => {
      finish(new Error("The connection to the hub failed."))
    }
    if (signal?.aborted) onAbort()
  })
}
