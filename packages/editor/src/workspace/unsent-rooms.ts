import { isLocalOnlyRoom } from "@x-editor/sync"
import type { DocumentsMap } from "../documents/document-index"
import type { QueueStorage } from "./hub-delete-queue"

// Unit 34H: the rooms whose local state did not reach the hub yet (Q-A 22.3,
// "When the hub comes back, the app sends every document text that the hub
// does not have"). Before Unit 34H, a new document sent its text to the hub
// once, at the add (`room-state.ts`, `seedRoomState`). The offline copy only
// pulls (`packages/sync/src/replicate-room.ts`), so a text that missed the
// hub stayed on one machine, and the other machines wrote an empty file.
// - A room goes on the list BEFORE its state goes into the local copy, so a
//   quit during the hub wait keeps it. The list keeps each room under its
//   own `localStorage` key (`x-editor.unsent-room.<room>`). WHY one key for
//   each room: two tabs share `localStorage` (as `hub-delete-queue.ts`).
// - A room leaves the list when a sync client of the room reached "synced"
//   with the hub. The hub then holds every update of the local copy, because
//   the client answers the first message of the hub (its state vector) with
//   the missing updates before the hub answers the client.
// - `flush` sends the listed rooms, one at a time, through a normal sync
//   client (`room-state.ts`, `sendRoomState`). So the deleted-room guard of
//   the hub stays in force (ADR Decision 9): the hub refuses a deleted room
//   with a close code, and the list drops the room.
// - The list never sends a room that the index does not hold, after a grace
//   period. WHY the grace: a new document gets its state before its index
//   entry (`folder-link/folder-changes.ts`, the undo of a delete). A room that
//   is not in the index after the grace was deleted or never added.

export const UNSENT_ROOM_KEY_PREFIX = "x-editor.unsent-room."

// How long a listed room can stay out of the index before the list drops it.
export const UNSENT_ROOM_GRACE_MS = 60 * 1000

// WHY 5 minutes: a safety net for a hub that answers the index but not a room
// (a slow disk, for example). The list is empty almost always.
export const UNSENT_ROOM_RETRY_MS = 5 * 60 * 1000

export interface UnsentRoom {
  room: string
  markedAt: number
  // A new value at each mark. A send clears the room only when the token did
  // not change during the send, so a later local change stays listed.
  token: string
}

// What the hub did with one send.
// - "synced": the hub has every update of the local copy.
// - "refused": the hub closed the connection for good, for example a
//   deleted room (close code 4404) or a bad room name (4400).
// - "no-answer": the hub did not answer in time.
export type RoomSendOutcome = "synced" | "refused" | "no-answer"

export type UnsentRoomDecision = "send" | "wait" | "drop"

// The rule for one listed room before a send.
export function decideUnsentRoom(entry: UnsentRoom, inIndex: boolean, now: number, graceMs: number = UNSENT_ROOM_GRACE_MS): UnsentRoomDecision {
  if (inIndex) return "send"
  return now - entry.markedAt < graceMs ? "wait" : "drop"
}

// What the list does after a send.
// - "clear": the room leaves the list, and the index entry gets a nudge.
// - "drop": the room leaves the list with no nudge.
// - "keep": the room stays for the next pass.
export function actionAfterSend(outcome: RoomSendOutcome): "clear" | "drop" | "keep" {
  if (outcome === "synced") return "clear"
  if (outcome === "refused") return "drop"
  return "keep"
}

// Unit 34H: adds 1 ms to the `updatedAt` of a document in the index. WHY: the
// offline copy queue of another machine pulls a closed document again only
// when its `updatedAt` changes (`offline/replication-queue.ts`). That machine
// can hold an empty pull of the room from before the hub had the text. WHY
// 1 ms and not the time now: the order of the list stays the same.
export function nudgeUpdatedAt(documents: DocumentsMap, id: string): void {
  const entry = documents.get(id)
  if (!entry) return
  const updatedAt = entry.get("updatedAt")
  if (typeof updatedAt !== "number") return
  entry.set("updatedAt", updatedAt + 1)
}

export interface UnsentRoomListOptions {
  storage: QueueStorage | null
  send(room: string): Promise<RoomSendOutcome>
  // `true` when the index holds the document.
  hasDocument(room: string): boolean
  // `true` while the index connection is synced with the hub.
  canSend(): boolean
  // Runs after the hub got the state of a room.
  onSent(room: string): void
  now?: () => number
  graceMs?: number
}

