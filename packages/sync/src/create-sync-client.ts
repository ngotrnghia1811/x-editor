import * as Y from "yjs"
import { IndexeddbPersistence } from "y-indexeddb"
import { WebsocketProvider } from "y-websocket"
import { Awareness } from "y-protocols/awareness"
import { getOrCreateLocalUser, type LocalUser } from "./local-user"
import { isValidHubUrl, readHubUrl, writeHubUrl, clearHubUrl } from "./hub-address"
import { createConnectionStateStore, type ConnectionStateStore } from "./connection-state"
import { roomDatabaseName } from "./local-room-data"
import { isLocalOnlyRoom } from "./local-only-room"
import type { StorageLike } from "./storage"
import {
  createWriteTracker,
  decodeJournal,
  encodeJournal,
  pageUnloadJournalEnvironment,
  UNLOAD_JOURNAL_MAX_BYTES,
  unloadJournalKey,
  type UnloadJournalEnvironment,
} from "./unload-journal"

// The origin of the update that a journal applies at start.
const UNLOAD_JOURNAL_ORIGIN = Symbol("x-editor unload journal")

// Matches whatever `y-websocket` itself accepts, so this package never has
// to restate that shape and can never drift from it.
type WebSocketPolyfill = NonNullable<ConstructorParameters<typeof WebsocketProvider>[3]>["WebSocketPolyfill"]

// A cap larger than `y-websocket`'s own 2500ms default. A LAN hub that is
// merely restarting is worth waiting longer for before the retry interval
// tops out, so the browser tab does not hammer the socket every 2.5s.
const DEFAULT_MAX_BACKOFF_MS = 30000

export interface SyncClientOptions {
  room: string
  // Skips reading `storage` for the starting value. Tests use this to
  // point two in-process clients at the same ephemeral hub port with no
  // shared `localStorage` involved.
  initialHubUrl?: string | null
  storage?: StorageLike | null
  webSocketPolyfill?: WebSocketPolyfill
  maxBackoffTimeMs?: number
  // Round 22, delete with undo: a Yjs update that the new `Y.Doc` holds
  // before the local IndexedDB copy opens. The undo of a delete puts the
  // saved state of the deleted document into a new room this way.
  initialUpdate?: Uint8Array
  // Unit 24A fix: keeps a change that is less than one IndexedDB commit old
  // when the page unloads (`./unload-journal.ts`). `true` uses the page
  // itself. Tests pass their own environment. Off by default. Unit 24B
  // turns it on for the open document too.
  unloadJournal?: boolean | UnloadJournalEnvironment
}

export interface SyncClient {
  readonly doc: Y.Doc
  readonly awareness: Awareness
  readonly room: string
  readonly connectionState: ConnectionStateStore
  readonly localUser: LocalUser
  readonly whenIndexedDbSynced: Promise<void>
  getHubUrl(): string | null
  setHubUrl(url: string | null): void
  connect(): void
  disconnect(): void
  destroy(): Promise<void>
}

