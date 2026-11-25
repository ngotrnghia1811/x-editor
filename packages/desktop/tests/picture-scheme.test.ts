import { describe, expect, it } from "vitest"
import { imageNameFromSchemeUrl, imageSchemeUrl, isPictureSchemeUrl, pictureKeyFromSchemeUrl, pictureSchemeUrl } from "../src/main/images/image-scheme"

// Unit 35C (Q-A 19.5): the address of a picture from any folder of the sync
// folder. The host `picture` is new. The host `local` of unit 35A stays.
describe("picture scheme address", () => {
  it("builds an address with one encoded part for each folder and an optional version", () => {
    expect(pictureSchemeUrl("blog-figures/fig.png")).toBe("x-editor-image://picture/blog-figures/fig.png")
    expect(pictureSchemeUrl("blog-figures/fig (ink).png")).toBe("x-editor-image://picture/blog-figures/fig%20(ink).png")
    expect(pictureSchemeUrl("a/fig.png", "120-1732450000123")).toBe("x-editor-image://picture/a/fig.png?v=120-1732450000123")
    expect(pictureSchemeUrl("a/fig.png", "")).toBe("x-editor-image://picture/a/fig.png")
  })

  it("reads the path back and ignores the version", () => {
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/blog-figures/fig%20(ink).png?v=1-2")).toBe("blog-figures/fig (ink).png")
    expect(pictureKeyFromSchemeUrl(pictureSchemeUrl("é/ü and ö.webp", "5-6"))).toBe("é/ü and ö.webp")
  })

  it("refuses an unsafe path, another host, another scheme, and a bad address", () => {
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/a%2F..%2Fb.png")).toBe(null)
    // WHY "b.png": the URL parser itself drops a dot part, so the path never
    // reaches the key rule with a "..". The key stays inside the folder.
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/%2e%2e/b.png")).toBe("b.png")
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/a/../../b.png")).toBe("b.png")
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/a%5C..%5Cb.png")).toBe(null)
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/a/b.txt")).toBe(null)
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/")).toBe(null)
    expect(pictureKeyFromSchemeUrl("x-editor-image://picture/a/%E0%A4%A.png")).toBe(null)
    expect(pictureKeyFromSchemeUrl("x-editor-image://local/photo.png")).toBe(null)
    expect(pictureKeyFromSchemeUrl("https://picture/a/b.png")).toBe(null)
    expect(pictureKeyFromSchemeUrl("not a url")).toBe(null)
  })

  it("tells a picture address from an address of unit 35A", () => {
    expect(isPictureSchemeUrl("x-editor-image://picture/")).toBe(true)
    expect(isPictureSchemeUrl("x-editor-image://picture/../x.png")).toBe(true)
    expect(isPictureSchemeUrl(imageSchemeUrl("photo.png"))).toBe(false)
    expect(isPictureSchemeUrl("https://picture/a.png")).toBe(false)
    expect(isPictureSchemeUrl("")).toBe(false)
  })

  it("keeps the address of unit 35A exactly as it was", () => {
    expect(imageSchemeUrl("my photo.png")).toBe("x-editor-image://local/my%20photo.png")
    expect(imageNameFromSchemeUrl("x-editor-image://local/my%20photo.png")).toBe("my photo.png")
    expect(imageNameFromSchemeUrl("x-editor-image://picture/photo.png")).toBe(null)
  })
})
