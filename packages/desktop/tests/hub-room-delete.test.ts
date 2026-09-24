import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildRoomDeleteUrl, deleteRoomFromMain } from "../src/main/hub-room-delete"

describe("buildRoomDeleteUrl (round 19, L1)", () => {
  it("maps a ws: or wss: hub address to the HTTP delete endpoint, with the room name encoded", () => {
    expect(buildRoomDeleteUrl("ws://192.0.2.20:17017", "a1b2")).toBe("http://192.0.2.20:17017/rooms/a1b2")
    expect(buildRoomDeleteUrl("wss://hub.example:443/", "room one")).toBe("https://hub.example/rooms/room%20one")
  })

  it("refuses every other scheme, a user name or password in the address, and a value that is not a string", () => {
    for (const hubUrl of ["http://127.0.0.1:1", "https://127.0.0.1:1", "file:///etc", "javascript:alert(1)", "not a url"]) {
      expect(buildRoomDeleteUrl(hubUrl, "room"), hubUrl).toBeNull()
    }
    expect(buildRoomDeleteUrl("ws://user:secret@127.0.0.1:1", "room")).toBeNull()
    expect(buildRoomDeleteUrl(42, "room")).toBeNull()
    expect(buildRoomDeleteUrl("ws://127.0.0.1:1", { room: "x" })).toBeNull()
  })

  it("refuses a room name the hub refuses, and a reserved `__` name", () => {
    for (const room of ["", "a/b", "a\\b", "x".repeat(129), "__index"]) {
      expect(buildRoomDeleteUrl("ws://127.0.0.1:1", room), JSON.stringify(room)).toBeNull()
    }
  })
})

// A real hub with its origin policy on (`allowedOrigins: []`) and a real
// room file on disk. The file is written directly: the hub deletes the
// file by its path (`packages/hub/src/persistence.ts`, `roomFilePath`),
// whatever it holds.
describe("deleteRoomFromMain against a real hub (round 19, L1)", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-desktop-room-delete-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("removes the room file, because Node's fetch sends no Origin header and the hub allows that", async () => {
    const room = "desktop-delete-check"
    const roomFile = path.join(dataDir, `${encodeURIComponent(room)}.ybin`)
    await writeFile(roomFile, new Uint8Array([0]))
    expect(existsSync(roomFile)).toBe(true)

    await expect(deleteRoomFromMain(`ws://127.0.0.1:${hub.port}`, room)).resolves.toBe(true)
    expect(existsSync(roomFile)).toBe(false)
  })

  it("resolves to false, and does not throw, for a hub that is not running", async () => {
    const closedPort = await new Promise<number>((resolve, reject) => {
      const server = net.createServer()
      server.on("error", reject)
      server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        const port = typeof address === "object" && address !== null ? address.port : 0
        server.close(() => resolve(port))
      })
    })
    await expect(deleteRoomFromMain(`ws://127.0.0.1:${closedPort}`, "any-room")).resolves.toBe(false)
  })

  it("sends nothing for a refused request", async () => {
    await expect(deleteRoomFromMain("http://127.0.0.1:1", "room")).resolves.toBe(false)
  })
})
