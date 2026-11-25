import { describe, expect, it, vi } from "vitest"
import {
  groupFolderNameOf,
  isPictureKey,
  pickPictureKey,
  pictureKeyToUrlPath,
  resolvePictureCandidates,
  resolvePictureSrc,
} from "../src/images/picture-path"

// Unit 35C (Q-A 19.5): the pure rules for a picture path in a document.

// The same vectors sit in packages/hub/tests/pictures.test.ts. A change of
// one rule must change both lists.
const KEY_VECTORS: Array<[string, boolean]> = [
  ["fig.png", true],
  ["blog-figures/fig.png", true],
  ["blog-figures/fig (ink).png", true],
  ["blog-figures/src/a.JPG", true],
  ["Café/é.webp", true],
  ["", false],
  ["/abs/fig.png", false],
  ["../fig.png", false],
  ["a/../fig.png", false],
  ["a/./fig.png", false],
  ["a//fig.png", false],
  ["a\\fig.png", false],
  [".hidden/fig.png", false],
  ["a/.fig.png", false],
  ["a/fig.txt", false],
  ["a/fig", false],
  ["a/ fig.png", false],
  ["a/fig.png ", false],
  ["a/b\u0000.png", false],
  ["a/b\nc.png", false],
  [`${"a".repeat(201)}.png`, false],
  [`${"a/".repeat(8)}fig.png`, false],
]

describe("isPictureKey", () => {
  it.each(KEY_VECTORS)("isPictureKey(%j) is %s", (key, expected) => {
    expect(isPictureKey(key)).toBe(expected)
  })
})

describe("pictureKeyToUrlPath", () => {
  it("encodes each part and keeps the slash", () => {
    expect(pictureKeyToUrlPath("blog-figures/fig (ink).png")).toBe("blog-figures/fig%20(ink).png")
    expect(pictureKeyToUrlPath("a b/c%d.png")).toBe("a%20b/c%25d.png")
  })
})

