import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildRoomDeleteUrl, deleteRoomFromMain, roomDeleteBody } from "../src/main/hub-room-delete"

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

    await expect(deleteRoomFromMain(`ws://127.0.0.1:${hub.port}`, room)).resolves.toEqual({ status: 204 })
    expect(existsSync(roomFile)).toBe(false)
  })

  // Unit 25A: the renderer queue reads the status, so the main process passes
  // a 409 of the hub on as it is.
  it("passes the status of a refused delete on: 400 for a state vector that is not valid", async () => {
    const answer = await deleteRoomFromMain(`ws://127.0.0.1:${hub.port}`, "desktop-delete-bad-vector", { title: "x", seenStateVector: "/w==" })
    expect(answer).toEqual({ status: 400 })
  })

  it("resolves to null, and does not throw, for a hub that is not running", async () => {
    const closedPort = await new Promise<number>((resolve, reject) => {
      const server = net.createServer()
      server.on("error", reject)
      server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        const port = typeof address === "object" && address !== null ? address.port : 0
        server.close(() => resolve(port))
      })
    })
    await expect(deleteRoomFromMain(`ws://127.0.0.1:${closedPort}`, "any-room")).resolves.toBeNull()
  })

  it("sends nothing for a refused request", async () => {
    await expect(deleteRoomFromMain("http://127.0.0.1:1", "room")).resolves.toBeNull()
  })
})

describe("roomDeleteBody (Unit 24B, Unit 25A)", () => {
  it("passes on the index fields and a base64 state vector, and drops every other field", () => {
    const body = JSON.parse(roomDeleteBody({ title: "T", pinned: true, seenStateVector: "AQID", extra: "no" }) ?? "null") as Record<string, unknown>
    expect(body).toEqual({ title: "T", titleIsExplicit: false, createdAt: null, updatedAt: null, pinned: true, seenStateVector: "AQID" })
  })

  it("passes on the copy room of an undo only when the hub would accept its name", () => {
    const good = JSON.parse(roomDeleteBody({ title: "T", copiedTo: "room-new" }) ?? "null") as Record<string, unknown>
    expect(good["copiedTo"]).toBe("room-new")
    for (const copiedTo of ["a/b", "", "__index", 7]) {
      const body = JSON.parse(roomDeleteBody({ title: "T", copiedTo }) ?? "null") as Record<string, unknown>
      expect(body["copiedTo"]).toBeUndefined()
    }
  })

  // Unit 27C, W3: the former ids of the document, for the links to them.
  it("passes on the former ids that the hub would accept as room names", () => {
    const body = JSON.parse(roomDeleteBody({ title: "T", formerIds: ["old-1", "__index", "a/b", 3, "old-2"] }) ?? "null") as Record<string, unknown>
    expect(body["formerIds"]).toEqual(["old-1", "old-2"])
    const none = JSON.parse(roomDeleteBody({ title: "T", formerIds: "old-1" }) ?? "null") as Record<string, unknown>
    expect(none["formerIds"]).toBeUndefined()
  })

  // Unit 27D, W2: the group, the template mark, and the daily date of the
  // document, only in their own shapes.
  it("passes on the group id, the template mark, and the daily date in their own shapes only", () => {
    const body = JSON.parse(roomDeleteBody({ title: "T", groupId: "g-1", template: true, dailyDate: "2026-10-05" }) ?? "null") as Record<string, unknown>
    expect(body).toMatchObject({ groupId: "g-1", template: true, dailyDate: "2026-10-05" })
    const bad = JSON.parse(roomDeleteBody({ title: "T", groupId: "a/b", template: "yes", dailyDate: "Monday" }) ?? "null") as Record<string, unknown>
    expect([bad["groupId"], bad["template"], bad["dailyDate"]]).toEqual([undefined, undefined, undefined])
  })

  it("drops a state vector that is not base64 text", () => {
    for (const seenStateVector of [42, "not base64!", "A".repeat(900 * 1024 + 4)]) {
      const body = JSON.parse(roomDeleteBody({ title: "T", seenStateVector }) ?? "null") as Record<string, unknown>
      expect(body["seenStateVector"]).toBeUndefined()
    }
  })
})
