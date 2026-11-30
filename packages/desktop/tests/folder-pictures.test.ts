import { describe, expect, it } from "vitest"
import { FolderPictureIndex } from "../src/main/folder-link/folder-pictures"
import { MAX_NEW_FILE_BYTES, type DiskFile } from "../src/main/folder-link/folder-scan"
import { MAX_PICTURE_REFERENCES } from "../src/main/images/picture-rules"

// Unit 35E (Q-A 28.4, 29.2): the index reads only the .md files that changed
// and gives the merged picture keys. No disk: the test passes plain objects.
describe("FolderPictureIndex", () => {
  interface Disk {
    files: Map<string, { text: string | Uint8Array; ino: number; mtimeMs: number }>
    reads: string[]
  }

  function disk(): Disk {
    return { files: new Map(), reads: [] }
  }

  function put(state: Disk, relative: string, text: string | Uint8Array, mtimeMs = 1, ino = 1): void {
    state.files.set(relative, { text, ino, mtimeMs })
  }

  function listing(state: Disk): DiskFile[] {
    return [...state.files.entries()].map(([path, file]) => ({
      path,
      ino: file.ino,
      size: typeof file.text === "string" ? Buffer.byteLength(file.text) : file.text.byteLength,
      mtimeMs: file.mtimeMs,
    }))
  }

  const reader = (state: Disk) => async (relative: string): Promise<Uint8Array | null> => {
    state.reads.push(relative)
    const file = state.files.get(relative)
    if (file === undefined) return null
    return typeof file.text === "string" ? Buffer.from(file.text) : file.text
  }

  it("gives the keys of a document at the top and of a document in a group, with the 35D pair", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    put(state, "BLOGPOST/Post.md", '<img src="blog-figures/b.png" alt="b" width="876">')
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual([
      "BLOGPOST/blog-figures/b.png",
      "BLOGPOST/blog-figures/b (ink).png",
      "blog-figures/b.png",
      "blog-figures/b (ink).png",
      "blog-figures/a.png",
      "blog-figures/a (ink).png",
    ])
  })

  // Unit 38K (Q-A 41.4): each .png key is followed by its "(ink)" sibling.
  // x-pdf writes the sibling. The text of the document never names it.
  it("adds the ink copy key after each png key, and none for other types or for an ink path", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)\n\n![j](blog-figures/j.jpg)\n\n![i](<blog-figures/i (ink).png>)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual([
      "blog-figures/a.png",
      "blog-figures/a (ink).png",
      "blog-figures/j.jpg",
      "blog-figures/i (ink).png",
    ])
  })

  it("gives no key for a hidden temp name of x-pdf", async () => {
    const state = disk()
    put(state, "Top.md", "![t](blog-figures/.x-pdf-abcdef123456.tmp)\n\n![a](blog-figures/a.png)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/a.png", "blog-figures/a (ink).png"])
  })

  it("returns null when nothing changed, and reads no file again", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    put(state, "BLOGPOST/Post.md", "![b](blog-figures/b.png)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).not.toBeNull()
    expect(state.reads.sort()).toEqual(["BLOGPOST/Post.md", "Top.md"])
    state.reads.length = 0
    expect(await index.refresh(listing(state), reader(state))).toBeNull()
    expect(state.reads).toEqual([])
  })

  it("reads only the file that changed and announces the new keys", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    put(state, "Other.md", "![c](blog-figures/c.png)")
    const index = new FolderPictureIndex()
    await index.refresh(listing(state), reader(state))
    state.reads.length = 0
    put(state, "Top.md", "![a](blog-figures/a.png)\n\n![d](blog-figures/d.png)", 2)
    expect(await index.refresh(listing(state), reader(state))).toEqual([
      "blog-figures/c.png",
      "blog-figures/c (ink).png",
      "blog-figures/a.png",
      "blog-figures/a (ink).png",
      "blog-figures/d.png",
      "blog-figures/d (ink).png",
    ])
    expect(state.reads).toEqual(["Top.md"])
  })

  it("reads a file again when only its inode changed", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)", 1, 10)
    const index = new FolderPictureIndex()
    await index.refresh(listing(state), reader(state))
    state.reads.length = 0
    put(state, "Top.md", "![b](blog-figures/b.png)", 1, 11)
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/b.png", "blog-figures/b (ink).png"])
    expect(state.reads).toEqual(["Top.md"])
  })

  it("drops the keys of a file that is gone", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    put(state, "Other.md", "![c](blog-figures/c.png)")
    const index = new FolderPictureIndex()
    await index.refresh(listing(state), reader(state))
    state.files.delete("Top.md")
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/c.png", "blog-figures/c (ink).png"])
  })

  it("gives each key once when two files name the same picture", async () => {
    const state = disk()
    put(state, "A.md", "![a](blog-figures/a.png)")
    put(state, "B.md", "![a](blog-figures/a.png)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/a.png", "blog-figures/a (ink).png"])
  })

  it("orders the keys by file path, so every Mac cuts the cap at the same place", async () => {
    const state = disk()
    put(state, "B.md", "![b](blog-figures/b.png)")
    put(state, "A.md", "![a](blog-figures/a.png)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual([
      "blog-figures/a.png",
      "blog-figures/a (ink).png",
      "blog-figures/b.png",
      "blog-figures/b (ink).png",
    ])
  })

  it("keeps the cap of the keys", async () => {
    const state = disk()
    const lines = Array.from({ length: MAX_PICTURE_REFERENCES + 50 }, (_, index) => `![p](blog-figures/p${String(index).padStart(4, "0")}.png)`)
    put(state, "Many.md", lines.join("\n\n"))
    const index = new FolderPictureIndex()
    const keys = await index.refresh(listing(state), reader(state))
    expect(keys).toHaveLength(MAX_PICTURE_REFERENCES)
    expect(keys?.[0]).toBe("blog-figures/p0000.png")
    expect(keys?.[1]).toBe("blog-figures/p0000 (ink).png")
  })

  // Unit 38K: the cap counts every key, so ink siblings do not push a real picture out.
  // The cap of 800 holds the 400 png pictures that the old cap of 400 held, with their copies.
  it("holds 400 png pictures with their ink copies under the cap of 800", async () => {
    const state = disk()
    const lines = Array.from({ length: 400 }, (_, index) => `![p](blog-figures/p${String(index).padStart(4, "0")}.png)`)
    put(state, "Many.md", lines.join("\n\n"))
    const index = new FolderPictureIndex()
    const keys = await index.refresh(listing(state), reader(state))
    expect(keys).toHaveLength(800)
    expect(keys?.at(-2)).toBe("blog-figures/p0399.png")
    expect(keys?.at(-1)).toBe("blog-figures/p0399 (ink).png")
  })

  it("gives no keys for a file over 2 MB, and does not read it", async () => {
    const state = disk()
    const big = "![a](blog-figures/a.png)\n" + "x".repeat(MAX_NEW_FILE_BYTES)
    put(state, "Big.md", big)
    put(state, "Small.md", "![s](blog-figures/s.png)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/s.png", "blog-figures/s (ink).png"])
    expect(state.reads).toEqual(["Small.md"])
  })

  it("gives no keys for a file that is not UTF-8 text", async () => {
    const state = disk()
    put(state, "Binary.md", Uint8Array.from([0xff, 0xfe, 0x21, 0x5b, 0x61, 0x5d]))
    put(state, "Small.md", "![s](blog-figures/s.png)")
    const index = new FolderPictureIndex()
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/s.png", "blog-figures/s (ink).png"])
  })

  it("keeps the old keys of a file that a failed read could not give", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    const index = new FolderPictureIndex()
    await index.refresh(listing(state), reader(state))
    put(state, "Top.md", "![b](blog-figures/b.png)", 2)
    const failing = async (): Promise<Uint8Array | null> => {
      throw new Error("busy")
    }
    expect(await index.refresh(listing(state), failing)).toBeNull()
    expect(index.announced()).toEqual(["blog-figures/a.png", "blog-figures/a (ink).png"])
    // The next scan reads the file again, because its stamp is not stored.
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/b.png", "blog-figures/b (ink).png"])
  })

  it("keeps the old keys of a file that went away during the scan", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    const index = new FolderPictureIndex()
    await index.refresh(listing(state), reader(state))
    put(state, "Top.md", "![b](blog-figures/b.png)", 2)
    const gone = async (): Promise<Uint8Array | null> => null
    expect(await index.refresh(listing(state), gone)).toBeNull()
    expect(index.announced()).toEqual(["blog-figures/a.png", "blog-figures/a (ink).png"])
  })

  it("resets to no keys, and announces it once", async () => {
    const state = disk()
    put(state, "Top.md", "![a](blog-figures/a.png)")
    const index = new FolderPictureIndex()
    expect(index.reset()).toBeNull()
    await index.refresh(listing(state), reader(state))
    expect(index.reset()).toEqual([])
    expect(index.reset()).toBeNull()
    expect(index.announced()).toEqual([])
    // A new link reads the files again.
    state.reads.length = 0
    expect(await index.refresh(listing(state), reader(state))).toEqual(["blog-figures/a.png", "blog-figures/a (ink).png"])
    expect(state.reads).toEqual(["Top.md"])
  })

  it("gives no answer for an empty folder at the start", async () => {
    const index = new FolderPictureIndex()
    expect(index.announced()).toBeNull()
    expect(await index.refresh([], async () => null)).toBeNull()
    expect(index.announced()).toEqual([])
  })
})
