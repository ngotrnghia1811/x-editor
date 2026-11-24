import { describe, expect, it } from "vitest"
import {
  buildImgTag,
  clampImageWidth,
  hiddenImageLabel,
  imageDisplayUrl,
  imageNameOfSrc,
  isImageFile,
  isImageFileName,
  MIN_IMAGE_WIDTH,
  parseImgTag,
} from "../src/images/image-logic"
import { DESKTOP_IMAGE_SCHEME_BASE } from "../src/images/image-logic"

// Unit 35A (Q-A 14.4, 16.4, 16.5): the pure rules of the images.
describe("image file names", () => {
  it("accepts the six image extensions in any letter case", () => {
    for (const name of ["a.png", "a.JPG", "a.jpeg", "a.gif", "a.webp", "a.SVG"]) expect(isImageFileName(name), name).toBe(true)
    for (const name of ["a.txt", "png", ".png", "a.pdf", "a."]) expect(isImageFileName(name), name).toBe(false)
  })

  it("takes a file with an image type or an image name as an image", () => {
    expect(isImageFile({ name: "x", type: "image/heic" })).toBe(true)
    expect(isImageFile({ name: "x.png", type: "" })).toBe(true)
    expect(isImageFile({ name: "report.pdf", type: "application/pdf" })).toBe(false)
  })
})

describe("the path of an image of the images folder", () => {
  it("reads the name from images/<name>, with escapes", () => {
    expect(imageNameOfSrc("images/photo.png")).toBe("photo.png")
    expect(imageNameOfSrc("images/my%20photo%20%281%29.png")).toBe("my photo (1).png")
  })

  it("gives null for any other address", () => {
    for (const src of ["https://x.example/images/a.png", "images/sub/a.png", "images/../a.png", "images/%2e%2e%2fa.png", "images/a.txt", "images/", "images/%zz.png", "./images/a.png", "images/.hidden.png"]) {
      expect(imageNameOfSrc(src), src).toBeNull()
    }
  })
})

describe("the address that the page loads", () => {
  const desktop = { desktopUrl: (name: string) => `${DESKTOP_IMAGE_SCHEME_BASE}${encodeURIComponent(name)}`, hubOrigin: null }

  it("uses the desktop scheme in the desktop app", () => {
    expect(imageDisplayUrl("images/my%20photo.png", desktop)).toBe("x-editor-image://local/my%20photo.png")
  })

  it("keeps the scheme address in step with the main process", () => {
    // `packages/desktop/src/main/images/image-scheme.ts` builds the same text.
    expect(DESKTOP_IMAGE_SCHEME_BASE).toBe("x-editor-image://local/")
  })

  it("uses the hub on the web app and the iPad", () => {
    expect(imageDisplayUrl("images/photo.png", { desktopUrl: null, hubOrigin: "https://192.0.2.20:17018" })).toBe("https://192.0.2.20:17018/images/photo.png")
  })

  it("keeps the path with no hub, and keeps any other address", () => {
    expect(imageDisplayUrl("images/photo.png", { desktopUrl: null, hubOrigin: null })).toBe("images/photo.png")
    expect(imageDisplayUrl("https://example.com/a.png", desktop)).toBe("https://example.com/a.png")
  })
})

describe("the line of a hidden image", () => {
  it("shows the name and the word hidden", () => {
    expect(hiddenImageLabel("images/photo.png", "x")).toBe("photo.png (hidden)")
    expect(hiddenImageLabel("images/my%20photo.png", "")).toBe("my photo.png (hidden)")
    expect(hiddenImageLabel("https://example.com/a/b.png?x=1", "")).toBe("b.png (hidden)")
    expect(hiddenImageLabel("", "A cat")).toBe("A cat (hidden)")
    expect(hiddenImageLabel("", "")).toBe("image (hidden)")
  })
})

describe("the width", () => {
  it("rounds the width and keeps it between the minimum and the column", () => {
    expect(clampImageWidth(300.4, 800)).toBe(300)
    expect(clampImageWidth(5, 800)).toBe(MIN_IMAGE_WIDTH)
    expect(clampImageWidth(2000, 800)).toBe(800)
    expect(clampImageWidth(Number.NaN, 800)).toBe(MIN_IMAGE_WIDTH)
    expect(clampImageWidth(100, 10)).toBe(MIN_IMAGE_WIDTH)
  })
})

describe("the img tag", () => {
  it("writes one form with escapes", () => {
    expect(buildImgTag({ src: "images/photo.png", alt: "photo", width: 300 })).toBe('<img src="images/photo.png" alt="photo" width="300">')
    expect(buildImgTag({ src: "images/a.png", alt: 'a "b" <c> & d', width: 99.6 })).toBe('<img src="images/a.png" alt="a &quot;b&quot; &lt;c&gt; &amp; d" width="100">')
  })

  it("reads the strict form and gives the same facts back", () => {
    const tag = { src: "images/photo.png", alt: "photo", width: 300 }
    expect(parseImgTag(buildImgTag(tag))).toEqual(tag)
    expect(parseImgTag('  <img   width="9"  src="a.png"  />  ')).toEqual({ src: "a.png", alt: "", width: 9 })
  })

  it("gives null for each form that is not strict", () => {
    for (const html of [
      '<img src="a.png">',
      '<img src="a.png" width="0">',
      '<img src="a.png" width="-5">',
      '<img src="a.png" width="3.5">',
      '<img src="a.png" width="10001">',
      '<img src="a.png" width="300" height="9">',
      '<img src="a.png" width="300" onerror="x">',
      "<img src='a.png' width='300'>",
      '<img src=a.png width="300">',
      '<img src="" width="300">',
      '<img src="a.png" width="300" width="400">',
      '<img src="a.png" alt="&copy;" width="300">',
      '<img src="a.png" width="300"> text',
      '<span><img src="a.png" width="300"></span>',
      '<imgx src="a.png" width="300">',
      "",
    ]) {
      expect(parseImgTag(html), html).toBeNull()
    }
  })
})
