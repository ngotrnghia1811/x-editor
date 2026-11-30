import { describe, expect, it } from "vitest"
import { decidePicture, isStable, MAX_PICTURE_REFERENCES, pictureVersion, readPictureReferences, type PictureAction } from "../src/main/images/picture-rules"

// Unit 35C (Q-A 19.5): the pure rules of the picture sync. Each row of the
// table is one fact set. A hash is a short word here, because the rule only
// compares them.
describe("decidePicture", () => {
  const rows: Array<{ name: string; record: string | null; local: string | null; hub: string | null; action: PictureAction }> = [
    { name: "missing on both sides", record: null, local: null, hub: null, action: "none" },
    { name: "missing on both sides with an old record", record: "h1", local: null, hub: null, action: "none" },
    { name: "the same bytes and no record", record: null, local: "h1", hub: "h1", action: "same" },
    { name: "the same bytes and another record", record: "h0", local: "h1", hub: "h1", action: "same" },
    { name: "a new file that the hub lacks", record: null, local: "h1", hub: null, action: "send" },
    { name: "a file that the hub lost", record: "h1", local: "h1", hub: null, action: "send" },
    { name: "no file and a hub copy", record: null, local: null, hub: "h1", action: "fetch" },
    { name: "a deleted file and a hub copy", record: "h1", local: null, hub: "h1", action: "fetch" },
    { name: "this Mac changed the file", record: "h1", local: "h2", hub: "h1", action: "send" },
    { name: "the hub changed and the file is as synced", record: "h1", local: "h1", hub: "h2", action: "fetch" },
    { name: "both changed", record: "h1", local: "h2", hub: "h3", action: "conflict" },
    { name: "a file that was never synced and differs", record: null, local: "h2", hub: "h3", action: "conflict" },
    { name: "another app changed the file after a hub change", record: "h0", local: "h2", hub: "h3", action: "conflict" },
  ]
  it.each(rows)("$name gives $action", ({ record, local, hub, action }) => {
    expect(decidePicture({ record, local, hub })).toBe(action)
  })

  it("never gives fetch for a file that differs from its record and from the hub", () => {
    for (const record of [null, "h0", "h1", "h2", "h3"]) {
      for (const local of ["h1", "h2"]) {
        const action = decidePicture({ record, local, hub: "h3" })
        if (record !== local) expect(action).not.toBe("fetch")
      }
    }
  })
})

describe("pictureVersion and isStable", () => {
  it("gives the size and the whole milliseconds, and an empty text for no file", () => {
    expect(pictureVersion({ size: 120, mtimeMs: 1732450000123.9 })).toBe("120-1732450000123")
    expect(pictureVersion(null)).toBe("")
  })

  it("gives another version when the size or the time changes", () => {
    const base = pictureVersion({ size: 10, mtimeMs: 5000 })
    expect(pictureVersion({ size: 11, mtimeMs: 5000 })).not.toBe(base)
    expect(pictureVersion({ size: 10, mtimeMs: 5001 })).not.toBe(base)
  })

  it("is stable only for the same non-empty version twice", () => {
    expect(isStable(undefined, "1-2")).toBe(false)
    expect(isStable("1-2", "1-3")).toBe(false)
    expect(isStable("1-2", "1-2")).toBe(true)
    expect(isStable("", "")).toBe(false)
  })
})

describe("readPictureReferences", () => {
  it("reads a list of safe paths and drops a repeated path", () => {
    expect(readPictureReferences(["a/fig.png", "b/x (ink).png", "a/fig.png"])).toEqual(["a/fig.png", "b/x (ink).png"])
    expect(readPictureReferences([])).toEqual([])
  })

  it("refuses a list that is not valid", () => {
    expect(readPictureReferences("a/fig.png")).toBe(null)
    expect(readPictureReferences([1])).toBe(null)
    expect(readPictureReferences(["../fig.png"])).toBe(null)
    expect(readPictureReferences(["/etc/fig.png"])).toBe(null)
    expect(readPictureReferences(["a/fig.txt"])).toBe(null)
    expect(readPictureReferences(["ok.png", "a/../b.png"])).toBe(null)
  })

  it("refuses more paths than the cap", () => {
    const many = Array.from({ length: MAX_PICTURE_REFERENCES + 1 }, (_, index) => `a/${index}.png`)
    expect(readPictureReferences(many)).toBe(null)
    expect(readPictureReferences(many.slice(0, MAX_PICTURE_REFERENCES))).toHaveLength(MAX_PICTURE_REFERENCES)
  })

  // Unit 35D: a document in a group asks for two keys for one picture.
  // Unit 38K: each png key brings its ink copy key, so a png picture in a
  // group asks for four keys, and the cap doubled from 400 to 800.
  it("allows 200 png pictures with four keys each, and no more", () => {
    expect(MAX_PICTURE_REFERENCES).toBe(800)
    const keys = Array.from({ length: 200 }, (_, index) => [
      `Work/a/${index}.png`,
      `Work/a/${index} (ink).png`,
      `a/${index}.png`,
      `a/${index} (ink).png`,
    ]).flat()
    expect(readPictureReferences(keys)).toHaveLength(800)
    expect(readPictureReferences([...keys, "a/more.png"])).toBe(null)
  })

  it("accepts the ink copy key of a picture", () => {
    expect(readPictureReferences(["blog-figures/fig.png", "blog-figures/fig (ink).png"])).toEqual([
      "blog-figures/fig.png",
      "blog-figures/fig (ink).png",
    ])
  })

  it("refuses a hidden temp file of x-pdf as a key", () => {
    expect(readPictureReferences(["blog-figures/.x-pdf-abcdef123456.tmp"])).toBe(null)
  })
})
