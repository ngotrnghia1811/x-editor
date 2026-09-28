import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import * as Y from "yjs"
import type { DriveTierRuntime } from "../../src/drive/drive-tier-runtime"
import { DriveRoomStore } from "../../src/drive/drive-room-store"
import { roomFilePath } from "../../src/persistence"
import { startHub, type Hub } from "../../src/server"
import { InMemoryDriveApi } from "./in-memory-drive-api"

// Unit 24B, S2: the Drive rule of the hub trash, with `InMemoryDriveApi`
// only. No test here talks to real Drive. The rule: a delete still removes
// the Drive files of the room at once, and the trash item holds the Drive
// copy, because the hub reads the Drive chunks into the trash state first.
// A restore makes a new room, and the new room gets its own Drive chunks.
describe("hub trash with the Drive tier", () => {
  let dataDir: string
  let hub: Hub | undefined

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-trash-drive-"))
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  it("keeps the Drive copy in the trash, removes the Drive files at the delete, and restores to a new room on Drive", async () => {
    const api = new InMemoryDriveApi()
    const deviceId = randomUUID()
    const driveTierForTests: DriveTierRuntime = {
      deviceId,
      makeRoomStore: (room: string) => new DriveRoomStore(api, { room, deviceId }),
    }
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], driveTierForTests })

    // A room whose text lives on Drive only: no local room file, no open
    // room. For example the data folder of this hub is new.
    const room = randomUUID()
    const source = new Y.Doc()
    source.getText("body").insert(0, "text on Drive only")
    await new DriveRoomStore(api, { room, deviceId }).recordUpdate(Y.encodeStateAsUpdate(source))
    expect(existsSync(roomFilePath(dataDir, room))).toBe(false)
    expect(await api.listFiles({ appProperties: { xeRoom: room } })).toHaveLength(1)

    const base = `http://127.0.0.1:${hub.port}`
    const deleted = await fetch(`${base}/rooms/${room}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Drive Room" }),
    })
    expect(deleted.status).toBe(204)
    // The delete keeps its Drive rule: every Drive file of the room is gone.
    expect(await api.listFiles({ appProperties: { xeRoom: room } })).toHaveLength(0)

    const list = (await (await fetch(`${base}/trash`)).json()) as { items: Array<{ id: string; title: string }> }
    expect(list.items.map((item) => item.title)).toEqual(["Drive Room"])

    const restored = await fetch(`${base}/trash/${list.items[0]?.id ?? ""}/restore`, { method: "POST" })
    expect(restored.status).toBe(200)
    const body = (await restored.json()) as { room: string; state: string }
    const copy = new Y.Doc()
    Y.applyUpdate(copy, new Uint8Array(Buffer.from(body.state, "base64")))
    expect(copy.getText("body").toString()).toBe("text on Drive only")

    // The new room has its own Drive chunk, and the old room stays empty
    // on Drive, so no open of the old name can bring it back.
    const newRoomFiles = await api.listFiles({ appProperties: { xeRoom: body.room } })
    expect(newRoomFiles.length).toBeGreaterThan(0)
    const check = new Y.Doc()
    await new DriveRoomStore(api, { room: body.room, deviceId }).restoreInto(check)
    expect(check.getText("body").toString()).toBe("text on Drive only")
    expect(await api.listFiles({ appProperties: { xeRoom: room } })).toHaveLength(0)
  })
})
