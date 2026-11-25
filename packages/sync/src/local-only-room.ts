// Unit 35B: a local-only room lives on one machine and never reaches the
// hub. The "Opened" section of the sidebar keeps the text of a file that you
// opened from Finder in such a room, until you drag it into a group
// (`packages/editor/src/opened/`).
//
// WHY the rule sits in this package: the guard must hold for every caller.
// `createSyncClient` never reads a hub address for such a room, never opens
// a socket, and `replicateRoom` never asks the hub for it. A page that
// forgets a check still cannot send the text of a private file to the hub
// or to another machine.
//
// WHY a name that starts with two underscores: the editor reserves these
// names (`isReservedRoomName`), so `?room=` and the list of documents never
// carry such a name, and the hub trash and the hub versions refuse it.
export const LOCAL_ONLY_ROOM_PREFIX = "__opened-"

export function isLocalOnlyRoom(room: string): boolean {
  return room.startsWith(LOCAL_ONLY_ROOM_PREFIX)
}

// The room of one opened entry. `id` is the id that the main process gave.
export function localOnlyRoomName(id: string): string {
  return `${LOCAL_ONLY_ROOM_PREFIX}${id}`
}

// The id of an opened entry, or null for any other room.
export function localOnlyRoomId(room: string): string | null {
  if (!isLocalOnlyRoom(room)) return null
  const id = room.slice(LOCAL_ONLY_ROOM_PREFIX.length)
  return id.length > 0 ? id : null
}
