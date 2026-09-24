import { randomUUID } from "node:crypto"
import { mkdtemp, readdir, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import WS from "ws"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { roomFilePath } from "../src/persistence"
import { MAX_ROOM_NAME_LENGTH, validateRoomName } from "../src/room-name"
import { startHub, type Hub } from "../src/server"

// Part 4, test 5 (hub half): "Assert the hub rejects an empty name, a
// 200-character name, and a name with a slash."
describe("room name validation, pure", () => {
  it("rejects an empty name", () => {
    expect(validateRoomName("").valid).toBe(false)
    expect(validateRoomName("").reason).toMatch(/empty/)
  })

  it("rejects a name longer than 128 characters", () => {
    const longName = "a".repeat(200)
    expect(longName).toHaveLength(200)
    expect(validateRoomName(longName).valid).toBe(false)
    expect(validateRoomName(longName).reason).toMatch(/128/)
  })

  it("accepts the 128 character boundary and rejects one character past it", () => {
    expect(validateRoomName("a".repeat(MAX_ROOM_NAME_LENGTH)).valid).toBe(true)
    expect(validateRoomName("a".repeat(MAX_ROOM_NAME_LENGTH + 1)).valid).toBe(false)
  })

  it("rejects a name with a forward or backward slash", () => {
    expect(validateRoomName("a/b").valid).toBe(false)
    expect(validateRoomName("a\\b").valid).toBe(false)
  })

  it("accepts a normal document id, and accepts __index (a hub-level guard, not a reserved-name guard)", () => {
    expect(validateRoomName(randomUUID()).valid).toBe(true)
    // Section 2.5: "The __index room persists exactly like any other
    // room. Do not special case it in persistence." Rejecting `__index`
    // is the CLIENT's job (`packages/editor/src/collab/room.ts`'s
    // `isReservedRoomName`), proven by `packages/editor/tests/room.test.ts`.
    expect(validateRoomName("__index").valid).toBe(true)
  })
})

describe("the hub rejects an invalid room name at connection time", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-room-guard-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  function connectRaw(pathSegment: string): Promise<{ code: number; reason: string }> {
    return new Promise((resolve, reject) => {
      const socket = new WS(`ws://127.0.0.1:${hub.port}/${pathSegment}`)
      const timer = setTimeout(() => reject(new Error("Timed out waiting for the socket to close")), 5000)
      socket.on("close", (code: number, reasonBuffer: Buffer) => {
        clearTimeout(timer)
        resolve({ code, reason: reasonBuffer.toString() })
      })
      // A close sent before the handshake finishes can also surface as an
      // `error` event on some `ws` client versions. The `close` listener
      // above carries the actual assertion, so an error here is swallowed
      // instead of failing the test with an unhandled rejection.
      socket.on("error", () => {})
    })
  }

  it("closes a connection with an empty room name and writes no file", async () => {
    const result = await connectRaw("")
    expect(result.code).toBe(4400)
    expect(await readdir(dataDir)).toHaveLength(0)
  })

  it("closes a connection with a 200-character room name", async () => {
    const result = await connectRaw("a".repeat(200))
    expect(result.code).toBe(4400)
    expect(await readdir(dataDir)).toHaveLength(0)
  })

  it("closes a connection whose decoded room name contains a slash", async () => {
    // `%2F` decodes to `/`. The raw URL text has no literal slash in this
    // path segment; the guard must still catch it after decoding, the
    // same decoding `persistence.ts`'s `roomFilePath` performs.
    const result = await connectRaw("a%2Fb")
    expect(result.code).toBe(4400)
    await expect(stat(roomFilePath(dataDir, "a/b"))).rejects.toThrow()
  })

  it("still accepts a normal room name on the same hub", async () => {
    const result = await new Promise<{ opened: boolean }>((resolve, reject) => {
      const socket = new WS(`ws://127.0.0.1:${hub.port}/${randomUUID()}`)
      const timer = setTimeout(() => reject(new Error("Timed out waiting for the socket to open")), 5000)
      socket.on("open", () => {
        clearTimeout(timer)
        socket.close()
        resolve({ opened: true })
      })
      socket.on("error", (error) => reject(error))
    })
    expect(result.opened).toBe(true)
  })
})