export interface UnsentRoomList {
  // Puts `room` on the list and gives the token of this mark. A local-only
  // room never goes on the list, because it never goes to the hub.
  mark(room: string): string | null
  // Takes `room` off the list when its token is still `token`.
  clear(room: string, token: string): void
  // Sends every listed room. Resolves after the pass. Never rejects.
  flush(): Promise<void>
  entries(): UnsentRoom[]
}

function parseEntry(text: string | null): UnsentRoom | null {
  if (text === null) return null
  try {
    const value = JSON.parse(text) as Record<string, unknown>
    if (typeof value["room"] !== "string" || value["room"].length === 0) return null
    return {
      room: value["room"],
      markedAt: typeof value["markedAt"] === "number" ? value["markedAt"] : 0,
      token: typeof value["token"] === "string" ? value["token"] : "",
    }
  } catch {
    return null
  }
}

export function createUnsentRoomList(options: UnsentRoomListOptions): UnsentRoomList {
  const now = options.now ?? (() => Date.now())
  const graceMs = options.graceMs ?? UNSENT_ROOM_GRACE_MS
  let counter = 0

  function keyOf(room: string): string {
    return `${UNSENT_ROOM_KEY_PREFIX}${room}`
  }

  function read(room: string): UnsentRoom | null {
    try {
      return parseEntry(options.storage?.getItem(keyOf(room)) ?? null)
    } catch {
      return null
    }
  }

  function remove(room: string): void {
    try {
      options.storage?.removeItem(keyOf(room))
    } catch {
      // A key that stays sends the room once more. The hub then has nothing
      // to add, and the next pass clears it.
    }
  }

  function readAll(): UnsentRoom[] {
    const storage = options.storage
    if (!storage) return []
    const found: UnsentRoom[] = []
    const broken: string[] = []
    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index)
        if (!key?.startsWith(UNSENT_ROOM_KEY_PREFIX)) continue
        const entry = parseEntry(storage.getItem(key))
        if (entry) found.push(entry)
        else broken.push(key)
      }
      for (const key of broken) storage.removeItem(key)
    } catch (error) {
      console.error(`[x-editor] could not read the list of unsent documents: ${error instanceof Error ? error.message : String(error)}`)
    }
    return found
  }

  async function sendListed(): Promise<void> {
    for (const entry of readAll()) {
      if (!options.canSend()) return
      const decision = decideUnsentRoom(entry, options.hasDocument(entry.room), now(), graceMs)
      if (decision === "wait") continue
      if (decision === "drop") {
        // The document left the index: a delete, or an add that did not end.
        // The hub must not get the state of a deleted document.
        if (read(entry.room)?.token === entry.token) remove(entry.room)
        continue
      }
      const action = actionAfterSend(await options.send(entry.room))
      if (action === "keep") continue
      if (action === "drop") console.warn(`[x-editor] the hub refused the unsent document "${entry.room}", and the list dropped it`)
      if (read(entry.room)?.token === entry.token) remove(entry.room)
      if (action === "clear") options.onSent(entry.room)
    }
  }

  let running: Promise<void> | null = null
  let again = false

  return {
    mark(room): string | null {
      if (isLocalOnlyRoom(room)) return null
      counter += 1
      const markedAt = now()
      const token = `${markedAt}-${counter}-${Math.random().toString(36).slice(2, 10)}`
      try {
        options.storage?.setItem(keyOf(room), JSON.stringify({ room, markedAt, token }))
      } catch (error) {
        // The room then reaches the hub only when the document opens again,
        // which is the behavior from before Unit 34H.
        console.error(`[x-editor] could not list the unsent document "${room}": ${error instanceof Error ? error.message : String(error)}`)
      }
      return token
    },

    clear(room, token): void {
      if (read(room)?.token === token) remove(room)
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
            await sendListed()
          } while (again)
        } catch (error) {
          console.error(`[x-editor] the list of unsent documents failed: ${error instanceof Error ? error.message : String(error)}`)
        } finally {
          running = null
        }
      })()
      return running
    },

    entries(): UnsentRoom[] {
      return readAll()
    },
  }
}
