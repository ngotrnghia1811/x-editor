import {
  CROP_HANDLES,
  CROP_JPEG_QUALITY,
  cropMimeOf,
  dragBox,
  initialBox,
  isWholePicture,
  keyStep,
  toNaturalRect,
  type Box,
  type CropHandle,
  type Size,
} from "./image-crop-logic"
import { loadPicture } from "./image-bytes"

// Unit 36B (Q-A 24.6): the crop box over a picture (desktop app only). A box
// with 8 drag handles, the buttons Apply and Cancel, and a canvas that cuts
// the pixels. The caller gets the bytes of the new picture and writes the new
// file. This file never writes a file and never changes the document.

export interface CropRequest {
  // The bytes of the picture file that the document points at.
  bytes: ArrayBuffer
  // The extension of that file, for the type of the new file.
  extension: string
  // Writes the new file. It returns null when it worked, else a message that
  // the overlay shows, and the overlay stays open.
  save: (bytes: ArrayBuffer) => Promise<string | null>
}

const HANDLE_LABELS: Record<CropHandle, string> = {
  move: "Move the crop box",
  n: "Top edge",
  s: "Bottom edge",
  e: "Right edge",
  w: "Left edge",
  ne: "Top right corner",
  nw: "Top left corner",
  se: "Bottom right corner",
  sw: "Bottom left corner",
}

function toBlob(canvas: HTMLCanvasElement, mime: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mime, mime === "image/png" ? undefined : CROP_JPEG_QUALITY))
}

// The bytes of one rectangle of the picture, in the type of the source file.
export async function cutPicture(picture: HTMLImageElement, rect: { sx: number; sy: number; sw: number; sh: number }, mime: string): Promise<ArrayBuffer | null> {
  const canvas = document.createElement("canvas")
  canvas.width = rect.sw
  canvas.height = rect.sh
  const context = canvas.getContext("2d")
  if (!context) return null
  context.drawImage(picture, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.sw, rect.sh)
  const blob = await toBlob(canvas, mime)
  return blob ? blob.arrayBuffer() : null
}

