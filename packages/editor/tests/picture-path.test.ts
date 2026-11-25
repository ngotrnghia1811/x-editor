import { describe, expect, it } from "vitest"
import { groupFolderNameOf, isPictureKey, pictureKeyToUrlPath, resolvePictureSrc } from "../src/images/picture-path"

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
