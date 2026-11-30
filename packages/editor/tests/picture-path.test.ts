import { describe, expect, it, vi } from "vitest"
import {
  groupFolderNameOf,
  inkKeyOf,
  isPictureKey,
  pickPictureKey,
  pickShownKey,
  pictureKeyToUrlPath,
  resolvePictureCandidates,
  resolvePictureSrc,
  withInkKeys,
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

// Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of a key. The same list sits
// in packages/hub/tests/pictures.test.ts and
// packages/desktop/tests/markdown-pictures.test.ts. A change of one rule must
// change all three lists.
const INK_VECTORS: Array<[string, string | null]> = [
  ["fig.png", "fig (ink).png"],
  ["blog-figures/fig.png", "blog-figures/fig (ink).png"],
  ["BLOGPOST/blog-figures/OComp-1.png", "BLOGPOST/blog-figures/OComp-1 (ink).png"],
  ["blog-figures/my fig (v2).png", "blog-figures/my fig (v2) (ink).png"],
  ["blog-figures/fig(ink).png", "blog-figures/fig(ink) (ink).png"],
  ["Café/é.png", "Café/é (ink).png"],
  ["blog-figures/src/Fig.PNG", "blog-figures/src/Fig (ink).png"],
  [`${"a".repeat(190)}.png`, `${"a".repeat(190)} (ink).png`],
  [`${"a".repeat(191)}.png`, null],
  // A copy shows as itself: no second copy.
  ["blog-figures/fig (ink).png", null],
  ["blog-figures/fig (ink).PNG", null],
  ["blog-figures/fig (ink) (ink).png", null],
  // Only a png has a copy.
  ["blog-figures/fig.jpg", null],
  ["blog-figures/fig.jpeg", null],
  ["blog-figures/fig.webp", null],
  ["blog-figures/fig.gif", null],
  ["blog-figures/fig.svg", null],
  ["blog-figures/fig.png.jpg", null],
  ["blog-figures/fig.pngx", null],
  ["blog-figures/fig", null],
  // A key that is no safe key, and the hidden temp file of x-pdf.
  ["", null],
  ["../fig.png", null],
  ["/abs/fig.png", null],
  ["a\\fig.png", null],
  [".hidden/fig.png", null],
  ["a/.fig.png", null],
  ["blog-figures/.x-pdf-abcdef123456.tmp", null],
  [".x-pdf-abcdef123456.tmp", null],
]

describe("isPictureKey", () => {
  it.each(KEY_VECTORS)("isPictureKey(%j) is %s", (key, expected) => {
    expect(isPictureKey(key)).toBe(expected)
  })
})

describe("inkKeyOf", () => {
  it.each(INK_VECTORS)("inkKeyOf(%j) is %j", (key, expected) => {
    expect(inkKeyOf(key)).toBe(expected)
  })

  it("gives a copy that is a safe key, in the folder of the original", () => {
    for (const [key, ink] of INK_VECTORS) {
      if (ink === null) continue
      expect(isPictureKey(ink)).toBe(true)
      expect(ink.slice(0, ink.lastIndexOf("/") + 1)).toBe(key.slice(0, key.lastIndexOf("/") + 1))
    }
  })
})

describe("withInkKeys", () => {
  it("puts the copy after each png key and keeps the order", () => {
    expect(withInkKeys(["Work/f.png", "f.png"])).toEqual(["Work/f.png", "Work/f (ink).png", "f.png", "f (ink).png"])
  })

  it("adds no copy for a jpg, a copy or a key with a hidden part", () => {
    expect(withInkKeys(["a/f.jpg", "a/g (ink).png", "a/.h.png"])).toEqual(["a/f.jpg", "a/g (ink).png", "a/.h.png"])
  })

  it("names a key once", () => {
    expect(withInkKeys(["a/f.png", "a/f (ink).png", "a/f.png"])).toEqual(["a/f.png", "a/f (ink).png"])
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

// Unit 38K (Q-A 41.4): the ink copy always wins when it exists.
describe("pickShownKey", () => {
  const files = (...present: string[]) => (key: string): boolean | undefined => present.includes(key)
  const shown = (key: string, original: string) => ({ key, original })

  it("gives null for no key", () => {
    expect(pickShownKey([], () => true)).toBe(null)
  })

  it("shows the original when no copy exists", () => {
    expect(pickShownKey(["blog-figures/fig.png"], files("blog-figures/fig.png"))).toEqual(shown("blog-figures/fig.png", "blog-figures/fig.png"))
  })

  it("shows the copy when it exists, even next to a present original", () => {
    expect(pickShownKey(["blog-figures/fig.png"], files("blog-figures/fig.png", "blog-figures/fig (ink).png"))).toEqual(
      shown("blog-figures/fig (ink).png", "blog-figures/fig.png"),
    )
  })

  it("shows the copy of a picture that has no original", () => {
    expect(pickShownKey(["blog-figures/fig.png"], files("blog-figures/fig (ink).png"))).toEqual(
      shown("blog-figures/fig (ink).png", "blog-figures/fig.png"),
    )
  })

  it("shows the original while the copy is not known yet", () => {
    const exists = (key: string): boolean | undefined => (key === "fig.png" ? true : undefined)
    expect(pickShownKey(["fig.png"], exists)).toEqual(shown("fig.png", "fig.png"))
  })

  it("shows the placeholder key when neither file exists", () => {
    expect(pickShownKey(["fig.png"], files())).toEqual(shown("fig.png", "fig.png"))
    expect(pickShownKey(["Work/f.png", "f.png"], files())).toEqual(shown("Work/f.png", "Work/f.png"))
  })

  it("keeps the 35D order: the file next to the document wins over the top file", () => {
    const both = files("Work/f.png", "f.png", "f (ink).png")
    // The copy of the top file does not win over the file next to the document.
    expect(pickShownKey(["Work/f.png", "f.png"], both)).toEqual(shown("Work/f.png", "Work/f.png"))
  })

  it("shows the copy of the picture next to the document", () => {
    expect(pickShownKey(["Work/f.png", "f.png"], files("Work/f.png", "Work/f (ink).png", "f.png"))).toEqual(
      shown("Work/f (ink).png", "Work/f.png"),
    )
  })

  it("shows the copy of the top picture when the group has no such picture (root fallback)", () => {
    expect(pickShownKey(["Work/f.png", "f.png"], files("f.png", "f (ink).png"))).toEqual(shown("f (ink).png", "f.png"))
  })

  it("counts a copy next to the document as the picture next to the document", () => {
    expect(pickShownKey(["Work/f.png", "f.png"], files("Work/f (ink).png", "f.png"))).toEqual(shown("Work/f (ink).png", "Work/f.png"))
  })

  it("waits while the first key is not known, as the 35D rule does", () => {
    expect(pickShownKey(["Work/f.png", "f.png"], () => undefined)).toBe(null)
    // The first original is absent and its copy is not known yet.
    expect(pickShownKey(["Work/f.png", "f.png"], (key) => (key === "Work/f.png" ? false : undefined))).toBe(null)
  })

  it("does not wait for the copy of the first key when the second key decides nothing", () => {
    expect(pickShownKey(["Work/f.png", "f.png"], (key) => (key === "Work/f.png" ? true : undefined))).toEqual(
      shown("Work/f.png", "Work/f.png"),
    )
  })

  it("shows a path that already names a copy as itself, with no second copy", () => {
    expect(pickShownKey(["blog-figures/fig (ink).png"], files("blog-figures/fig (ink).png"))).toEqual(
      shown("blog-figures/fig (ink).png", "blog-figures/fig (ink).png"),
    )
  })

  it("never looks for a copy of a jpg", () => {
    const asked: string[] = []
    pickShownKey(["a/fig.jpg"], (key) => {
      asked.push(key)
      return true
    })
    expect(asked).toEqual([])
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
