// Section 2.5 of the brief: "Add a room-name guard. Reject a room name
// that is empty, longer than 128 characters, or that contains a path
// separator. Reason: the room name becomes a file name on disk"
// (`persistence.ts`'s `roomFilePath` joins it straight into a file name).
//
// This guard runs BEFORE `persistence.ts`'s own `encodeURIComponent` step,
// which would otherwise turn a `/` into the harmless three characters
// `%2F` and never actually escape `dataDir`. Encoding neutralises the
// character at the file-system layer either way, but this guard rejects
// the connection outright, per the brief's explicit requirement, instead
// of silently accepting a room name that is not a sane on-disk file name.
//
// Reserving `__`-prefixed names (`__index`, see
// `packages/editor/src/collab/room.ts`) is a CLIENT-side guard only. The
// hub must accept `__index` like any other room, per section 2.5: "The
// __index room persists exactly like any other room. Do not special case
// it in persistence."
export const MAX_ROOM_NAME_LENGTH = 128

const PATH_SEPARATOR_PATTERN = /[/\\]/

export interface RoomNameValidation {
  valid: boolean
  reason?: string
}

export function validateRoomName(name: string): RoomNameValidation {
  if (name.length === 0) {
    return { valid: false, reason: "the room name is empty" }
  }
  if (name.length > MAX_ROOM_NAME_LENGTH) {
    return { valid: false, reason: `the room name is longer than ${MAX_ROOM_NAME_LENGTH} characters` }
  }
  if (PATH_SEPARATOR_PATTERN.test(name)) {
    return { valid: false, reason: "the room name contains a path separator" }
  }
  return { valid: true }
}

export function isValidRoomName(name: string): boolean {
  return validateRoomName(name).valid
}