export function createSyncClient(options: SyncClientOptions): SyncClient {
  const doc = new Y.Doc()
  // WHY before `IndexeddbPersistence`: when it opens, it writes the whole
  // state of `doc` into the local copy, in the same transaction that reads
  // the stored updates. So `whenIndexedDbSynced` resolves after the local
  // copy holds this update. The provider sends it to the hub on its first
  // sync exchange.
  if (options.initialUpdate) Y.applyUpdate(doc, options.initialUpdate)
  const awareness = new Awareness(doc)
  const localUser = getOrCreateLocalUser(options.storage)
  awareness.setLocalStateField("user", localUser)

  const indexeddb = new IndexeddbPersistence(roomDatabaseName(options.room), doc)
  const journal = options.unloadJournal === true ? pageUnloadJournalEnvironment() : options.unloadJournal || null
  const stopJournal = journal ? startUnloadJournal(options.room, doc, indexeddb, journal) : null
  const whenIndexedDbSynced = indexeddb.whenSynced.then(() => stopJournal?.applyAtStart())

  const stateStore = createConnectionStateStore("offline")
  const maxBackoffTime = options.maxBackoffTimeMs ?? DEFAULT_MAX_BACKOFF_MS

  // Unit 35B: a local-only room has no hub address and no provider, whatever
  // the options or the stored address say (`./local-only-room.ts`).
  const localOnly = isLocalOnlyRoom(options.room)

  let provider: WebsocketProvider | null = null
  let hubUrl: string | null = localOnly
    ? null
    : options.initialHubUrl !== undefined
      ? options.initialHubUrl
      : readHubUrl(options.storage)

  function detachProvider(): void {
    if (!provider) return
    provider.destroy()
    provider = null
  }

  function attachProvider(url: string): void {
    // The last line of the guard: no path opens a socket for this room.
    if (localOnly) return
    detachProvider()
    stateStore.setState("connecting")
    const nextProvider = new WebsocketProvider(url, options.room, doc, {
      awareness,
      maxBackoffTime,
      WebSocketPolyfill: options.webSocketPolyfill,
    })

    nextProvider.on("status", ({ status }) => {
      if (status === "connected") stateStore.setState("connected")
      // A "disconnected" status fires for both a transient drop (about to
      // retry) and the instant before a permanent "closed" event. Showing
      // "connecting" here is optimistic, but a same-tick "closed" event
      // (handled below) always overrides it before anything repaints.
      else stateStore.setState("connecting")
    })

    nextProvider.on("sync", (isSynced) => {
      stateStore.setState(isSynced ? "synced" : "connected")
    })

    // `y-websocket`'s own `defaultShouldReconnect` treats close codes
    // 4400-4499 as permanent (see `node_modules/y-websocket/src/y-websocket.js`)
    // and stops retrying by itself. This handler only reflects that
    // decision in the state the UI renders. It does not re-implement the
    // close-code policy.
    nextProvider.on("closed", () => {
      stateStore.setState("error")
    })

    provider = nextProvider
  }

  function applyHubUrl(nextUrl: string | null, persist: boolean): void {
    // The hub address is an app-wide setting. A local-only room ignores a new
    // address, and never writes it to the storage.
    if (localOnly) return
    if (nextUrl !== null && !isValidHubUrl(nextUrl)) {
      throw new Error(`Hub address must start with ws:// or wss://. Got: ${nextUrl}`)
    }
    hubUrl = nextUrl
    if (persist) {
      if (nextUrl === null) clearHubUrl(options.storage)
      else writeHubUrl(nextUrl, options.storage)
    }
    if (nextUrl === null) {
      detachProvider()
      stateStore.setState("offline")
    } else {
      attachProvider(nextUrl)
    }
  }

  if (hubUrl !== null) {
    attachProvider(hubUrl)
  }

  return {
    doc,
    awareness,
    room: options.room,
    connectionState: stateStore,
    localUser,
    whenIndexedDbSynced,

    getHubUrl(): string | null {
      return hubUrl
    },

    setHubUrl(url: string | null): void {
      applyHubUrl(url, true)
    },

    connect(): void {
      if (hubUrl === null) return
      if (provider) provider.connect()
      else attachProvider(hubUrl)
    },

    disconnect(): void {
      provider?.disconnect()
      stateStore.setState("offline")
    },

    // What matters here is that `detachProvider()` runs at all. Without it,
    // the provider keeps its socket open and keeps renewing this client's
    // awareness state, so every other peer keeps a ghost cursor.
    //
    // The ORDER of the four calls does not matter. Round 18 measured this
    // on the installed y-websocket 3.1.0 and y-protocols 1.0.7, and
    // `packages/hub/tests/sync-client-destroy.test.ts` keeps the result:
    // - `Awareness.destroy()` sets the local state to null. A provider that
    //   still listens sends that removal to the hub.
    // - The hub removes every awareness state a socket controlled when that
    //   socket closes (`packages/hub/src/server.ts`).
    // So the other peer loses this client's cursor in every order the test
    // tried. The test fails only when the provider stays alive: the
    // awareness check fails when neither the provider nor the awareness is
    // destroyed, and the socket check fails when the provider is not
    // destroyed.
    async destroy(): Promise<void> {
      stopJournal?.stop()
      detachProvider()
      await indexeddb.destroy()
      awareness.destroy()
      doc.destroy()
    },
  }
}

