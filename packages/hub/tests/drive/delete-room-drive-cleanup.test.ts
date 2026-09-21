import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSyncClient } from "@x-editor/sync"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { DriveTierRuntime } from "../../src/drive/drive-tier-runtime"
import { DriveRoomStore } from "../../src/drive/drive-room-store"
import { InMemoryDriveApi } from "../../src/drive/in-memory-drive-api"
import { tryAcquireLease } from "../../src/drive/lease"
import { roomFilePath } from "../../src/persistence"
import { cleanupDriveForRoom, startHub, type Hub } from "../../src/server"
import { waitFor, waitForState, wsPolyfill } from "../test-helpers"

// Unit 2 of the brief: every Drive chunk, snapshot, and lease file for a
// room must go away when the room itself is deleted. Tests 1 and 2 prove
// `DriveRoomStore.deleteRoom()` itself, the same way `compaction.test.ts`
// proves `compact()`, directly against `InMemoryDriveApi` with no hub
// involved. Tests 3 and 4 prove the policy `server.ts` wraps around it,
// over a real HTTP call against a real `startHub` instance.
describe("DriveRoomStore.deleteRoom", () => {
  it("deletes every Drive chunk file carrying the room's xeRoom property", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceId = randomUUID()
    const store = new DriveRoomStore(api, { room, deviceId })

    await store.writeChunk(new TextEncoder().encode("chunk one"))
    await store.writeChunk(new TextEncoder().encode("chunk two"))
    await store.writeChunk(new TextEncoder().encode("chunk three"))

    const before = await api.listFiles({ appProperties: { xeRoom: room } })
    expect(before).toHaveLength(3)

    const result = await store.deleteRoom()
    expect(result.failedIds).toHaveLength(0)
    expect(result.deletedFileNames).toHaveLength(3)

    const after = await api.listFiles({ appProperties: { xeRoom: room } })
    expect(after).toHaveLength(0)
  })

  it("deletes a lease file too, not only chunk and snapshot files", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceId = randomUUID()
    const store = new DriveRoomStore(api, { room, deviceId })

    await store.writeChunk(new TextEncoder().encode("chunk one"))
    // `compact()` never deletes its own lease file (`lease.ts`'s own WHY
    // comment on `tryAcquireLease`), so a query scoped to `xeType:
    // "chunk"` or `"snapshot"` alone would leave this one behind.
    const acquired = await tryAcquireLease(api, room, deviceId, 120000)
    expect(acquired).toBe(true)

    const leaseFilesBefore = await api.listFiles({ appProperties: { xeRoom: room, xeType: "lease" } })
    expect(leaseFilesBefore).toHaveLength(1)

    await store.deleteRoom()

    const remaining = await api.listFiles({ appProperties: { xeRoom: room } })
    expect(remaining).toHaveLength(0)
  })
})

describe("hub Drive cleanup policy on room delete", () => {
  let dataDir: string
  let hub: Hub | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-drive-delete-"))
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  it("does not fail the local delete or the HTTP response when the Drive delete throws", async () => {
    const api = new InMemoryDriveApi()
    const deviceId = randomUUID()
    const driveTierForTests: DriveTierRuntime = {
      deviceId,
      makeRoomStore(room: string): DriveRoomStore {
        return new DriveRoomStore(api, { room, deviceId })
      },
    }
    api.failAllCalls("listFiles", () => new Error("simulated Drive outage"))

    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, driveTierForTests })

    const room = randomUUID()
    const filePath = roomFilePath(dataDir, room)
    const client = createSyncClient({
      room,
      initialHubUrl: `ws://127.0.0.1:${hub.port}`,
      webSocketPolyfill: wsPolyfill,
    })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "text in a room whose drive cleanup will fail")
    await waitFor(() => existsSync(filePath))
    await client.destroy()

    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
    })

    expect(response.status).toBe(204)
    await expect(stat(filePath)).rejects.toThrow()
  })

  it("deletes a room normally when Drive is off, with no driveTier at all", async () => {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })

    const room = randomUUID()
    const filePath = roomFilePath(dataDir, room)
    const client = createSyncClient({
      room,
      initialHubUrl: `ws://127.0.0.1:${hub.port}`,
      webSocketPolyfill: wsPolyfill,
    })
    await waitForState(client.connectionState, "synced")
    client.doc.getText("body").insert(0, "drive stays off")
    await waitFor(() => existsSync(filePath))
    await client.destroy()

    const response = await fetch(`http://127.0.0.1:${hub.port}/rooms/${encodeURIComponent(room)}`, {
      method: "DELETE",
    })

    expect(response.status).toBe(204)
    await expect(stat(filePath)).rejects.toThrow()
  })

  it("cleanupDriveForRoom is a silent no-op when driveTier is null", async () => {
    // Direct policy check, with no hub or HTTP involved: `null` means
    // Drive is off, the default configuration, not an error, so this
    // must resolve with no throw.
    await expect(cleanupDriveForRoom(null, randomUUID())).resolves.toBeUndefined()
  })
})
