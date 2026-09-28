import { appendFile, mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { describeError } from "./error-message"

// Unit 25A: the names of the rooms that this hub deleted. The hub refuses a
// WebSocket to such a name (`server.ts`), so a client that still knows the
// old name cannot load an empty room into hub memory, and cannot write the
// old text into a new room file of that name.
//
// WHY a file of its own, and not only the trash: the trash forgets an item
// after 30 days, and it holds no item for a room that had no data. A
// machine that was away for longer than 30 days still holds the old name.
//
// One JSON object per line, `{"room": "...", "deletedAt": 1790000000000}`.
// WHY append, and not a rewrite of the whole file: a delete adds one line,
// and a crash during the append can only cut the last line, which the read
// skips. A line is about 80 bytes, so 10,000 deletes make about 800 KB.
// The editor names every document with a new random UUID, so a name never
// comes back, and the hub never removes a line.
export const DELETED_ROOMS_FILE_NAME = "deleted-rooms.jsonl"

export function deletedRoomsFilePath(dataDir: string): string {
  return path.join(dataDir, DELETED_ROOMS_FILE_NAME)
}

// Never throws. A missing file gives an empty set, and a broken line is
// skipped.
export async function readDeletedRooms(dataDir: string): Promise<Set<string>> {
  const rooms = new Set<string>()
  let text: string
  try {
    text = await readFile(deletedRoomsFilePath(dataDir), "utf-8")
  } catch {
    return rooms
  }
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue
    try {
      const value: unknown = JSON.parse(line)
      const room = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["room"] : undefined
      if (typeof room === "string" && room.length > 0) rooms.add(room)
    } catch {
      // A line that a crash cut short. The room of that line was deleted,
      // but the trash still names it for 30 days (`server.ts` reads both).
    }
  }
  return rooms
}

// Never throws: the caller keeps the name in memory either way, so a failed
// write loses the guard only after the next hub start.
export async function recordDeletedRoom(dataDir: string, room: string, deletedAt: number): Promise<void> {
  try {
    await mkdir(dataDir, { recursive: true })
    await appendFile(deletedRoomsFilePath(dataDir), `${JSON.stringify({ room, deletedAt })}\n`, "utf-8")
  } catch (error) {
    console.error(`[hub] could not record the delete of room "${room}" in ${DELETED_ROOMS_FILE_NAME}: ${describeError(error)}`)
  }
}
