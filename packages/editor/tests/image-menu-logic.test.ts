import { describe, expect, it } from "vitest"
import {
  CROP_REFUSAL_MESSAGE,
  cropRefusal,
  cropSrcOf,
  imageMenuItems,
  pathExtension,
  readImageLink,
  type ImageMenuFacts,
} from "../src/images/image-menu-logic"

// Unit 36B (Q-A 24.6): the pure rules of the image menu.
const desktop: ImageMenuFacts = { desktop: true, isMac: true, local: true, browserClipboard: false, editable: true }

describe("the items of the image menu", () => {
  it("shows all four items on the desktop app for a file of the sync folder", () => {
    expect(imageMenuItems(desktop)).toEqual([
      { action: "copy", label: "Copy image" },
      { action: "show", label: "Show in Finder" },
      { action: "replace", label: "Replace image…" },
      { action: "crop", label: "Crop image…" },
    ])
  })

  it("names the item Show in folder on Ubuntu", () => {
    expect(imageMenuItems({ ...desktop, isMac: false }).find((item) => item.action === "show")?.label).toBe("Show in folder")
  })

  it("shows only Copy image in a browser that can write an image to the clipboard", () => {
    expect(imageMenuItems({ desktop: false, isMac: true, local: true, browserClipboard: true, editable: true })).toEqual([{ action: "copy", label: "Copy image" }])
  })

  it("shows no item in a browser with no clipboard write, and none for the iPad crop and show", () => {
    expect(imageMenuItems({ desktop: false, isMac: true, local: true, browserClipboard: false, editable: true })).toEqual([])
    const ipad = imageMenuItems({ desktop: false, isMac: true, local: true, browserClipboard: true, editable: true }).map((item) => item.action)
    expect(ipad).not.toContain("show")
    expect(ipad).not.toContain("replace")
    expect(ipad).not.toContain("crop")
  })

  it("hides Copy, Show, and Crop for a web address and keeps Replace on the desktop app", () => {
    expect(imageMenuItems({ ...desktop, local: false }).map((item) => item.action)).toEqual(["replace"])
  })

  it("hides Replace and Crop when the document cannot be edited", () => {
    expect(imageMenuItems({ ...desktop, editable: false }).map((item) => item.action)).toEqual(["copy", "show"])
  })
})

describe("the crop rules", () => {
  it("refuses an SVG and a GIF with a short message and accepts png, jpg, jpeg, and webp", () => {
    expect(cropRefusal("images/a.svg")).toBe(CROP_REFUSAL_MESSAGE)
    expect(cropRefusal("blog/a.GIF?x=1")).toBe(CROP_REFUSAL_MESSAGE)
    for (const src of ["a.png", "a.JPG", "dir/a.jpeg", "dir/a%20b.webp#frag"]) expect(cropRefusal(src), src).toBeNull()
  })

  it("reads the extension of a path with a query or a fragment", () => {
    expect(pathExtension("a/b.PNG?v=1#x")).toBe("png")
    expect(pathExtension("a/b")).toBe("")
  })

  it("points the path at the new file in the same folder and escapes the brackets", () => {
    expect(cropSrcOf("blog-figures/fig.png", "fig (crop).png")).toBe("blog-figures/fig%20%28crop%29.png")
    expect(cropSrcOf("../blog-figures/fig%20(ink).png", "fig (ink) (crop 2).png")).toBe("../blog-figures/fig%20%28ink%29%20%28crop%202%29.png")
    expect(cropSrcOf("fig.png", "fig (crop).png")).toBe("fig%20%28crop%29.png")
    expect(cropSrcOf("images/photo.png", "photo (crop).png")).toBe("images/photo%20%28crop%29.png")
  })

  it("drops a query and a fragment of the old path", () => {
    expect(cropSrcOf("a/fig.png?v=3#x", "fig (crop).png")).toBe("a/fig%20%28crop%29.png")
  })
})

describe("the link field of an image", () => {
  it("accepts a web address, a mail address, and a document link", () => {
    expect(readImageLink(" https://example.com/page ")).toEqual({ kind: "ok", href: "https://example.com/page" })
    expect(readImageLink("http://example.com")).toEqual({ kind: "ok", href: "http://example.com" })
    expect(readImageLink("mailto:me@example.com")).toEqual({ kind: "ok", href: "mailto:me@example.com" })
    expect(readImageLink("x-editor://doc/abc")).toEqual({ kind: "ok", href: "x-editor://doc/abc" })
  })

  it("adds https:// to a bare domain", () => {
    expect(readImageLink("example.com/a?b=1")).toEqual({ kind: "ok", href: "https://example.com/a?b=1" })
  })

  it("reads an empty text as the removal of the link", () => {
    expect(readImageLink("   ")).toEqual({ kind: "empty" })
  })

  it("refuses a script, a program address, a text with a space, and a word with no dot", () => {
    for (const text of ["javascript:alert(1)", "data:text/html,x", "file:///Applications/X.app", "two words", "hello", "ftp://example.com/x"]) {
      expect(readImageLink(text), text).toEqual({ kind: "bad" })
    }
  })
})
