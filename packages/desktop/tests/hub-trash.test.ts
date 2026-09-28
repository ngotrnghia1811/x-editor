import { randomUUID } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { deleteRoomFromMain, roomDeleteBody } from "../src/main/hub-room-delete"
import { buildTrashListUrl, buildTrashRestoreUrl, listTrashFromMain, restoreTrashFromMain } from "../src/main/hub-trash"

describe("hub trash URLs (Unit 24B, S2)", () => {
  it("maps a ws: or wss: hub address to the trash endpoints", () => {
    const id = randomUUID()
    expect(buildTrashListUrl("ws://192.0.2.20:17017")).toBe("http://192.0.2.20:17017/trash")
    expect(buildTrashRestoreUrl("wss://hub.example/", id)).toBe(`https://hub.example/trash/${id}/restore`)
  })

  it("refuses another scheme, a user name in the address, and an id that the hub never made", () => {
    expect(buildTrashListUrl("http://127.0.0.1:1")).toBeNull()
    expect(buildTrashListUrl("ws://user:secret@127.0.0.1:1")).toBeNull()
    expect(buildTrashListUrl(7)).toBeNull()
    for (const id of ["", "../x", "not-an-id", 42, `${randomUUID()}/x`]) {
      expect(buildTrashRestoreUrl("ws://127.0.0.1:1", id), JSON.stringify(id)).toBeNull()
    }
  })

  it("passes only the five index fields of a delete, with their types", () => {
    expect(JSON.parse(roomDeleteBody({ title: "T", titleIsExplicit: true, createdAt: 1, updatedAt: 2, pinned: true, extra: "x" }) ?? "")).toEqual({
      title: "T",
      titleIsExplicit: true,
      createdAt: 1,
      updatedAt: 2,
      pinned: true,
    })
    expect(JSON.parse(roomDeleteBody({ title: 3, createdAt: "1" }) ?? "")).toEqual({
      title: null,
      titleIsExplicit: false,
      createdAt: null,
      updatedAt: null,
      pinned: false,
    })
    expect(roomDeleteBody(undefined)).toBeNull()
  })
})

// A Yjs update with the text "desktop trash text" in the `body` text of
// client 1, made once with `yjs` 13 in `packages/hub`. WHY a fixed value:
// the desktop package has no `yjs` dependency, and the test must not add
// one.
const TEXT_UPDATE_BASE64 = "AQEBAAQBBGJvZHkSZGVza3RvcCB0cmFzaCB0ZXh0AA=="

// A real hub with its origin policy on and Drive off. The main process
// sends no Origin header, the same as the room delete.
describe("hub trash from the main process against a real hub (Unit 24B, S2)", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-desktop-trash-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("deletes a room with its title, lists it in the trash, and restores it as a new room", async () => {
    const hubUrl = `ws://127.0.0.1:${hub.port}`
    const room = randomUUID()
    await writeFile(path.join(dataDir, `${room}.ybin`), Buffer.from(TEXT_UPDATE_BASE64, "base64"))

    await expect(deleteRoomFromMain(hubUrl, room, { title: "Desktop Trash", pinned: true })).resolves.toEqual({ status: 204 })
    const listed = await listTrashFromMain(hubUrl)
    expect(listed?.status).toBe(200)
    const items = (listed?.body as { items: Array<{ id: string; title: string }> }).items
    expect(items.map((item) => item.title)).toEqual(["Desktop Trash"])

    const restored = await restoreTrashFromMain(hubUrl, items[0]?.id)
    expect(restored?.status).toBe(200)
    const body = restored?.body as { room: string; title: string; pinned: boolean; state: string }
    expect(body.room).not.toBe(room)
    expect(body).toMatchObject({ title: "Desktop Trash", pinned: true })
    expect(body.state).toBe(TEXT_UPDATE_BASE64)

    const missing = await restoreTrashFromMain(hubUrl, items[0]?.id)
    expect(missing?.status).toBe(404)
  })

  it("resolves null, and does not throw, for a refused id or a hub that is not running", async () => {
    await expect(restoreTrashFromMain(`ws://127.0.0.1:${hub.port}`, "../etc")).resolves.toBeNull()
    await hub.close()
    await expect(listTrashFromMain(`ws://127.0.0.1:${hub.port}`)).resolves.toBeNull()
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
  })
})
