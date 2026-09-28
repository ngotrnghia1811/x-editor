import * as Y from "yjs"
import { createSyncClient, waitForConnectionState } from "@x-editor/sync"
import { describeError } from "./describe-error"

// Round 22, delete with undo: how long a delete waits for the hub before it
// saves the state of a document that is not open. The local copy alone is
// enough when this machine opened the document before.
export const CAPTURE_HUB_WAIT_MS = 3000

// How long the undo keeps its sync client open to give the restored state
// to the hub. The local copy holds the state from the start, so a hub that
// does not answer in time gets it the next time the document opens.
export const SEED_HUB_WAIT_MS = 10_000

// Reads the whole Yjs state of one room: the local IndexedDB copy, and the
// hub copy when a hub address is set. The caller must call this BEFORE the
// index delete. WHY: `createSyncClient` opens the IndexedDB database at
// once, and the delete of the local copy (`clearLocalRoomData` in
// `main.ts`) then waits until this client closes it. Never rejects: a
// failure gives an empty state, so the undo still restores the title.
export async function captureRoomState(room: string, hubWaitMs: number = CAPTURE_HUB_WAIT_MS): Promise<Uint8Array> {
  const client = createSyncClient({ room })
  try {
    await client.whenIndexedDbSynced
    if (client.getHubUrl() !== null) await waitForConnectionState(client.connectionState, "synced", hubWaitMs)
    return Y.encodeStateAsUpdate(client.doc)
  } catch (error) {
    console.error(`[x-editor] failed to save the state of deleted document "${room}": ${describeError(error)}`)
    return Y.encodeStateAsUpdate(new Y.Doc())
  } finally {
    await client.destroy().catch(() => undefined)
  }
}

// Writes `update` into the local copy of a new room, and resolves when the
// local copy holds it. The client then stays open in the background until
// the hub has the state or `hubWaitMs` passes, and closes itself. Unit 25A:
// `onHubWaitEnd` runs after that, for example to ask the hub to drop the
// old room of an undo.
export async function seedRoomState(room: string, update: Uint8Array, hubWaitMs: number = SEED_HUB_WAIT_MS, onHubWaitEnd?: () => void): Promise<void> {
  const client = createSyncClient({ room, initialUpdate: update })
  try {
    await client.whenIndexedDbSynced
  } catch (error) {
    await client.destroy().catch(() => undefined)
    throw error
  }
  void (async () => {
    try {
      if (client.getHubUrl() !== null) await waitForConnectionState(client.connectionState, "synced", hubWaitMs)
    } finally {
      await client.destroy().catch((error: unknown) => {
        console.error(`[x-editor] failed to close the sync client of restored document "${room}": ${describeError(error)}`)
      })
      onHubWaitEnd?.()
    }
  })()
}
