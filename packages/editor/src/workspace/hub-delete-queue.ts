import * as Y from "yjs"
import { isColorTag, isDailyDate, isGroupId, type DocumentSummary } from "../documents/document-index"
import type { HubDeleteAnswer, RoomDeleteBody, RoomDeleteMetadata } from "./hub-http"

// Unit 25A: the queue of the hub deletes of this machine. Each delete of a
// document ends in `DELETE /rooms/<room>` on the hub, which moves the room
// into the hub trash (`packages/hub/src/server.ts`). Before Unit 25A, the
// editor sent that request once, at the delete, and a delete while the hub
// was away never reached the hub trash. Now:
// - The queue keeps each delete in `localStorage`, one key for each room
//   (`x-editor.hub-delete.<room>`), so a quit or a reload keeps it. WHY one
//   key for each room: two browser tabs share `localStorage`, and a list
//   under one key that each tab writes whole loses the entries of the other
//   tab.
// - A delete waits while its undo is still possible (`workspace/
//   delete-undo.ts`): the queue sends only a released delete. After a
//   restart, every stored delete counts as released, because the undo of a
//   closed page is gone.
// - `flush` sends the released deletes, one at a time, while the hub
//   answers. `main.ts` calls it at start, when the index connection reaches
//   the hub again, after each release, and every 5 minutes.
//
// The rule that protects a later change on another machine:
// - The delete carries the state vector of the document as this machine
//   knew it at the delete (`seenStateVector`). The hub keeps the room and
//   answers 409 when the room holds a change that this vector does not
//   cover. The queue then drops the delete, and `onKept` puts the document
//   back in the list, so the later change stays visible.
// - Unit 34D: the delete also carries the snapshot of the same state
//   (`seenSnapshot`, the vector and the delete set). The hub then also
//   keeps the room when it holds a removal of text that this machine did
//   not see. The vector stays in the body for a hub older than Unit 34D.
// - The queue drops a delete when the index holds the document again.
// - The undo of a delete (`discard`) turns the delete into a drop of the old
//   room with no trash item (`copiedTo`), because the state lives in the new
//   room now. The hub drops the old room only when the new room on the hub
//   holds every item of it, and answers 412 until then, so the queue keeps
//   the request and asks again.
// - A document with no local state at the delete (this machine never had
//   its text) sends no vector. The hub then deletes it as before Unit 25A.

export const HUB_DELETE_KEY_PREFIX = "x-editor.hub-delete."

// WHY 5 minutes: a hub that answers with a server error (a full disk, for
// example) gets a new try without a reconnect. The queue is empty almost
// always, and a flush of an empty queue sends nothing.
export const HUB_DELETE_RETRY_MS = 5 * 60 * 1000

export interface QueueStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface QueuedHubDelete {
  room: string
  body: RoomDeleteBody
  queuedAt: number
  // False while the undo of this delete is still possible.
  released: boolean
}

// What the queue does with one answer of the hub.
// - "done": the hub deleted the room, or never had it.
// - "kept": 409, the room holds a later change, so it stays.
// - "drop": the hub refused a request that can never work, for example a
//   bad room name.
// - "retry": the hub did not answer, or answered with a passing error.
export type HubDeleteOutcome = "done" | "kept" | "drop" | "retry"

export function classifyHubDeleteAnswer(answer: HubDeleteAnswer): HubDeleteOutcome {
  if (answer === null) return "retry"
  const { status } = answer
  if (status >= 200 && status < 300) return "done"
  if (status === 409) return "kept"
  // WHY 403 is a retry: the hub refuses a page origin that is not allowed
  // yet. The user can add it (`X_EDITOR_ALLOWED_ORIGINS`), and the next
  // flush works.
  // WHY 412 is a retry: after an undo, the new room reaches the hub a moment
  // later (`workspace/room-state.ts`, `seedRoomState`).
  if (status === 403 || status === 408 || status === 412 || status === 429 || status >= 500) return "retry"
  return "drop"
}