// Unit 24A fix: the unload journal of one client. See `./unload-journal.ts`
// for the reason and the evidence.
function startUnloadJournal(room: string, doc: Y.Doc, indexeddb: IndexeddbPersistence, environment: UnloadJournalEnvironment) {
  const key = unloadJournalKey(room)
  const tracker = createWriteTracker()
  let stopped = false

  // Resolves after every IndexedDB write that started before this call has
  // committed. WHY a read-only transaction: IndexedDB starts a transaction
  // only after every earlier read-write transaction on the same store ends,
  // so its `complete` event is the commit signal of those writes.
  function whenCommitted(): Promise<void> {
    return indexeddb.whenSynced.then(
      () =>
        new Promise<void>((resolve) => {
          const db = indexeddb.db
          if (!db || stopped) {
            resolve()
            return
          }
          // WHY the catch: a closed database throws here. Nothing is left
          // to wait for then.
          try {
            const transaction = db.transaction(["updates"], "readonly")
            transaction.oncomplete = () => resolve()
            transaction.onabort = () => resolve()
            transaction.onerror = () => resolve()
          } catch {
            resolve()
          }
        }),
    )
  }

  const onUpdate = (update: Uint8Array, origin: unknown): void => {
    // An update that the IndexedDB copy itself loaded is stored already.
    if (origin === indexeddb) return
    const sequence = tracker.noteWrite(update)
    void whenCommitted().then(() => tracker.noteCommitted(sequence))
  }
  doc.on("update", onUpdate)

  const maxBytes = environment.maxBytes ?? UNLOAD_JOURNAL_MAX_BYTES

  const onPageHide = (): void => {
    if (stopped || !tracker.hasUncommitted()) return
    try {
      // Unit 24B: only the updates that IndexedDB has not confirmed, merged
      // into one. See `./unload-journal.ts` for the reason.
      const update = Y.mergeUpdates(tracker.uncommitted())
      if (update.byteLength > maxBytes) {
        console.error(
          `[x-editor] the unsaved change of "${room}" is ${update.byteLength} bytes, above the journal cap of ${maxBytes} bytes. ` +
            "No journal was saved, so this change depends on IndexedDB alone.",
        )
        return
      }
      environment.storage.setItem(key, encodeJournal(update))
    } catch (error) {
      console.error(`[x-editor] could not save the unload journal of "${room}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  environment.events.addEventListener("pagehide", onPageHide)

  return {
    // Applies a journal that an earlier page left, after the IndexedDB copy
    // loaded, and removes it once its write committed.
    applyAtStart(): void {
      let text: string | null = null
      try {
        text = environment.storage.getItem(key)
      } catch {
        return
      }
      if (text === null) return
      const update = decodeJournal(text)
      if (update) {
        try {
          Y.applyUpdate(doc, update, UNLOAD_JOURNAL_ORIGIN)
        } catch (error) {
          console.error(`[x-editor] the unload journal of "${room}" did not apply: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      void whenCommitted().then(() => {
        try {
          environment.storage.removeItem(key)
        } catch {
          // A storage that refuses the removal applies the same journal
          // again at the next start, which changes nothing.
        }
      })
    },
    stop(): void {
      stopped = true
      doc.off("update", onUpdate)
      environment.events.removeEventListener("pagehide", onPageHide)
    },
  }
}
