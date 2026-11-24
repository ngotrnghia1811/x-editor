import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { hubImagesOrigin, listHubImages } from "../src/main/images/hub-images"
import { IMAGE_NOT_AN_IMAGE_MESSAGE, IMAGE_NO_FOLDER_MESSAGE, IMAGE_TOO_LARGE_MESSAGE, ImageSync } from "../src/main/images/image-sync"
import { LocalImages } from "../src/main/images/local-images"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0])

// Unit 35A (Q-A 14.4): two Macs and one real hub, all in temp folders.
describe("ImageSync", () => {
  let hub: Hub
  let hubDir: string
  let rootA: string
  let rootB: string
  let origin: string

  beforeEach(async () => {
    hubDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-sync-hub-"))
    rootA = await mkdtemp(path.join(os.tmpdir(), "x-editor-sync-a-"))
    rootB = await mkdtemp(path.join(os.tmpdir(), "x-editor-sync-b-"))
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir: hubDir, allowedOrigins: [] })
    origin = hubImagesOrigin(`ws://127.0.0.1:${hub.port}`) ?? ""
  })

  afterEach(async () => {
    await hub.close()
    await Promise.all([hubDir, rootA, rootB].map((dir) => rm(dir, { recursive: true, force: true })))
  })

  function mac(root: string | null): { sync: ImageSync; local: LocalImages } {
    const local = new LocalImages(() => root)
    const sync = new ImageSync(local)
    sync.setHubOrigin(origin)
    return { sync, local }
  }

  it("writes the file into images/ and sends a copy to the hub", async () => {
    const a = mac(rootA)
    const answer = await a.sync.importBytes("Photo.PNG", PNG)
    expect(answer).toEqual({ ok: true, name: "Photo.png", src: "images/Photo.png" })
    expect((await readFile(path.join(rootA, "images", "Photo.png"))).equals(PNG)).toBe(true)
    expect(await listHubImages(origin)).toEqual([{ name: "Photo.png", bytes: PNG.length }])
  })

  it("adds ' 2' for a name clash, with the folder and with the hub", async () => {
    const a = mac(rootA)
    await a.sync.importBytes("photo.png", PNG)
    const second = await a.sync.importBytes("photo.png", Buffer.concat([PNG, Buffer.from([7])]))
    expect(second).toMatchObject({ ok: true, name: "photo 2.png", src: "images/photo%202.png" })
    // Mac B never saw the file, but the hub names it, so B picks " 3".
    const b = mac(rootB)
    const third = await b.sync.importBytes("photo.png", Buffer.concat([PNG, Buffer.from([9])]))
    expect(third).toMatchObject({ ok: true, name: "photo 3.png" })
  })

  it("gives the second Mac the image through one reconcile pass", async () => {
    const a = mac(rootA)
    const b = mac(rootB)
    await a.sync.importBytes("shot.png", PNG)
    const result = await b.sync.reconcile()
    expect(result.downloaded).toBe(1)
    expect((await readFile(path.join(rootB, "images", "shot.png"))).equals(PNG)).toBe(true)
    expect((await b.sync.reconcile()).downloaded).toBe(0)
  })

  it("sends an image that only this Mac has", async () => {
    const offline = mac(rootA)
    offline.sync.setHubOrigin(null)
    await offline.sync.importBytes("late.png", PNG)
    expect(await listHubImages(origin)).toEqual([])
    offline.sync.setHubOrigin(origin)
    expect((await offline.sync.reconcile()).uploaded).toBe(1)
    expect((await listHubImages(origin))?.map((entry) => entry.name)).toEqual(["late.png"])
  })

  it("fetches one missing image for a display", async () => {
    const a = mac(rootA)
    const b = mac(rootB)
    await a.sync.importBytes("one.png", PNG)
    expect(await b.sync.fetchOne("one.png")).toBe(true)
    expect(await b.local.read("one.png")).not.toBeNull()
    expect(await b.sync.fetchOne("none.png")).toBe(false)
  })

  it("keeps both copies when a name has other bytes on the two sides", async () => {
    const a = mac(rootA)
    await a.sync.importBytes("same.png", PNG)
    const other = Buffer.concat([PNG, Buffer.from([5])])
    await writeFile(path.join(rootB, "placeholder"), "")
    const b = mac(rootB)
    await b.local.write("same.png", other)
    await b.sync.reconcile()
    expect((await readFile(path.join(rootB, "images", "same.png"))).equals(other)).toBe(true)
    expect((await readFile(path.join(rootA, "images", "same.png"))).equals(PNG)).toBe(true)
  })

  it("refuses a file that is no image, an image over 20 MB, and a Mac with no folder", async () => {
    const a = mac(rootA)
    expect(await a.sync.importBytes("notes.png", Buffer.from("hello"))).toEqual({ ok: false, message: IMAGE_NOT_AN_IMAGE_MESSAGE })
    expect(await a.sync.importBytes("big.png", Buffer.alloc(20 * 1024 * 1024 + 1))).toEqual({ ok: false, message: IMAGE_TOO_LARGE_MESSAGE })
    expect(await mac(null).sync.importBytes("a.png", PNG)).toEqual({ ok: false, message: IMAGE_NO_FOLDER_MESSAGE })
    expect(await a.local.names()).toEqual([])
  })

  it("fixes the extension to the kind of the bytes", async () => {
    const a = mac(rootA)
    expect(await a.sync.importBytes("camera.png", JPEG)).toMatchObject({ ok: true, name: "camera.jpg" })
    expect(await a.sync.importBytes("noname", PNG)).toMatchObject({ ok: true, name: "noname.png" })
  })

  it("keeps working with a hub that cannot be reached", async () => {
    const a = mac(rootA)
    a.sync.setHubOrigin("http://127.0.0.1:1")
    expect(await a.sync.importBytes("offline.png", PNG)).toMatchObject({ ok: true, name: "offline.png" })
    expect(await a.sync.reconcile()).toEqual({ downloaded: 0, uploaded: 0, clashes: [] })
  })
})
