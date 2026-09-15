import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { DriveRoomStore } from "../../src/drive/drive-room-store"
import { InMemoryDriveApi } from "../../src/drive/in-memory-drive-api"

// Part 5, test 3: two devices writing chunks for the same room at the same
// time must not clobber each other, even when the low-level `DriveApi`
// allows a literal file-name collision (Part 3.1, Part 3.2, and Part 4.1
// of the brief).
describe("two devices writing chunks concurrently", () => {
  it("keeps both devices' chunks, and survives a manufactured filename collision", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceA = randomUUID()
    const deviceB = randomUUID()

    const storeA = new DriveRoomStore(api, { room, deviceId: deviceA })
    const storeB = new DriveRoomStore(api, { room, deviceId: deviceB })

    const payloadA = new TextEncoder().encode("from device A")
    const payloadB = new TextEncoder().encode("from device B")

    await Promise.all([storeA.writeChunk(payloadA), storeB.writeChunk(payloadB)])

    const chunkFiles = await api.listFiles({ appProperties: { xeRoom: room, xeType: "chunk" } })
    expect(chunkFiles).toHaveLength(2)
    const owners = chunkFiles.map((file) => file.appProperties["xeDevice"]).sort()
    expect(owners).toEqual([deviceA, deviceB].sort())

    // The hazard itself, forced directly: two uploads that share one
    // literal Drive file name must both survive as distinct objects (Part
    // 3.2: "Drive file names are NOT unique").
    const first = await api.uploadFile("same-name.chunk", { probe: "1" }, new Uint8Array([1]))
    const second = await api.uploadFile("same-name.chunk", { probe: "2" }, new Uint8Array([2]))
    expect(first.id).not.toBe(second.id)

    const sameName = (await api.listFiles({ appProperties: {} })).filter((file) => file.name === "same-name.chunk")
    expect(sameName).toHaveLength(2)
  })
})
