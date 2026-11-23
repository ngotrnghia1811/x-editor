import { toSvg } from "html-to-image"
import { describeError } from "../workspace/describe-error"
import { BLANK_PNG, EXCLUDE_ATTRIBUTE, SCROLL_ATTRIBUTE, shiftedTranslate, type Area } from "./visual-issue-logic"

// Unit 34E: a picture of one area of the page, made in the page with
// `html-to-image` (MIT). The page draws itself into an SVG image, and the
// picture is the part of that image inside the area. The code follows
// `captureArea.ts` of the oc2 visual issue tool, with the same two fixes.

export interface CapturedPicture {
  // A PNG data address of the area, at the pixel ratio of the screen.
  dataUrl: string
  // The size of the picture in pixels.
  width: number
  height: number
  // Pixels of the picture for each CSS pixel of the page.
  ratio: number
}

const SVG_PREFIX = "data:image/svg+xml;charset=utf-8,"

// WHY the scroll fix: `html-to-image` copies the DOM, and a copy has no
// scroll position. A scrolled box (the document in `#main-root`, the Settings
// body, a list) would show its top, not the part that the user saw. So the
// capture marks each scrolled box with its scroll distance before the copy,
// and moves the children of each marked box back by that distance in the
// finished SVG.
function markScrolledBoxes(): void {
  for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0) {
      element.setAttribute(SCROLL_ATTRIBUTE, `${element.scrollLeft} ${element.scrollTop}`)
    }
  }
}

function clearScrollMarks(): void {
  for (const element of document.querySelectorAll(`[${SCROLL_ATTRIBUTE}]`)) element.removeAttribute(SCROLL_ATTRIBUTE)
}

// The SVG data address with each child of a scrolled box moved back by the
// scroll distance. A sticky or fixed child stays, because it did not scroll.
function unscrolled(svgUrl: string): string {
  if (!svgUrl.startsWith(SVG_PREFIX)) return svgUrl
  const svgText = decodeURIComponent(svgUrl.slice(SVG_PREFIX.length))
  const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml")
  const boxes = parsed.querySelectorAll(`[${SCROLL_ATTRIBUTE}]`)
  if (boxes.length === 0) return svgUrl
  for (const box of boxes) {
    const [x = 0, y = 0] = (box.getAttribute(SCROLL_ATTRIBUTE) ?? "").split(" ").map(Number)
    box.removeAttribute(SCROLL_ATTRIBUTE)
    for (const child of box.children) {
      if (!(child instanceof HTMLElement || child instanceof SVGElement)) continue
      const position = child.style.position
      if (position === "sticky" || position === "fixed") continue
      child.style.translate = shiftedTranslate(child.style.translate || "none", x, y)
    }
  }
  return `${SVG_PREFIX}${encodeURIComponent(new XMLSerializer().serializeToString(parsed))}`
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      // `decode` and one frame: WebKit draws a blank image from a first
      // `drawImage` of an SVG that is not decoded yet.
      image.decode().then(
        () => requestAnimationFrame(() => resolve(image)),
        () => requestAnimationFrame(() => resolve(image)),
      )
    }
    image.onerror = () => reject(new Error("The picture of the page did not load."))
    image.src = source
  })
}

function backgroundOf(): string {
  for (const element of [document.body, document.documentElement]) {
    const color = getComputedStyle(element).backgroundColor
    if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return color
  }
  return getComputedStyle(document.documentElement).getPropertyValue("--x-bg-color").trim() || "#ffffff"
}

// Makes the picture of `area` (CSS pixels of the window). Rejects with a
// plain message when the browser cannot make it.
export async function captureArea(area: Area): Promise<CapturedPicture> {
  const width = window.innerWidth
  const height = window.innerHeight
  const ratio = Math.max(1, window.devicePixelRatio || 1)
  markScrolledBoxes()
  try {
    const svgUrl = await toSvg(document.body, {
      width,
      height,
      // WHY the filter: every element of the tool carries the exclude
      // attribute, so the round button and the dim layer never show in the
      // picture.
      filter: (node) => !(node instanceof Element && node.hasAttribute(EXCLUDE_ATTRIBUTE)),
      // WHY the placeholder and the handler: one image that does not load
      // (a broken link in a document) must not stop the capture. Without
      // them `html-to-image` rejects with an event, shown as "[object Event]".
      imagePlaceholder: BLANK_PNG,
      onImageErrorHandler: () => undefined,
    })
    const image = await loadImage(unscrolled(svgUrl))
    const page = document.createElement("canvas")
    page.width = Math.round(width * ratio)
    page.height = Math.round(height * ratio)
    const pageContext = page.getContext("2d")
    if (!pageContext) throw new Error("The browser has no canvas.")
    pageContext.fillStyle = backgroundOf()
    pageContext.fillRect(0, 0, page.width, page.height)
    pageContext.drawImage(image, 0, 0, page.width, page.height)

    const crop = document.createElement("canvas")
    crop.width = Math.max(1, Math.round(area.width * ratio))
    crop.height = Math.max(1, Math.round(area.height * ratio))
    const cropContext = crop.getContext("2d")
    if (!cropContext) throw new Error("The browser has no canvas.")
    cropContext.drawImage(page, Math.round(area.x * ratio), Math.round(area.y * ratio), crop.width, crop.height, 0, 0, crop.width, crop.height)
    return { dataUrl: crop.toDataURL("image/png"), width: crop.width, height: crop.height, ratio }
  } catch (error) {
    throw new Error(describeError(error))
  } finally {
    clearScrollMarks()
  }
}
