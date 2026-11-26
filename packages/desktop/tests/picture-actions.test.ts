import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ImageSync, IMAGE_TOO_LARGE_MESSAGE } from "../src/main/images/image-sync"
import { LocalImages } from "../src/main/images/local-images"
import {
  CROP_WRITE_FAILED_MESSAGE,
  NO_FOLDER_MESSAGE,
  PICKED_UNREADABLE_MESSAGE,
  PICTURE_MISSING_MESSAGE,
  PICTURE_NOT_IMAGE_MESSAGE,
  PICTURE_OUTSIDE_MESSAGE,
  PictureActions,
} from "../src/main/images/picture-actions"
import { CROP_FORMAT_MESSAGE, CROP_NAME_MESSAGE } from "../src/main/images/picture-actions-rules"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const CROPPED = Buffer.concat([PNG, Buffer.from([7])])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3, 4, 5])
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from([1, 2, 3])])
const GIF = Buffer.from("GIF89a-bytes")
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')

// Unit 36B (Q-A 24.6): the work behind the image menu, on temp folders only.
describe("PictureActions", () => {
  let base = ""
  let root = ""
  let outside = ""
  let writes = 0
  let actions: PictureActions
  const importCalls: { name: string; size: number }[] = []

  const makeActions = (rootOf: () => string | null): PictureActions =>
    new PictureActions({
      rootOf,
      importBytes: async (rawName, bytes) => {
        importCalls.push({ name: rawName, size: bytes.length })
        return { ok: true, name: rawName, src: `images/${encodeURIComponent(rawName)}` }
      },
      imageWritten: () => {
        writes += 1
      },
    })

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-picture-actions-"))
    root = path.join(base, "sync")
    outside = path.join(base, "outside")
    await mkdir(path.join(root, "blog"), { recursive: true })
    await mkdir(path.join(root, "images"), { recursive: true })
    await mkdir(outside, { recursive: true })
    writes = 0
    importCalls.length = 0
    actions = makeActions(() => root)
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  describe("read", () => {
    it("gives the bytes and the type of a picture of the sync folder", async () => {
      await writeFile(path.join(root, "blog", "fig.png"), PNG)
      const answer = await actions.read("blog/fig.png")
      expect(answer.ok).toBe(true)
      if (!answer.ok) return
      expect(answer.bytes.equals(PNG)).toBe(true)
      expect(answer.type).toBe("image/png")
    })

    it("refuses a missing file, a bad key, a text file, and no linked folder", async () => {
      await writeFile(path.join(root, "blog", "note.txt"), "x")
      expect(await actions.read("blog/none.png")).toEqual({ ok: false, message: PICTURE_MISSING_MESSAGE })
      expect(await actions.read("../outside/x.png")).toEqual({ ok: false, message: PICTURE_NOT_IMAGE_MESSAGE })
      expect(await actions.read("blog/note.txt")).toEqual({ ok: false, message: PICTURE_NOT_IMAGE_MESSAGE })
      expect(await actions.read(42)).toEqual({ ok: false, message: PICTURE_NOT_IMAGE_MESSAGE })
      expect(await makeActions(() => null).read("blog/fig.png")).toEqual({ ok: false, message: NO_FOLDER_MESSAGE })
    })

    it("refuses a link that leaves the sync folder", async () => {
      await writeFile(path.join(outside, "secret.png"), PNG)
      await symlink(path.join(outside, "secret.png"), path.join(root, "blog", "link.png"))
      expect((await actions.read("blog/link.png")).ok).toBe(false)
    })
  })

  describe("realPath", () => {
    it("gives the real file inside the sync folder", async () => {
      await writeFile(path.join(root, "blog", "fig.png"), PNG)
      const answer = await actions.realPath("blog/fig.png")
      expect(answer).toEqual({ ok: true, path: path.join(await realpath(root), "blog", "fig.png") })
    })

    it("gives no path for a missing file, a folder, a link out of the folder, or a bad key", async () => {
      await writeFile(path.join(outside, "secret.png"), PNG)
      await symlink(path.join(outside, "secret.png"), path.join(root, "blog", "link.png"))
      const refused = { ok: false, message: PICTURE_OUTSIDE_MESSAGE }
      expect(await actions.realPath("blog/none.png")).toEqual(refused)
      expect(await actions.realPath("blog/link.png")).toEqual(refused)
      expect(await actions.realPath("../outside/secret.png")).toEqual(refused)
      expect(await actions.realPath(null)).toEqual(refused)
      expect(await makeActions(() => null).realPath("blog/fig.png")).toEqual({ ok: false, message: NO_FOLDER_MESSAGE })
    })
  })

  describe("crop", () => {
    it("writes `<name> (crop).<ext>` next to the source and keeps the source", async () => {
      await writeFile(path.join(root, "blog", "fig.png"), PNG)
      const answer = await actions.crop("blog/fig.png", CROPPED)
      expect(answer).toEqual({ ok: true, name: "fig (crop).png", src: null })
      expect((await readFile(path.join(root, "blog", "fig.png"))).equals(PNG)).toBe(true)
      expect((await readFile(path.join(root, "blog", "fig (crop).png"))).equals(CROPPED)).toBe(true)
      expect(writes).toBe(0)
    })

    it("takes `(crop 2)`, then `(crop 3)`, and never overwrites a file", async () => {
      await writeFile(path.join(root, "blog", "fig.png"), PNG)
      await writeFile(path.join(root, "blog", "fig (crop).png"), JPEG)
      const second = await actions.crop("blog/fig.png", CROPPED)
      expect(second).toEqual({ ok: true, name: "fig (crop 2).png", src: null })
      const third = await actions.crop("blog/fig.png", Buffer.concat([CROPPED, Buffer.from([8])]))
      expect(third).toEqual({ ok: true, name: "fig (crop 3).png", src: null })
      expect((await readFile(path.join(root, "blog", "fig (crop).png"))).equals(JPEG)).toBe(true)
      expect((await readFile(path.join(root, "blog", "fig (crop 2).png"))).equals(CROPPED)).toBe(true)
    })

    it("crops a crop to the next number, not to a doubled suffix", async () => {
      await writeFile(path.join(root, "blog", "fig (crop).png"), PNG)
      expect(await actions.crop("blog/fig (crop).png", CROPPED)).toEqual({ ok: true, name: "fig (crop 2).png", src: null })
    })

    it("crops a JPEG and a WebP with their own extension", async () => {
      await writeFile(path.join(root, "blog", "a.jpg"), JPEG)
      await writeFile(path.join(root, "blog", "b.webp"), WEBP)
      expect(await actions.crop("blog/a.jpg", Buffer.concat([JPEG, Buffer.from([9])]))).toEqual({ ok: true, name: "a (crop).jpg", src: null })
      expect(await actions.crop("blog/b.webp", Buffer.concat([WEBP, Buffer.from([9])]))).toEqual({ ok: true, name: "b (crop).webp", src: null })
    })

    it("refuses an SVG and a GIF and writes nothing", async () => {
      await writeFile(path.join(root, "blog", "a.svg"), SVG)
      await writeFile(path.join(root, "blog", "b.gif"), GIF)
      expect(await actions.crop("blog/a.svg", PNG)).toEqual({ ok: false, message: CROP_FORMAT_MESSAGE })
      expect(await actions.crop("blog/b.gif", PNG)).toEqual({ ok: false, message: CROP_FORMAT_MESSAGE })
      expect((await readdir(path.join(root, "blog"))).sort()).toEqual(["a.svg", "b.gif"])
    })

    it("refuses a missing source, bytes that do not fit the name, and no folder", async () => {
      await writeFile(path.join(root, "blog", "fig.png"), PNG)
      expect(await actions.crop("blog/none.png", PNG)).toEqual({ ok: false, message: PICTURE_MISSING_MESSAGE })
      expect(await actions.crop("blog/fig.png", JPEG)).toEqual({ ok: false, message: CROP_WRITE_FAILED_MESSAGE })
      expect(await actions.crop("blog/fig.png", Buffer.alloc(0))).toEqual({ ok: false, message: CROP_WRITE_FAILED_MESSAGE })
      expect(await actions.crop("blog/fig.png", Buffer.alloc(20 * 1024 * 1024 + 1))).toEqual({ ok: false, message: IMAGE_TOO_LARGE_MESSAGE })
      expect(await actions.crop(7, PNG)).toEqual({ ok: false, message: PICTURE_NOT_IMAGE_MESSAGE })
      expect(await makeActions(() => null).crop("blog/fig.png", PNG)).toEqual({ ok: false, message: NO_FOLDER_MESSAGE })
      expect((await readdir(path.join(root, "blog"))).sort()).toEqual(["fig.png"])
    })

    it("refuses a name that would be too long", async () => {
      const longName = `${"a".repeat(190)}.png`
      await writeFile(path.join(root, "blog", longName), PNG)
      expect(await actions.crop(`blog/${longName}`, CROPPED)).toEqual({ ok: false, message: CROP_NAME_MESSAGE })
    })

    it("asks for the hub pass and answers the image path for a crop in the images folder", async () => {
      await writeFile(path.join(root, "images", "photo one.png"), PNG)
      const answer = await actions.crop("images/photo one.png", CROPPED)
      expect(answer).toEqual({ ok: true, name: "photo one (crop).png", src: "images/photo%20one%20%28crop%29.png" })
      expect(writes).toBe(1)
      expect((await readFile(path.join(root, "images", "photo one (crop).png"))).equals(CROPPED)).toBe(true)
    })

    it("crops a picture at the top of the sync folder", async () => {
      await writeFile(path.join(root, "fig.png"), PNG)
      expect(await actions.crop("fig.png", CROPPED)).toEqual({ ok: true, name: "fig (crop).png", src: null })
      expect((await readdir(root)).sort()).toEqual(["blog", "fig (crop).png", "fig.png", "images", ])
    })

    it("leaves no temp file behind", async () => {
      await writeFile(path.join(root, "blog", "fig.png"), PNG)
      await actions.crop("blog/fig.png", CROPPED)
      await actions.crop("blog/fig.png", CROPPED)
      expect((await readdir(path.join(root, "blog"))).filter((name) => name.includes(".tmp"))).toEqual([])
    })
  })

  describe("replace", () => {
    it("gives the picked file the place of a drop and keeps the file name", async () => {
      const picked = path.join(outside, "new photo.png")
      await writeFile(picked, PNG)
      const answer = await actions.replace(picked)
      expect(answer.ok).toBe(true)
      expect(importCalls).toEqual([{ name: "new photo.png", size: PNG.length }])
    })

    it("refuses a missing file, a folder, and a file over 20 MB", async () => {
      const big = path.join(outside, "big.png")
      await writeFile(big, Buffer.alloc(20 * 1024 * 1024 + 1))
      expect(await actions.replace(path.join(outside, "none.png"))).toEqual({ ok: false, message: PICKED_UNREADABLE_MESSAGE })
      expect(await actions.replace(outside)).toEqual({ ok: false, message: PICKED_UNREADABLE_MESSAGE })
      expect(await actions.replace(big)).toEqual({ ok: false, message: IMAGE_TOO_LARGE_MESSAGE })
      expect(importCalls).toEqual([])
    })

    it("writes into the images folder with the real import and refuses text", async () => {
      const real = new PictureActions({
        rootOf: () => root,
        importBytes: (rawName, bytes) => new ImageSync(new LocalImages(() => root)).importBytes(rawName, bytes),
        imageWritten: () => undefined,
      })
      const picked = path.join(outside, "pic.png")
      const text = path.join(outside, "note.png")
      await writeFile(picked, PNG)
      await writeFile(text, "not an image")
      const answer = await real.replace(picked)
      expect(answer).toEqual({ ok: true, name: "pic.png", src: "images/pic.png" })
      expect((await readFile(path.join(root, "images", "pic.png"))).equals(PNG)).toBe(true)
      expect((await real.replace(text)).ok).toBe(false)
    })
  })
})
