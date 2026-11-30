import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { hashBytes, readPicture, statPicture, writePicture } from "../src/main/images/picture-files"
import { pictureVersion } from "../src/main/images/picture-rules"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const PNG_OTHER = Buffer.concat([PNG, Buffer.from([0])])
const IMAGE_LIMIT = 20 * 1024 * 1024

// Unit 35C (Q-A 19.5): the guarded picture files of the sync folder, on temp
// folders only.
describe("picture files", () => {
  let base = ""
  let root = ""
  let outside = ""

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-picture-files-"))
    root = path.join(base, "sync")
    outside = path.join(base, "outside")
    await mkdir(path.join(root, "blog-figures"), { recursive: true })
    await mkdir(outside, { recursive: true })
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it("reads a picture from a subfolder with its hash, type and file facts", async () => {
    await writeFile(path.join(root, "blog-figures", "fig (ink).png"), PNG)
    const read = await readPicture(root, "blog-figures/fig (ink).png")
    expect(read.kind).toBe("ok")
    if (read.kind !== "ok") return
    expect(read.file.bytes.equals(PNG)).toBe(true)
    expect(read.file.hash).toBe(hashBytes(PNG))
    expect(read.file.type).toBe("image/png")
    expect(read.file.size).toBe(PNG.length)
    expect(await statPicture(root, "blog-figures/fig (ink).png")).toMatchObject({ size: PNG.length })
  })

  it("reports a missing file, a folder, and a path that is not a key", async () => {
    expect((await readPicture(root, "blog-figures/none.png")).kind).toBe("missing")
    expect((await readPicture(root, "blog-figures.png")).kind).toBe("missing")
    await mkdir(path.join(root, "dir.png"))
    expect((await readPicture(root, "dir.png")).kind).toBe("missing")
    expect(await statPicture(root, "dir.png")).toBe(null)
    expect((await readPicture(root, "../outside/x.png")).kind).toBe("missing")
    expect((await readPicture(root, "/etc/x.png")).kind).toBe("missing")
  })

  it("refuses bytes that are no image and a file over 20 MB", async () => {
    await writeFile(path.join(root, "blog-figures", "fake.png"), "hello world")
    expect((await readPicture(root, "blog-figures/fake.png")).kind).toBe("not-image")
    await writeFile(path.join(root, "blog-figures", "wrong.gif"), PNG)
    expect((await readPicture(root, "blog-figures/wrong.gif")).kind).toBe("not-image")
    const big = Buffer.alloc(IMAGE_LIMIT + 1)
    PNG.copy(big)
    await writeFile(path.join(root, "blog-figures", "big.png"), big)
    expect((await readPicture(root, "blog-figures/big.png")).kind).toBe("too-large")
  })

  it("does not read a file through a link that leaves the sync folder", async () => {
    await writeFile(path.join(outside, "secret.png"), PNG)
    await symlink(path.join(outside, "secret.png"), path.join(root, "blog-figures", "link.png"))
    await symlink(outside, path.join(root, "linked-folder"))
    expect((await readPicture(root, "blog-figures/link.png")).kind).toBe("missing")
    expect((await readPicture(root, "linked-folder/secret.png")).kind).toBe("missing")
    expect(await statPicture(root, "linked-folder/secret.png")).toBe(null)
  })

  it("reads a link whose target stays inside the sync folder", async () => {
    await writeFile(path.join(root, "blog-figures", "real.png"), PNG)
    await symlink(path.join(root, "blog-figures", "real.png"), path.join(root, "alias.png"))
    expect((await readPicture(root, "alias.png")).kind).toBe("ok")
  })

  // Unit 38K (Q-A 19.5): x-pdf writes the ink copy into a hidden temp file
  // and renames it onto the copy name. The rename gives the copy name a new
  // inode and the mtime of the temp file, so the version changes. The copy
  // name never disappears.
  describe("a rename onto the ink copy name", () => {
    const copy = "blog-figures/fig (ink).png"
    const hiddenTemp = ".x-pdf-abcdef123456.tmp"

    it("changes the version when the bytes change", async () => {
      await writeFile(path.join(root, copy), PNG)
      const before = pictureVersion(await statPicture(root, copy))
      await writeFile(path.join(root, "blog-figures", hiddenTemp), PNG_OTHER)
      await rename(path.join(root, "blog-figures", hiddenTemp), path.join(root, copy))
      const after = pictureVersion(await statPicture(root, copy))
      expect(after).not.toBe(before)
      const read = await readPicture(root, copy)
      expect(read.kind === "ok" && read.file.bytes.equals(PNG_OTHER)).toBe(true)
    })

    it("changes the version when the size stays and only the time changes", async () => {
      await writeFile(path.join(root, copy), PNG)
      const old = new Date("2026-01-01T00:00:00Z")
      await utimes(path.join(root, copy), old, old)
      const before = pictureVersion(await statPicture(root, copy))
      const temp = path.join(root, "blog-figures", hiddenTemp)
      await writeFile(temp, Buffer.from(PNG))
      await rename(temp, path.join(root, copy))
      const after = pictureVersion(await statPicture(root, copy))
      expect(after).not.toBe(before)
    })

    it("never shows the hidden temp file as a picture", async () => {
      await writeFile(path.join(root, "blog-figures", hiddenTemp), PNG)
      expect((await readPicture(root, `blog-figures/${hiddenTemp}`)).kind).toBe("missing")
      expect(await statPicture(root, `blog-figures/${hiddenTemp}`)).toBe(null)
    })
  })

  describe("writePicture", () => {
    it("writes a new picture, makes its folders, and leaves no temporary file", async () => {
      expect(await writePicture(root, "new-group/sub/fig.png", PNG, null)).toBe("written")
      expect((await readFile(path.join(root, "new-group", "sub", "fig.png"))).equals(PNG)).toBe(true)
      expect(await readdir(path.join(root, "new-group", "sub"))).toEqual(["fig.png"])
    })

    it("does not replace a file that appeared when the caller saw none", async () => {
      await writeFile(path.join(root, "blog-figures", "fig.png"), PNG_OTHER)
      expect(await writePicture(root, "blog-figures/fig.png", PNG, null)).toBe("changed")
      expect((await readFile(path.join(root, "blog-figures", "fig.png"))).equals(PNG_OTHER)).toBe(true)
      expect((await readdir(path.join(root, "blog-figures"))).filter((name) => name.endsWith(".tmp"))).toEqual([])
    })

    it("replaces the file that the caller saw, and only that file", async () => {
      await writeFile(path.join(root, "blog-figures", "fig.png"), PNG)
      expect(await writePicture(root, "blog-figures/fig.png", PNG_OTHER, hashBytes(PNG))).toBe("written")
      expect((await readFile(path.join(root, "blog-figures", "fig.png"))).equals(PNG_OTHER)).toBe(true)
    })

    it("keeps a file that another app changed after the caller read it", async () => {
      await writeFile(path.join(root, "blog-figures", "fig.png"), PNG_OTHER)
      expect(await writePicture(root, "blog-figures/fig.png", PNG, hashBytes(PNG))).toBe("changed")
      expect((await readFile(path.join(root, "blog-figures", "fig.png"))).equals(PNG_OTHER)).toBe(true)
    })

    it("keeps a file that the caller saw as missing but is a folder or a link", async () => {
      await mkdir(path.join(root, "blog-figures", "dir.png"))
      expect(await writePicture(root, "blog-figures/dir.png", PNG, null)).toBe("changed")
      await writeFile(path.join(outside, "target.png"), PNG_OTHER)
      await symlink(path.join(outside, "target.png"), path.join(root, "blog-figures", "link.png"))
      expect(await writePicture(root, "blog-figures/link.png", PNG, null)).toBe("changed")
      expect((await readFile(path.join(outside, "target.png"))).equals(PNG_OTHER)).toBe(true)
    })

    it("refuses a path that leaves the sync folder and writes nothing outside", async () => {
      expect(await writePicture(root, "../outside/x.png", PNG, null)).toBe("refused")
      expect(await writePicture(root, "/tmp/x.png", PNG, null)).toBe("refused")
      expect(await writePicture(root, "a/../../outside/x.png", PNG, null)).toBe("refused")
      expect(await readdir(outside)).toEqual([])
    })

    it("refuses a folder that is a link to another place", async () => {
      await symlink(outside, path.join(root, "linked-folder"))
      expect(await writePicture(root, "linked-folder/x.png", PNG, null)).toBe("refused")
      expect(await writePicture(root, "linked-folder/deeper/x.png", PNG, null)).toBe("refused")
      expect(await readdir(outside)).toEqual([])
    })

    it("refuses a folder name that is a file", async () => {
      await writeFile(path.join(root, "blog-figures", "a.png"), PNG)
      expect(await writePicture(root, "blog-figures/a.png/b.png", PNG, null)).toBe("refused")
    })

    it("refuses bytes that are no image, an empty body, and bytes over 20 MB", async () => {
      expect(await writePicture(root, "blog-figures/fig.png", Buffer.from("text"), null)).toBe("refused")
      expect(await writePicture(root, "blog-figures/fig.png", Buffer.alloc(0), null)).toBe("refused")
      const big = Buffer.alloc(IMAGE_LIMIT + 1)
      PNG.copy(big)
      expect(await writePicture(root, "blog-figures/fig.png", big, null)).toBe("refused")
      expect(await readdir(path.join(root, "blog-figures"))).toEqual([])
    })

    it("refuses when the sync folder does not exist", async () => {
      expect(await writePicture(path.join(base, "missing"), "a/fig.png", PNG, null)).toBe("refused")
    })
  })
})