// The base64 state vector of `state`, or null for no state or a state with
// no item.
export function seenStateVectorOf(state: Uint8Array | null): string | null {
  if (state === null || state.byteLength === 0) return null
  let vector: Uint8Array
  try {
    vector = Y.encodeStateVectorFromUpdate(state)
  } catch {
    return null
  }
  if (Y.decodeStateVector(vector).size === 0) return null
  let binary = ""
  for (const byte of vector) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// Unit 34D: the longest snapshot text that a delete carries, the same limit
// as the desktop bridge (`packages/desktop/src/main/hub-room-delete.ts`).
// WHY a limit: the hub reads at most 4 MiB of body. A larger snapshot is left
// out, and the hub keeps the rule of the state vector for that delete.
export const MAX_SEEN_SNAPSHOT_TEXT_LENGTH = 3 * 1024 * 1024

function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// Unit 34D: the base64 Yjs snapshot of `state` (`Y.encodeSnapshot`: the
// state vector and the delete set), or null for no state, a state with no
// item, or a snapshot over `maxLength`. WHY: a change that only removes text
// adds no item, so the state vector alone does not name it. The delete set
// names every removal that this machine saw.
export function seenSnapshotOf(state: Uint8Array | null, maxLength: number = MAX_SEEN_SNAPSHOT_TEXT_LENGTH): string | null {
  if (state === null || state.byteLength === 0) return null
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    if (doc.store.clients.size === 0) return null
    const text = toBase64(Y.encodeSnapshot(Y.snapshot(doc)))
    if (text.length > maxLength) {
      console.warn(`[x-editor] the snapshot of a deleted document is ${text.length} characters, over the limit, so the delete sends the state vector only`)
      return null
    }
    return text
  } catch {
    return null
  } finally {
    doc.destroy()
  }
}

// The index fields of a kept delete, for the entry that `onKept` adds back.
export function summaryOfQueuedDelete(entry: QueuedHubDelete): DocumentSummary {
  const { title, titleIsExplicit, createdAt, updatedAt, pinned, formerIds, groupId, template, dailyDate, colorTag } = entry.body
  return {
    id: entry.room,
    title,
    titleIsExplicit,
    createdAt,
    updatedAt,
    pinned,
    ...(formerIds && formerIds.length > 0 ? { formerIds } : {}),
    ...(groupId ? { groupId } : {}),
    ...(template === true ? { template: true } : {}),
    ...(dailyDate ? { dailyDate } : {}),
    ...(isColorTag(colorTag) ? { colorTag } : {}),
  }
}

export interface HubDeleteQueueOptions {
  storage: QueueStorage | null
  send(entry: QueuedHubDelete): Promise<HubDeleteAnswer>
  // `true` when the index holds the document again.
  hasDocument(room: string): boolean
  // `true` while the hub answers, and the index merged with the hub copy.
  canSend(): boolean
  onKept(entry: QueuedHubDelete): void
  now?: () => number
}

export interface HubDeleteQueue {
  add(room: string, metadata: RoomDeleteMetadata, state: Uint8Array | null): void
  release(room: string): void
  // The undo of the delete of `room` put its state into `copiedTo`.
  discard(room: string, copiedTo: string): void
  // Sends every released delete. Resolves after the pass. Never rejects.
  flush(): Promise<void>
  entries(): QueuedHubDelete[]
}

function parseEntry(text: string | null): QueuedHubDelete | null {
  if (text === null) return null
  try {
    const value = JSON.parse(text) as Record<string, unknown>
    const body = value["body"] as Record<string, unknown> | undefined
    if (typeof value["room"] !== "string" || typeof body !== "object" || body === null || typeof body["title"] !== "string") return null
    const vector = body["seenStateVector"]
    const snapshot = body["seenSnapshot"]
    const copiedTo = body["copiedTo"]
    // Unit 27C, W3.
    const formerIds = Array.isArray(body["formerIds"]) ? body["formerIds"].filter((id): id is string => typeof id === "string" && id.length > 0) : []
    return {
      room: value["room"],
      queuedAt: typeof value["queuedAt"] === "number" ? value["queuedAt"] : 0,
      // A stored delete counts as released: see the top of this file.
      released: true,
      body: {
        title: body["title"],
        titleIsExplicit: body["titleIsExplicit"] === true,
        createdAt: typeof body["createdAt"] === "number" ? body["createdAt"] : 0,
        updatedAt: typeof body["updatedAt"] === "number" ? body["updatedAt"] : 0,
        pinned: body["pinned"] === true,
        ...(formerIds.length > 0 ? { formerIds } : {}),
        // Unit 27D, W2.
        ...(isGroupId(body["groupId"]) ? { groupId: body["groupId"] } : {}),
        ...(body["template"] === true ? { template: true } : {}),
        ...(isDailyDate(body["dailyDate"]) ? { dailyDate: body["dailyDate"] } : {}),
        // Unit 34D.
        ...(isColorTag(body["colorTag"]) ? { colorTag: body["colorTag"] } : {}),
        ...(typeof vector === "string" ? { seenStateVector: vector } : {}),
        ...(typeof snapshot === "string" && snapshot.length > 0 ? { seenSnapshot: snapshot } : {}),
        ...(typeof copiedTo === "string" ? { copiedTo } : {}),
      },
    }
  } catch {
    return null
  }
}