describe("resolvePictureSrc", () => {
  const picture = (key: string): { kind: "picture"; key: string } => ({ kind: "picture", key })

  it("resolves a path against the folder of the .md file at the top", () => {
    expect(resolvePictureSrc("blog-figures/fig.png", "")).toEqual(picture("blog-figures/fig.png"))
    expect(resolvePictureSrc("./blog-figures/fig.png", "")).toEqual(picture("blog-figures/fig.png"))
    expect(resolvePictureSrc("fig.png", "")).toEqual(picture("fig.png"))
  })

  it("resolves a path against the group folder of a document", () => {
    expect(resolvePictureSrc("../blog-figures/fig.png", "Work")).toEqual(picture("blog-figures/fig.png"))
    expect(resolvePictureSrc("fig.png", "Work")).toEqual(picture("Work/fig.png"))
    expect(resolvePictureSrc("figs/fig.png", "Work")).toEqual(picture("Work/figs/fig.png"))
    expect(resolvePictureSrc("a/../fig.png", "Work")).toEqual(picture("Work/fig.png"))
  })

  it("reads both forms that Typora writes for a name with spaces and brackets", () => {
    const expected = picture("blog-figures/fig (ink).png")
    expect(resolvePictureSrc("blog-figures/fig%20(ink).png", "")).toEqual(expected)
    expect(resolvePictureSrc("blog-figures/fig (ink).png", "")).toEqual(expected)
    expect(resolvePictureSrc("blog-figures/fig%20%28ink%29.png", "")).toEqual(expected)
  })

  it("keeps a lone percent sign in a name", () => {
    expect(resolvePictureSrc("a/100%.png", "")).toEqual(picture("a/100%.png"))
    expect(resolvePictureSrc("a/100%25.png", "")).toEqual(picture("a/100%.png"))
  })

  it("drops a query and a fragment", () => {
    expect(resolvePictureSrc("blog-figures/fig.png?raw=1", "")).toEqual(picture("blog-figures/fig.png"))
    expect(resolvePictureSrc("blog-figures/fig.png#x", "")).toEqual(picture("blog-figures/fig.png"))
  })

  it("refuses a path that leaves the sync folder", () => {
    expect(resolvePictureSrc("../fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("../../fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("a/../../fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("%2e%2e/fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("..%2Ffig.png", "Work")).toEqual({ kind: "refused" })
  })

  it("refuses an absolute path and a backslash", () => {
    expect(resolvePictureSrc("/etc/fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("/Users/me/fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("a\\fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("a%5Cfig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("a%2Ffig.png", "")).toEqual({ kind: "refused" })
  })

  it("refuses a hidden part and a name that is no safe key", () => {
    expect(resolvePictureSrc(".git/fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc("a/.fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureSrc(`${"a/".repeat(9)}fig.png`, "")).toEqual({ kind: "refused" })
  })

  it("leaves the paths of unit 35A to the 35A rule, from any document", () => {
    expect(resolvePictureSrc("images/photo.png", "")).toEqual({ kind: "images", name: "photo.png" })
    expect(resolvePictureSrc("images/photo.png", "Work")).toEqual({ kind: "images", name: "photo.png" })
    expect(resolvePictureSrc("images/my%20photo.png", "Work")).toEqual({ kind: "images", name: "my photo.png" })
    expect(resolvePictureSrc("../images/photo.png", "Work")).toEqual({ kind: "images", name: "photo.png" })
  })

  it("treats a deeper path in the images folder as a picture of the sync folder", () => {
    expect(resolvePictureSrc("images/sub/photo.png", "")).toEqual(picture("images/sub/photo.png"))
  })

  it("gives null for a path that is no local image path", () => {
    expect(resolvePictureSrc("https://example.com/a.png", "")).toBe(null)
    expect(resolvePictureSrc("http://example.com/a.png", "Work")).toBe(null)
    expect(resolvePictureSrc("data:image/png;base64,AAAA", "")).toBe(null)
    expect(resolvePictureSrc("//example.com/a.png", "")).toBe(null)
    expect(resolvePictureSrc("file:///tmp/a.png", "")).toBe(null)
    expect(resolvePictureSrc("x-editor-image://picture/a.png", "")).toBe(null)
    expect(resolvePictureSrc("#fig.png", "")).toBe(null)
    expect(resolvePictureSrc("", "")).toBe(null)
    expect(resolvePictureSrc("notes/report.pdf", "")).toBe(null)
    expect(resolvePictureSrc("blog-figures/", "")).toBe(null)
    expect(resolvePictureSrc("blog-figures", "")).toBe(null)
  })

  it("accepts every image type of unit 35A and no other type", () => {
    for (const extension of ["png", "jpg", "jpeg", "gif", "webp", "svg", "PNG"]) {
      expect(resolvePictureSrc(`a/fig.${extension}`, "")).toEqual(picture(`a/fig.${extension}`))
    }
    expect(resolvePictureSrc("a/fig.bmp", "")).toBe(null)
    expect(resolvePictureSrc("a/fig.tiff", "")).toBe(null)
  })
})

// Unit 35D (Q-A 21.2, 22.2): the root fallback. A path is read from the folder
// of the .md file first and from the top of the sync folder second.
describe("resolvePictureCandidates", () => {
  const keys = (...list: string[]): { kind: "picture"; keys: string[] } => ({ kind: "picture", keys: list })

  it("gives one key for a document at the top", () => {
    expect(resolvePictureCandidates("blog-figures/fig.png", "")).toEqual(keys("blog-figures/fig.png"))
    expect(resolvePictureCandidates("fig.png", "")).toEqual(keys("fig.png"))
  })

  it("gives the key next to the document first and the key from the top second", () => {
    // The real case: BLOGPOST/BlogPost-OComp.md holds blog-figures/<name>.png.
    expect(resolvePictureCandidates("blog-figures/OComp-1.png", "BLOGPOST")).toEqual(
      keys("BLOGPOST/blog-figures/OComp-1.png", "blog-figures/OComp-1.png"),
    )
    expect(resolvePictureCandidates("fig.png", "Work")).toEqual(keys("Work/fig.png", "fig.png"))
    expect(resolvePictureCandidates("./a/../fig.png", "Work")).toEqual(keys("Work/fig.png", "fig.png"))
  })

  it("gives the same two keys for a document that moves from one group to another", () => {
    expect(resolvePictureCandidates("blog-figures/f.png", "Work")).toEqual(keys("Work/blog-figures/f.png", "blog-figures/f.png"))
    expect(resolvePictureCandidates("blog-figures/f.png", "Other")).toEqual(keys("Other/blog-figures/f.png", "blog-figures/f.png"))
  })

  it("keeps the top key when the document moves back to the top", () => {
    expect(resolvePictureCandidates("blog-figures/f.png", "")).toEqual(keys("blog-figures/f.png"))
  })

  it("reads the encoded forms of a name the same way for both keys", () => {
    expect(resolvePictureCandidates("blog-figures/fig%20(ink).png", "Work")).toEqual(
      keys("Work/blog-figures/fig (ink).png", "blog-figures/fig (ink).png"),
    )
  })

  it("gives one key for a path that goes up from the group, with no fallback", () => {
    expect(resolvePictureCandidates("../blog-figures/fig.png", "Work")).toEqual(keys("blog-figures/fig.png"))
  })

  it("refuses a path that leaves the sync folder, and gives no fallback key", () => {
    expect(resolvePictureCandidates("../../fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("../fig.png", "")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("a/../../../fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("%2e%2e/%2e%2e/fig.png", "Work")).toEqual({ kind: "refused" })
    // One step up from a group reaches the top. The top is the only key.
    expect(resolvePictureCandidates("a/../../fig.png", "Work")).toEqual(keys("fig.png"))
  })

  it("refuses an absolute path, a backslash and an encoded slash, with no fallback key", () => {
    expect(resolvePictureCandidates("/etc/fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("a\\fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("a%5Cfig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("a%2Ffig.png", "Work")).toEqual({ kind: "refused" })
  })

  it("refuses a hidden part and a name that is no safe key, with no fallback key", () => {
    expect(resolvePictureCandidates(".git/fig.png", "Work")).toEqual({ kind: "refused" })
    expect(resolvePictureCandidates("a/.fig.png", "Work")).toEqual({ kind: "refused" })
    // Eight parts fit at the top, but the group folder makes the first key too long.
    expect(resolvePictureCandidates(`${"a/".repeat(7)}fig.png`, "")).toEqual(keys(`${"a/".repeat(7)}fig.png`))
    expect(resolvePictureCandidates(`${"a/".repeat(7)}fig.png`, "Work")).toEqual({ kind: "refused" })
  })

  it("never turns a path of unit 35A into a fallback key", () => {
    expect(resolvePictureCandidates("images/photo.png", "Work")).toEqual({ kind: "images", name: "photo.png" })
    expect(resolvePictureCandidates("../images/photo.png", "Work")).toEqual({ kind: "images", name: "photo.png" })
    // A deeper path in images/ is a picture of the sync folder, in both places.
    expect(resolvePictureCandidates("images/sub/photo.png", "Work")).toEqual(keys("Work/images/sub/photo.png", "images/sub/photo.png"))
  })

  it("gives null for a path that is no local image path", () => {
    expect(resolvePictureCandidates("https://example.com/a.png", "Work")).toBe(null)
    expect(resolvePictureCandidates("", "Work")).toBe(null)
    expect(resolvePictureCandidates("notes/report.pdf", "Work")).toBe(null)
  })

  it("gives the first key of resolvePictureSrc, so a document at the top reads as before", () => {
    for (const src of ["blog-figures/a.png", "fig.png", "../x.png", "images/p.png", "a/b/c.png"]) {
      for (const folder of ["", "Work"]) {
        const single = resolvePictureSrc(src, folder)
        const many = resolvePictureCandidates(src, folder)
        if (single?.kind === "picture" && many?.kind === "picture") expect(many.keys[0]).toBe(single.key)
        else expect(many).toEqual(single)
      }
    }
  })
})

describe("pickPictureKey", () => {
  it("gives null for no key", () => {
    expect(pickPictureKey([], () => true)).toBe(null)
  })

  it("gives the only key with no question", () => {
    const exists = vi.fn(() => undefined)
    expect(pickPictureKey(["a/f.png"], exists)).toBe("a/f.png")
    expect(exists).not.toHaveBeenCalled()
  })

  it("gives the file next to the document when both files exist", () => {
    expect(pickPictureKey(["Work/f.png", "f.png"], () => true)).toBe("Work/f.png")
  })

  it("gives the top file when only the top file exists", () => {
    expect(pickPictureKey(["Work/f.png", "f.png"], (key) => key === "f.png")).toBe("f.png")
  })

  it("gives the key next to the document when no file exists, so the placeholder names it", () => {
    expect(pickPictureKey(["Work/f.png", "f.png"], () => false)).toBe("Work/f.png")
  })

  it("gives null while the first key is not known, and while the second key is not known", () => {
    expect(pickPictureKey(["Work/f.png", "f.png"], () => undefined)).toBe(null)
    expect(pickPictureKey(["Work/f.png", "f.png"], (key) => (key === "Work/f.png" ? false : undefined))).toBe(null)
  })

  it("does not wait for the top file when the file next to the document exists", () => {
    expect(pickPictureKey(["Work/f.png", "f.png"], (key) => (key === "Work/f.png" ? true : undefined))).toBe("Work/f.png")
  })
})

describe("groupFolderNameOf", () => {
  it("makes the folder name as the desktop app does", () => {
    expect(groupFolderNameOf("Work")).toBe("Work")
    expect(groupFolderNameOf("  Work  ")).toBe("Work")
    expect(groupFolderNameOf("a/b:c")).toBe("a-b-c")
    expect(groupFolderNameOf(".hidden")).toBe("-hidden")
    expect(groupFolderNameOf("")).toBe("Group")
    expect(groupFolderNameOf("   ")).toBe("Group")
    expect(groupFolderNameOf("Caf\u0065\u0301")).toBe("Caf\u00e9")
    expect(Array.from(groupFolderNameOf("x".repeat(200))).length).toBe(120)
  })
})
