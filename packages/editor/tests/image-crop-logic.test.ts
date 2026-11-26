import { describe, expect, it } from "vitest"
import {
  CROP_HANDLES,
  MIN_CROP,
  cropMimeOf,
  dragBox,
  initialBox,
  isWholePicture,
  keyStep,
  toNaturalRect,
  type Box,
  type CropHandle,
} from "../src/images/image-crop-logic"

// Unit 36B (Q-A 24.6): the math of the crop box.
const shown = { w: 400, h: 300 }

describe("the first box", () => {
  it("leaves a margin of 10 % on each side", () => {
    expect(initialBox(shown)).toEqual({ x: 40, y: 30, w: 320, h: 240 })
  })

  it("stays a valid box for a tiny picture", () => {
    expect(initialBox({ w: 1, h: 1 })).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe("dragBox", () => {
  const box: Box = { x: 100, y: 100, w: 100, h: 100 }

  it("moves the whole box and keeps it inside the picture", () => {
    expect(dragBox(box, "move", 30, -20, shown)).toEqual({ x: 130, y: 80, w: 100, h: 100 })
    expect(dragBox(box, "move", 1000, 1000, shown)).toEqual({ x: 300, y: 200, w: 100, h: 100 })
    expect(dragBox(box, "move", -1000, -1000, shown)).toEqual({ x: 0, y: 0, w: 100, h: 100 })
  })

  it("moves one edge with an edge handle", () => {
    expect(dragBox(box, "e", 50, 99, shown)).toEqual({ x: 100, y: 100, w: 150, h: 100 })
    expect(dragBox(box, "w", -40, 0, shown)).toEqual({ x: 60, y: 100, w: 140, h: 100 })
    expect(dragBox(box, "n", 0, -30, shown)).toEqual({ x: 100, y: 70, w: 100, h: 130 })
    expect(dragBox(box, "s", 0, 60, shown)).toEqual({ x: 100, y: 100, w: 100, h: 160 })
  })

  it("moves two edges with a corner handle", () => {
    expect(dragBox(box, "se", 20, 10, shown)).toEqual({ x: 100, y: 100, w: 120, h: 110 })
    expect(dragBox(box, "nw", -20, -10, shown)).toEqual({ x: 80, y: 90, w: 120, h: 110 })
    expect(dragBox(box, "ne", 20, -10, shown)).toEqual({ x: 100, y: 90, w: 120, h: 110 })
    expect(dragBox(box, "sw", -20, 10, shown)).toEqual({ x: 80, y: 100, w: 120, h: 110 })
  })

  it("never goes past the picture edge", () => {
    expect(dragBox(box, "e", 9999, 0, shown)).toEqual({ x: 100, y: 100, w: 300, h: 100 })
    expect(dragBox(box, "nw", -9999, -9999, shown)).toEqual({ x: 0, y: 0, w: 200, h: 200 })
  })

  it("never gets smaller than the minimum, and the opposite edge stays", () => {
    const small = dragBox(box, "e", -9999, 0, shown)
    expect(small).toEqual({ x: 100, y: 100, w: MIN_CROP, h: 100 })
    const fromLeft = dragBox(box, "w", 9999, 0, shown)
    expect(fromLeft).toEqual({ x: 200 - MIN_CROP, y: 100, w: MIN_CROP, h: 100 })
  })

  it("keeps a valid box for every handle and any drag", () => {
    let seed = 7
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 500; round += 1) {
      const start = initialBox(shown)
      const handle = ["move", ...CROP_HANDLES][Math.floor(random() * 9)] as CropHandle
      const next = dragBox(start, handle, (random() - 0.5) * 900, (random() - 0.5) * 900, shown)
      expect(next.x).toBeGreaterThanOrEqual(0)
      expect(next.y).toBeGreaterThanOrEqual(0)
      expect(next.x + next.w).toBeLessThanOrEqual(shown.w)
      expect(next.y + next.h).toBeLessThanOrEqual(shown.h)
      expect(next.w).toBeGreaterThanOrEqual(Math.min(MIN_CROP, shown.w))
      expect(next.h).toBeGreaterThanOrEqual(Math.min(MIN_CROP, shown.h))
    }
  })
})

describe("keyStep", () => {
  it("maps the arrow keys and moves 10 times as far with Shift", () => {
    expect(keyStep("ArrowLeft", false)).toEqual({ dx: -1, dy: 0 })
    expect(keyStep("ArrowDown", true)).toEqual({ dx: 0, dy: 10 })
    expect(keyStep("a", false)).toBeNull()
  })
})

describe("toNaturalRect", () => {
  it("scales the box to whole pixels of the file", () => {
    expect(toNaturalRect({ x: 40, y: 30, w: 320, h: 240 }, shown, { w: 800, h: 600 })).toEqual({ sx: 80, sy: 60, sw: 640, sh: 480 })
    expect(toNaturalRect({ x: 10, y: 10, w: 33, h: 33 }, { w: 100, h: 100 }, { w: 333, h: 333 })).toEqual({ sx: 33, sy: 33, sw: 110, sh: 110 })
  })

  it("never gives an empty or an outside rectangle", () => {
    const rect = toNaturalRect({ x: 399.9, y: 299.9, w: 0.1, h: 0.1 }, shown, { w: 800, h: 600 })
    expect(rect.sw).toBeGreaterThanOrEqual(1)
    expect(rect.sh).toBeGreaterThanOrEqual(1)
    expect(rect.sx + rect.sw).toBeLessThanOrEqual(800)
    expect(rect.sy + rect.sh).toBeLessThanOrEqual(600)
    const whole = toNaturalRect({ x: 0, y: 0, w: 400, h: 300 }, shown, { w: 801, h: 599 })
    expect(whole).toEqual({ sx: 0, sy: 0, sw: 801, sh: 599 })
  })

  it("tells a crop that changes nothing", () => {
    expect(isWholePicture({ sx: 0, sy: 0, sw: 800, sh: 600 }, { w: 800, h: 600 })).toBe(true)
    expect(isWholePicture({ sx: 1, sy: 0, sw: 799, sh: 600 }, { w: 800, h: 600 })).toBe(false)
  })
})

describe("the type of the cropped file", () => {
  it("keeps the type of the source", () => {
    expect(cropMimeOf("PNG")).toBe("image/png")
    expect(cropMimeOf("jpg")).toBe("image/jpeg")
    expect(cropMimeOf("jpeg")).toBe("image/jpeg")
    expect(cropMimeOf("webp")).toBe("image/webp")
    expect(cropMimeOf("gif")).toBeNull()
    expect(cropMimeOf("svg")).toBeNull()
  })
})
