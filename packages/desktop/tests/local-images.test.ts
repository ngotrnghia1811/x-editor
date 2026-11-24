import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { LocalImages } from "../src/main/images/local-images"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")

// Unit 35A: the images folder of this Mac. Every test uses a temp folder.
describe("LocalImages", () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "x-editor-local-images-"))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it("creates the folder, writes through a temporary file, and reads back", async () => {
    const images = new LocalImages(() => root)
    expect(await images.write("photo.png", PNG)).toBe("created")
    expect((await readFile(path.join(root, "images", "photo.png"))).equals(PNG)).toBe(true)
    expect((await readdir(path.join(root, "images"))).filter((name) => name.endsWith(".tmp"))).toEqual([])
    const read = await images.read("photo.png")
    expect(read?.type).toBe("image/png")
    expect(read?.bytes.equals(PNG)).toBe(true)
  })

  it("never replaces a file: the same bytes are fine, other bytes are a clash", async () => {
    const images = new LocalImages(() => root)
    await images.write("photo.png", PNG)
    expect(await images.write("photo.png", PNG)).toBe("same")
    expect(await images.write("photo.png", Buffer.concat([PNG, Buffer.from([1])]))).toBe("clash")
    expect((await readFile(path.join(root, "images", "photo.png"))).equals(PNG)).toBe(true)
  })

  it("lists image files only, and ignores hidden temp files and folders", async () => {
    const images = new LocalImages(() => root)
    await images.write("a.png", PNG)
    await writeFile(path.join(root, "images", "notes.txt"), "x")
    await writeFile(path.join(root, "images", ".half.tmp"), "x")
    await mkdir(path.join(root, "images", "sub.png"))
    expect(await images.names()).toEqual(["a.png"])
  })

  it("serves no link, no bad name, and nothing when no folder is linked", async () => {
    const images = new LocalImages(() => root)
    await images.write("a.png", PNG)
    await writeFile(path.join(root, "secret.png"), PNG)
    await symlink(path.join(root, "secret.png"), path.join(root, "images", "link.png"))
    expect(await images.read("link.png")).toBeNull()
    expect(await images.read("../secret.png")).toBeNull()
    expect(await images.read("missing.png")).toBeNull()
    const none = new LocalImages(() => null)
    expect(none.hasFolder()).toBe(false)
    expect(await none.names()).toEqual([])
    expect(await none.read("a.png")).toBeNull()
    await expect(none.write("a.png", PNG)).rejects.toThrow()
  })
})
