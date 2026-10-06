import { randomUUID } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildVersionListUrl, buildVersionReadUrl, listVersionsFromMain, readVersionFromMain, saveVersionFromMain } from "../src/main/hub-versions"

describe("hub version URLs (Unit 27B, S4)", () => {
  it("maps a ws: or wss: hub address and a document room to the version endpoints", () => {
    const room = randomUUID()
    expect(buildVersionListUrl("ws://192.0.2.20:17017", room)).toBe(`http://192.0.2.20:17017/versions/${room}`)
    expect(buildVersionReadUrl("wss://hub.example/", room, "1790000000000-0a1b2c3d")).toBe(`https://hub.example/versions/${room}/1790000000000-0a1b2c3d`)
  })

  it("refuses another scheme, a user name, a reserved or bad room, and an id that the hub never made", () => {
    const room = randomUUID()
    expect(buildVersionListUrl("http://127.0.0.1:1", room)).toBeNull()
    expect(buildVersionListUrl("ws://user:secret@127.0.0.1:1", room)).toBeNull()
    for (const bad of ["", ".", "..", "a/b", "__index", 7]) {
      expect(buildVersionListUrl("ws://127.0.0.1:1", bad), JSON.stringify(bad)).toBeNull()
    }
    for (const id of ["", "../x", "not-an-id", 42, "1790000000000-0a1b2c3d/x"]) {
      expect(buildVersionReadUrl("ws://127.0.0.1:1", room, id), JSON.stringify(id)).toBeNull()
    }
  })
})

// A Yjs update with the text "desktop trash text" in the `body` text of
// client 1 (`hub-trash.test.ts`). WHY a fixed value: the desktop package
// has no `yjs` dependency, and the test must not add one.
const TEXT_UPDATE_BASE64 = "AQEBAAQBBGJvZHkSZGVza3RvcCB0cmFzaCB0ZXh0AA=="

// A real hub with its origin policy on and Drive off. The main process
// sends no Origin header, the same as the trash.
describe("hub versions from the main process against a real hub (Unit 27B, S4)", () => {
  let dataDir: string
  let hub: Hub

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-desktop-versions-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
  })

  afterEach(async () => {
    await hub.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  it("saves the state of a room as a version, lists it, and reads it back", async () => {
    const hubUrl = `ws://127.0.0.1:${hub.port}`
    const room = randomUUID()
    await writeFile(path.join(dataDir, `${room}.ybin`), Buffer.from(TEXT_UPDATE_BASE64, "base64"))

    const saved = await saveVersionFromMain(hubUrl, room)
    expect(saved?.status).toBe(200)
    const savedBody = saved?.body as { id: string; reason: string; created: boolean }
    expect(savedBody).toMatchObject({ reason: "restore", created: true })

    const listed = await listVersionsFromMain(hubUrl, room)
    expect(listed?.status).toBe(200)
    expect((listed?.body as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([savedBody.id])

    const read = await readVersionFromMain(hubUrl, room, savedBody.id)
    expect(read?.status).toBe(200)
    expect((read?.body as { state: string }).state).toBe(TEXT_UPDATE_BASE64)
  })

  it("resolves null, and does not throw, for a refused value or a hub that is not running", async () => {
    const hubUrl = `ws://127.0.0.1:${hub.port}`
    await expect(readVersionFromMain(hubUrl, randomUUID(), "../etc")).resolves.toBeNull()
    await expect(saveVersionFromMain(hubUrl, "__index")).resolves.toBeNull()
    await hub.close()
    await expect(listVersionsFromMain(hubUrl, randomUUID())).resolves.toBeNull()
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [], drive: null })
  })
})
