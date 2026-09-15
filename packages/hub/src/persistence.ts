import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import * as Y from "yjs"

// Debounce window for disk writes. A keystroke fires a Yjs update on every
// character, and writing a file that often would thrash the disk for no
// benefit, so this collapses a burst of updates into one write.
const PERSIST_DEBOUNCE_MS = 1000

export interface RoomPersistence {
  load(doc: Y.Doc): Promise<void>
  scheduleSave(doc: Y.Doc): void
  flush(doc: Y.Doc): Promise<void>
}

export function roomFilePath(dataDir: string, room: string): string {
  return path.join(dataDir, `${encodeURIComponent(room)}.ybin`)
}

export function createRoomPersistence(dataDir: string, room: string): RoomPersistence {
  const filePath = roomFilePath(dataDir, room)
  let timer: ReturnType<typeof setTimeout> | null = null

  async function writeNow(doc: Y.Doc): Promise<void> {
    await mkdir(dataDir, { recursive: true })
    const update = Y.encodeStateAsUpdate(doc)
    // WHY: this single binary snapshot is the whole durable copy for this
    // round. ADR Decision 4 assigns durable storage to Google Drive
    // `appDataFolder` as an append-only chunk log, written by a later
    // round. This file is the local stand-in until that round lands.
    await writeFile(filePath, update)
  }

  return {
    async load(doc: Y.Doc): Promise<void> {
      if (!existsSync(filePath)) return
      const bytes = await readFile(filePath)
      Y.applyUpdate(doc, new Uint8Array(bytes), "hub-persistence-load")
    },

    scheduleSave(doc: Y.Doc): void {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void writeNow(doc)
      }, PERSIST_DEBOUNCE_MS)
    },

    async flush(doc: Y.Doc): Promise<void> {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      await writeNow(doc)
    },
  }
}
