import { describe, expect, it } from "vitest"
import {
  cropFileName,
  isCropFormat,
  splitFileName,
  splitPictureKey,
} from "../src/main/images/picture-actions-rules"

// Unit 36B (Q-A 24.6): the pure rules of the image menu on the desktop.
describe("cropFileName", () => {
  it("names the first crop `<name> (crop).<ext>` and the next ones with a number", () => {
    expect(cropFileName("fig", "png", 1)).toBe("fig (crop).png")
    expect(cropFileName("fig", "png", 2)).toBe("fig (crop 2).png")
    expect(cropFileName("fig", "png", 3)).toBe("fig (crop 3).png")
  })

  it("keeps spaces and brackets of the base", () => {
    expect(cropFileName("fig (ink)", "png", 1)).toBe("fig (ink) (crop).png")
  })

  it("keeps one suffix for a crop of a crop", () => {
    expect(cropFileName("fig (crop)", "png", 1)).toBe("fig (crop).png")
    expect(cropFileName("fig (crop)", "png", 2)).toBe("fig (crop 2).png")
    expect(cropFileName("fig (crop 4)", "png", 2)).toBe("fig (crop 2).png")
  })

  it("strips the suffix only at the end of the name", () => {
    expect(cropFileName("fig (crop) final", "png", 1)).toBe("fig (crop) final (crop).png")
    expect(cropFileName("fig (crop 0)", "png", 1)).toBe("fig (crop 0) (crop).png")
  })
})

describe("isCropFormat", () => {
  it("accepts PNG, JPEG, and WebP in any case", () => {
    for (const name of ["a.png", "a.PNG", "a.jpg", "a.jpeg", "a.webp", "a b (1).WebP"]) expect(isCropFormat(name), name).toBe(true)
  })

  it("refuses SVG, GIF, a name with no extension, and other files", () => {
    for (const name of ["a.svg", "a.gif", "a", "a.", ".png", "a.txt"]) expect(isCropFormat(name), name).toBe(false)
  })
})

describe("splitting a picture key", () => {
  it("splits the folder part and the file name", () => {
    expect(splitPictureKey("images/a b.png")).toEqual({ folder: "images/", file: "a b.png" })
    expect(splitPictureKey("blog/figures/fig.png")).toEqual({ folder: "blog/figures/", file: "fig.png" })
    expect(splitPictureKey("fig.png")).toEqual({ folder: "", file: "fig.png" })
  })

  it("splits a file name at the last dot", () => {
    expect(splitFileName("a.b.PNG")).toEqual({ base: "a.b", extension: "png" })
    expect(splitFileName("noext")).toBeNull()
    expect(splitFileName(".hidden")).toBeNull()
  })
})
