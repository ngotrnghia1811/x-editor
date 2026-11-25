import { clearDocument } from "y-indexeddb"
import type { StorageLike } from "./storage"
import { unloadJournalKey } from "./unload-journal"
import { isLocalOnlyRoom } from "./local-only-room"

// The IndexedDB database name of one room's local copy. WHY one exported
// function: `createSyncClient` opens this database and
// `clearLocalRoomData` below deletes it. Both call this function, so the
// two names cannot drift apart.
export function roomDatabaseName(room: string): string {
  return `x-editor:${room}`
}

// The editor reserves every room name that starts with two underscores
// (`packages/editor/src/collab/room.ts`, `isReservedRoomName`). `__index`
// is one of them, and it holds the list of every document.
const RESERVED_ROOM_PREFIX = "__"

// Deletes the local IndexedDB copy of one room, after its document was
// deleted (round 18, part 2.5). Before this, the browser kept a deleted
// document's database forever.
//
// The caller must destroy the room's `SyncClient` first. An open
// connection to the same database blocks the delete until that connection
// closes, and `y-indexeddb` does not close its connection on request.
//
// Uses `clearDocument` from the installed `y-indexeddb@9.0.12`
// (`src/y-indexeddb.js`: `export const clearDocument = name =>
// idb.deleteDB(name)`), which returns the delete request's own promise.
// WHY not `IndexeddbPersistence.clearData()`: that method resolves before
// the delete finishes, because its `then` callback does not return the
// `idb.deleteDB` promise.
export async function clearLocalRoomData(room: string): Promise<void> {
  // WHY a hard refusal: clearing `__index` deletes this machine's list of
  // every document, not one document. Unit 35B: the room of one opened
  // entry (`./local-only-room.ts`) is the one reserved name that this
  // function clears. It holds the text of one entry, and Close removes it.
  if (room.startsWith(RESERVED_ROOM_PREFIX) && !isLocalOnlyRoom(room)) {
    throw new Error(`"${room}" is a reserved room. Its local data is never cleared.`)
  }
  await clearDocument(roomDatabaseName(room))
  // Unit 24B: an unload journal of the deleted document is never applied,
  // because the document never opens again. Remove it with the local copy.
  try {
    // WHY `window` and not the global `localStorage`: Node.js 26 prints a
    // warning when a test reads its own global `localStorage`.
    ;(globalThis as { window?: { localStorage?: StorageLike } }).window?.localStorage?.removeItem(unloadJournalKey(room))
  } catch {
    // A blocked storage keeps a small leftover entry only.
  }
}