// Opens the overlay. It resolves when the overlay closes. A message that the
// picture cannot be read comes back as the resolved value.
export async function openImageCrop(request: CropRequest): Promise<string | null> {
  const mime = cropMimeOf(request.extension)
  if (mime === null) return "x-editor cannot crop this picture."
  let picture: HTMLImageElement
  try {
    picture = await loadPicture(new Blob([request.bytes], { type: mime }))
  } catch (error) {
    return error instanceof Error ? error.message : "x-editor cannot read this picture."
  }
  const natural: Size = { w: picture.naturalWidth, h: picture.naturalHeight }
  if (natural.w < 1 || natural.h < 1) return "x-editor cannot read this picture."

  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const overlay = document.createElement("div")
  overlay.className = "x-image-crop"
  overlay.setAttribute("role", "dialog")
  overlay.setAttribute("aria-modal", "true")
  overlay.setAttribute("aria-label", "Crop image")

  const stage = document.createElement("div")
  stage.className = "x-image-crop-stage"
  const shownPicture = document.createElement("img")
  shownPicture.className = "x-image-crop-picture"
  shownPicture.src = picture.src
  shownPicture.alt = ""
  shownPicture.draggable = false
  const boxElement = document.createElement("div")
  boxElement.className = "x-image-crop-box"
  boxElement.dataset["handle"] = "move"
  boxElement.tabIndex = 0
  boxElement.setAttribute("role", "group")
  boxElement.setAttribute("aria-label", "Crop box. Use the arrow keys to move it.")
  for (const handle of CROP_HANDLES) {
    const grip = document.createElement("button")
    grip.type = "button"
    grip.className = "x-image-crop-handle"
    grip.dataset["handle"] = handle
    grip.setAttribute("aria-label", HANDLE_LABELS[handle])
    boxElement.append(grip)
  }
  stage.append(shownPicture, boxElement)

  const status = document.createElement("div")
  status.className = "x-image-crop-status"
  status.setAttribute("role", "status")
  const actions = document.createElement("div")
  actions.className = "x-image-crop-actions"
  const cancel = document.createElement("button")
  cancel.type = "button"
  cancel.className = "x-image-crop-cancel"
  cancel.textContent = "Cancel"
  const apply = document.createElement("button")
  apply.type = "button"
  apply.className = "x-image-crop-apply"
  apply.textContent = "Apply"
  actions.append(status, cancel, apply)
  overlay.append(stage, actions)

  return new Promise<string | null>((resolve) => {
    let box: Box = { x: 0, y: 0, w: 1, h: 1 }
    let busy = false
    const shown = (): Size => {
      const rect = shownPicture.getBoundingClientRect()
      return { w: Math.max(1, rect.width), h: Math.max(1, rect.height) }
    }
    const paint = (): void => {
      boxElement.style.left = `${box.x}px`
      boxElement.style.top = `${box.y}px`
      boxElement.style.width = `${box.w}px`
      boxElement.style.height = `${box.h}px`
    }
    const close = (message: string | null): void => {
      document.removeEventListener("keydown", onKey, true)
      overlay.remove()
      previous?.focus({ preventScroll: true })
      resolve(message)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      if (!busy) close(null)
    }

    boxElement.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || busy) return
      const target = event.target instanceof HTMLElement ? event.target : boxElement
      const handle = (target.dataset["handle"] ?? "move") as CropHandle
      event.preventDefault()
      const startX = event.clientX
      const startY = event.clientY
      const start = box
      const size = shown()
      boxElement.setPointerCapture(event.pointerId)
      const onMove = (move: PointerEvent): void => {
        box = dragBox(start, handle, move.clientX - startX, move.clientY - startY, size)
        paint()
      }
      const finish = (up: PointerEvent): void => {
        boxElement.removeEventListener("pointermove", onMove)
        boxElement.removeEventListener("pointerup", finish)
        boxElement.removeEventListener("pointercancel", finish)
        if (boxElement.hasPointerCapture(up.pointerId)) boxElement.releasePointerCapture(up.pointerId)
      }
      boxElement.addEventListener("pointermove", onMove)
      boxElement.addEventListener("pointerup", finish)
      boxElement.addEventListener("pointercancel", finish)
    })
    boxElement.addEventListener("keydown", (event) => {
      const step = keyStep(event.key, event.shiftKey)
      if (step === null || busy) return
      event.preventDefault()
      event.stopPropagation()
      const target = event.target instanceof HTMLElement ? event.target : boxElement
      const handle = (target.dataset["handle"] ?? "move") as CropHandle
      box = dragBox(box, handle, step.dx, step.dy, shown())
      paint()
    })
    cancel.addEventListener("click", () => {
      if (!busy) close(null)
    })
    apply.addEventListener("click", () => {
      if (busy) return
      const rect = toNaturalRect(box, shown(), natural)
      if (isWholePicture(rect, natural)) {
        status.textContent = "The crop box covers the whole picture. Make it smaller."
        return
      }
      busy = true
      apply.disabled = true
      status.textContent = "Saving…"
      void (async () => {
        const bytes = await cutPicture(picture, rect, mime)
        const message = bytes === null ? "x-editor could not cut the picture." : await request.save(bytes)
        busy = false
        apply.disabled = false
        if (message === null) {
          close(null)
          return
        }
        status.textContent = message
      })()
    })

    document.addEventListener("keydown", onKey, true)
    document.body.append(overlay)
    // WHY the box starts after the append: the shown size is known only when
    // the picture sits in the page.
    const start = (): void => {
      box = initialBox(shown())
      paint()
      boxElement.focus({ preventScroll: true })
    }
    if (shownPicture.complete) start()
    else shownPicture.addEventListener("load", start, { once: true })
  })
}
