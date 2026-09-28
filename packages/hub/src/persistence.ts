import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import * as Y from "yjs"
import type { DriveTierRuntime } from "./drive/drive-tier-runtime"
import { describeError } from "./error-message"

// Debounce window for disk writes. A keystroke fires a Yjs update on every
// character, and writing a file that often would thrash the disk for no
// benefit, so this collapses a burst of updates into one write.
const PERSIST_DEBOUNCE_MS = 1000

// Drive has a per-minute quota and local disk does not (ADR Decision 4's
// Consequences), so the Drive tier waits longer than the local file tier
// before it writes (Part 4.4 of the brief).
const DRIVE_DEBOUNCE_MS = 5000

export interface RoomPersistence {
  load(doc: Y.Doc): Promise<void>
  scheduleSave(doc: Y.Doc): void
  // Writes every change that a tier does not hold yet. Resolves `true` when
  // each tier holds the whole state of `doc` now, and `false` when the Drive
  // tier did not take its chunk. Rejects when the local file write fails.
  // Unit 25A: a room with no change since its load or its last write writes
  // nothing, so a room that a client only read never gets a new file, and
  // never gets an empty Drive chunk. The room unload (`server.ts`) frees a
  // room only after `true`.
  flush(doc: Y.Doc): Promise<boolean>
  // Cancels any pending debounced write with no write of its own. This is
  // the piece `flush` cannot do: `flush` exists to guarantee a write
  // happens (for example on hub shutdown), while room deletion
  // (`server.ts`'s `DELETE /rooms/:name`) needs the OPPOSITE guarantee,
  // that no pending timer re-creates the file after `deleteRoomFile` below
  // has just removed it.
  dispose(): void
}

export function roomFilePath(dataDir: string, room: string): string {
  return path.join(dataDir, `${encodeURIComponent(room)}.ybin`)
}

// Section 2.5 of the brief: hub-side deletion removes the room's local
// file. Drive chunk cleanup is OUT of scope this round (section 2.5 names
// this explicitly), so a room that was ever backed by the Drive tier keeps
// its chunk and snapshot objects there after this call. `{ force: true }`
// makes deleting an already-deleted or never-created room file a silent
// no-op instead of a thrown `ENOENT`, matching `flush`'s own tolerance for
// a data directory that does not exist yet.
export async function deleteRoomFile(dataDir: string, room: string): Promise<void> {
  await rm(roomFilePath(dataDir, room), { force: true })
}

// `driveTier` is `undefined` or `null` on every hub that has not set
// `X_EDITOR_DRIVE=1` with valid credentials, which is the default (Part
// 4.4 of the brief). Every Drive-shaped branch below is skipped entirely
// in that case, so a hub with no Google account configured pays no cost
// for this tier beyond the one `if` check per call.
export function createRoomPersistence(
  dataDir: string,
  room: string,
  driveTier?: DriveTierRuntime | null
): RoomPersistence {
  const filePath = roomFilePath(dataDir, room)
  let timer: ReturnType<typeof setTimeout> | null = null

  const driveStore = driveTier ? driveTier.makeRoomStore(room) : null
  let driveTimer: ReturnType<typeof setTimeout> | null = null
  // The state vector as of the last Drive chunk write, so the next chunk
  // carries only the delta since then, not the whole document (Part 4.4:
  // "Write the delta since the last chunk, not the whole document").
  // `undefined` tells `Y.encodeStateAsUpdate` to encode the full document,
  // which is exactly right for the very first chunk this process writes.
  let driveBaseline: Uint8Array | undefined
  // Unit 25A: a change that the local file or the Drive chunk log does not
  // hold yet. `scheduleSave` runs for every update of the room, so it sets
  // both flags. WHY flags and not a state vector compare: a change that only
  // removes text adds no item, so the state vector stays the same.
  let localDirty = false
  let driveDirty = false

  async function writeNow(doc: Y.Doc): Promise<void> {
    await mkdir(dataDir, { recursive: true })
    // WHY here, right before the encode: an update during the write below
    // sets the flag again, and the next write takes it.
    localDirty = false
    const update = Y.encodeStateAsUpdate(doc)
    // WHY: this single binary snapshot is the local storage tier. ADR
    // Decision 4 assigns durable, off-machine storage to the Google Drive
    // `appDataFolder` chunk log handled below. The two tiers run side by
    // side. This file does not replace the Drive tier, and the Drive tier
    // does not replace this file (Part 4.4 of the brief).
    try {
      await writeFile(filePath, update)
    } catch (error) {
      localDirty = true
      throw error
    }
  }

  // Resolves `true` when the Drive tier holds the whole state of `doc`.
  async function writeDriveChunkNow(doc: Y.Doc): Promise<boolean> {
    if (!driveStore) return true
    if (!driveDirty) return true
    driveDirty = false
    const delta = Y.encodeStateAsUpdate(doc, driveBaseline)
    const nextBaseline = Y.encodeStateVector(doc)
    try {
      await driveStore.recordUpdate(delta)
      // Unit 25A fix: the baseline moves only after the chunk is on Drive.
      // Before, it moved before the write, so the next chunk left out the
      // content of a failed write, and Drive never got that content.
      driveBaseline = nextBaseline
      return true
    } catch (error) {
      driveDirty = true
      // A Drive write failure must never take down the hub or block local
      // editing (ADR Decision 4's Consequences). The next debounce cycle
      // computes a fresh delta from the same `driveBaseline`, so the
      // content of this failed attempt is delayed, not lost.
      // `describeError`, never the raw object: see `error-message.ts`.
      console.error(`[hub] drive chunk write failed for room "${room}": ${describeError(error)}`)
      return false
    }
  }

  return {
    async load(doc: Y.Doc): Promise<void> {
      if (existsSync(filePath)) {
        const bytes = await readFile(filePath)
        Y.applyUpdate(doc, new Uint8Array(bytes), "hub-persistence-load")
      }

      if (driveStore) {
        // Unit 25A: Drive can hold a change that the local file lacks, for
        // example after a lost file. The next flush then writes the file.
        const markLocalDirty = (): void => {
          localDirty = true
        }
        doc.on("update", markLocalDirty)
        try {
          await driveStore.restoreInto(doc)
        } catch (error) {
          console.error(
            `[hub] drive restore failed for room "${room}", continuing with the local copy only: ${describeError(error)}`
          )
        } finally {
          doc.off("update", markLocalDirty)
        }
        driveBaseline = Y.encodeStateVector(doc)
      }
    },

    scheduleSave(doc: Y.Doc): void {
      localDirty = true
      driveDirty = true
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void writeNow(doc)
      }, PERSIST_DEBOUNCE_MS)

      if (driveStore) {
        if (driveTimer) clearTimeout(driveTimer)
        driveTimer = setTimeout(() => {
          driveTimer = null
          void writeDriveChunkNow(doc)
        }, DRIVE_DEBOUNCE_MS)
      }
    },

    async flush(doc: Y.Doc): Promise<boolean> {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (localDirty) await writeNow(doc)

      if (driveTimer) {
        clearTimeout(driveTimer)
        driveTimer = null
      }
      return writeDriveChunkNow(doc)
    },

    dispose(): void {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (driveTimer) {
        clearTimeout(driveTimer)
        driveTimer = null
      }
    },
  }
}