export function createHubDeleteQueue(options: HubDeleteQueueOptions): HubDeleteQueue {
  const now = options.now ?? (() => Date.now())
  const entries = new Map<string, QueuedHubDelete>()

  function storeEntry(entry: QueuedHubDelete): void {
    try {
      options.storage?.setItem(`${HUB_DELETE_KEY_PREFIX}${entry.room}`, JSON.stringify({ room: entry.room, queuedAt: entry.queuedAt, body: entry.body }))
    } catch (error) {
      // The delete stays in memory. A quit before it reaches the hub loses
      // it, which is the behavior from before Unit 25A.
      console.error(`[x-editor] could not store the hub delete of "${entry.room}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  function forget(room: string): void {
    entries.delete(room)
    try {
      options.storage?.removeItem(`${HUB_DELETE_KEY_PREFIX}${room}`)
    } catch {
      // A key that stays sends one more delete at the next start. The hub
      // answers it with 204, because the room is gone already.
    }
  }

  if (options.storage) {
    const keys: string[] = []
    for (let index = 0; index < options.storage.length; index += 1) {
      const key = options.storage.key(index)
      if (key?.startsWith(HUB_DELETE_KEY_PREFIX)) keys.push(key)
    }
    for (const key of keys) {
      const entry = parseEntry(options.storage.getItem(key))
      if (entry) entries.set(entry.room, entry)
      else options.storage.removeItem(key)
    }
  }

  let running: Promise<void> | null = null
  let again = false

  async function sendReleased(): Promise<void> {
    for (const entry of [...entries.values()]) {
      if (!entry.released || entries.get(entry.room) !== entry) continue
      if (!options.canSend()) return
      if (options.hasDocument(entry.room)) {
        console.warn(`[x-editor] the hub delete of "${entry.room}" was dropped: the document is in the list again`)
        forget(entry.room)
        continue
      }
      const outcome = classifyHubDeleteAnswer(await options.send(entry))
      if (outcome === "retry") continue
      if (entries.get(entry.room) === entry) forget(entry.room)
      if (outcome === "kept") options.onKept(entry)
      else if (outcome === "drop") console.warn(`[x-editor] the hub refused the delete of "${entry.room}", and the delete was dropped`)
    }
  }

  return {
    add(room, metadata, state): void {
      const seenStateVector = seenStateVectorOf(state)
      // Unit 34D: the snapshot goes only with a vector. A state with no
      // item has neither, and the hub then deletes as before.
      const seenSnapshot = seenStateVector === null ? null : seenSnapshotOf(state)
      const entry: QueuedHubDelete = {
        room,
        queuedAt: now(),
        released: false,
        body: { ...metadata, ...(seenStateVector === null ? {} : { seenStateVector }), ...(seenSnapshot === null ? {} : { seenSnapshot }) },
      }
      entries.set(room, entry)
      storeEntry(entry)
    },

    release(room): void {
      const entry = entries.get(room)
      if (entry) entry.released = true
    },

    discard(room, copiedTo): void {
      const entry = entries.get(room)
      if (!entry) return
      const { seenStateVector: _unusedVector, seenSnapshot: _unusedSnapshot, ...fields } = entry.body
      const discarded: QueuedHubDelete = { ...entry, released: true, body: { ...fields, copiedTo } }
      entries.set(room, discarded)
      storeEntry(discarded)
    },

    flush(): Promise<void> {
      if (running) {
        again = true
        return running
      }
      running = (async () => {
        try {
          do {
            again = false
            await sendReleased()
          } while (again)
        } catch (error) {
          console.error(`[x-editor] the hub delete queue failed: ${error instanceof Error ? error.message : String(error)}`)
        } finally {
          running = null
        }
      })()
      return running
    },

    entries(): QueuedHubDelete[] {
      return [...entries.values()]
    },
  }
}
