// Unit 36B (Q-A 24.6): the pure math of the crop box. No DOM here, so
// `tests/image-crop-logic.test.ts` runs every rule under plain Node.
//
// Two sizes are in play:
// - The shown size: the picture as the crop overlay draws it, in CSS pixels.
//   The box and the drag work in this size.
// - The natural size: the pixels of the file. `toNaturalRect` maps the box to
//   whole pixels of the file for the canvas.

export interface Size {
  w: number
  h: number
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export type CropHandle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

export const CROP_HANDLES: readonly CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]

// The smallest box side in shown pixels. A box smaller than this is hard to
// grab on a touch screen.
export const MIN_CROP = 24

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}

// The box that the overlay starts with: the picture with a margin of 10 % on
// each side, so each handle can be seen and grabbed.
export function initialBox(shown: Size): Box {
  const insetX = Math.round(shown.w * 0.1)
  const insetY = Math.round(shown.h * 0.1)
  return { x: insetX, y: insetY, w: Math.max(1, shown.w - 2 * insetX), h: Math.max(1, shown.h - 2 * insetY) }
}

// The box after a drag of `dx` and `dy` pixels on a handle. The box never
// leaves the picture and never gets smaller than `min` (or than the picture,
// when the picture is smaller).
export function dragBox(box: Box, handle: CropHandle, dx: number, dy: number, shown: Size, min: number = MIN_CROP): Box {
  const minW = Math.min(min, shown.w)
  const minH = Math.min(min, shown.h)
  if (handle === "move") {
    return { ...box, x: clamp(box.x + dx, 0, shown.w - box.w), y: clamp(box.y + dy, 0, shown.h - box.h) }
  }
  let left = box.x
  let top = box.y
  let right = box.x + box.w
  let bottom = box.y + box.h
  if (handle.includes("w")) left = clamp(left + dx, 0, right - minW)
  if (handle.includes("e")) right = clamp(right + dx, left + minW, shown.w)
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - minH)
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + minH, shown.h)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

// The step of an arrow key, or null for any other key. A key with Shift
// moves 10 times as far.
export function keyStep(key: string, shift: boolean): { dx: number; dy: number } | null {
  const step = shift ? 10 : 1
  switch (key) {
    case "ArrowLeft":
      return { dx: -step, dy: 0 }
    case "ArrowRight":
      return { dx: step, dy: 0 }
    case "ArrowUp":
      return { dx: 0, dy: -step }
    case "ArrowDown":
      return { dx: 0, dy: step }
    default:
      return null
  }
}

export interface NaturalRect {
  sx: number
  sy: number
  sw: number
  sh: number
}

// The box in whole pixels of the file: the left and top edge round, and the
// size is at least 1 pixel and never goes past the right and bottom edge.
export function toNaturalRect(box: Box, shown: Size, natural: Size): NaturalRect {
  const scaleX = natural.w / Math.max(1, shown.w)
  const scaleY = natural.h / Math.max(1, shown.h)
  const sx = clamp(Math.round(box.x * scaleX), 0, natural.w - 1)
  const sy = clamp(Math.round(box.y * scaleY), 0, natural.h - 1)
  const sw = clamp(Math.round(box.w * scaleX), 1, natural.w - sx)
  const sh = clamp(Math.round(box.h * scaleY), 1, natural.h - sy)
  return { sx, sy, sw, sh }
}

// True when the rectangle is the whole file: a crop that changes nothing.
export function isWholePicture(rect: NaturalRect, natural: Size): boolean {
  return rect.sx === 0 && rect.sy === 0 && rect.sw >= natural.w && rect.sh >= natural.h
}

// The type of the cropped file. It is the type of the source, so a `.png`
// stays a PNG. A JPEG is saved at a quality of 0.92.
export const CROP_JPEG_QUALITY = 0.92

export function cropMimeOf(extension: string): "image/png" | "image/jpeg" | "image/webp" | null {
  switch (extension.toLowerCase()) {
    case "png":
      return "image/png"
    case "jpg":
    case "jpeg":
      return "image/jpeg"
    case "webp":
      return "image/webp"
    default:
      return null
  }
}
