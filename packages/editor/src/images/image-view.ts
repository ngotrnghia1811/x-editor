import { $view } from "@milkdown/kit/utils"
import { imageBlockSchema } from "@milkdown/kit/component/image-block"
import type { Node as ProseNode } from "@milkdown/kit/prose/model"
import type { EditorView, NodeView } from "@milkdown/kit/prose/view"
import { imageWidthSchema } from "./image-markdown"
import { brokenImageText, clampImageWidth, hiddenImageLabel, MIN_IMAGE_WIDTH } from "./image-logic"
import { getImageVisibility, type ImageVisibility } from "./image-visibility"
import { getPictureContext } from "./picture-context"

// Unit 35A (Q-A 16.4, 16.5): the picture of an `image` node, with a handle
// to resize it, a button "Hide image", and the line "photo.png (hidden)".
//
// The view draws the node and changes nothing in the document except the
// width, which a drag or a key of the handle sets (`setNodeMarkup`). A
// hidden image is a state of this machine (`image-visibility.ts`), so the
// document and the file text stay the same.

export interface ImageHost {
  // The id of the open document, for the hidden state of each image.
  documentId: () => string | null
  // The address that the `img` element loads (`image-display.ts`). Unit 35C:
  // the id of the document is the second argument, because a picture path is
  // relative to the folder of the .md file of the document.
  displayUrl: (src: string, documentId?: string | null) => string
}

const RESIZE_KEY_STEP = 10
const RESIZE_KEY_BIG_STEP = 50

class ImageNodeView implements NodeView {
  readonly dom: HTMLElement
  private node: ProseNode
  private readonly view: EditorView
  private readonly getPos: () => number | undefined
  private readonly host: ImageHost
  private readonly visibility: ImageVisibility
  private readonly unsubscribe: () => void
  // Unit 35C: the view shows a picture path of the sync folder, and the
  // picture context keeps its file and its hub copy the same.
  private readonly unsubscribePictures: () => void
  private releaseTrack: (() => void) | null = null
  private trackedFor = ""
  private readonly picture: HTMLImageElement
  private readonly handle: HTMLButtonElement
  private readonly hideButton: HTMLButtonElement
  private readonly resetButton: HTMLButtonElement
  private readonly hiddenLine: HTMLButtonElement
  private readonly bar: HTMLElement
  private liveWidth: number | null = null

  constructor(node: ProseNode, view: EditorView, getPos: () => number | undefined, host: ImageHost, visibility: ImageVisibility) {
    this.node = node
    this.view = view
    this.getPos = getPos
    this.host = host
    this.visibility = visibility

    this.dom = document.createElement("span")
    this.dom.className = "x-image"
    this.dom.contentEditable = "false"

    this.picture = document.createElement("img")
    this.picture.className = "x-image-picture"
    this.picture.draggable = false
    // WHY the path in the alt text: a picture that does not load shows its
    // path in the dashed box, so the person sees what is missing.
    this.picture.addEventListener("error", () => {
      this.dom.classList.add("x-image-broken")
      this.picture.alt = brokenImageText(String(this.node.attrs["alt"] ?? ""), this.src())
    })
    this.picture.addEventListener("load", () => {
      this.dom.classList.remove("x-image-broken")
      this.picture.alt = String(this.node.attrs["alt"] ?? "")
    })

    this.bar = document.createElement("span")
    this.bar.className = "x-image-bar"
    this.hideButton = this.makeButton("x-image-hide", "Hide image", "Hide image")
    this.hideButton.addEventListener("click", (event) => {
      event.preventDefault()
      this.visibility.setHidden(this.documentId(), this.src(), true)
    })
    this.resetButton = this.makeButton("x-image-reset", "Original size", "Show the image at its original size")
    this.resetButton.addEventListener("click", (event) => {
      event.preventDefault()
      this.commitWidth(null)
    })
    this.bar.append(this.hideButton, this.resetButton)

    this.handle = document.createElement("button")
    this.handle.type = "button"
    this.handle.className = "x-image-resize"
    this.handle.setAttribute("aria-label", "Resize image. Drag, or use the arrow keys.")
    this.handle.title = "Drag to resize"
    this.handle.addEventListener("pointerdown", (event) => this.startResize(event))
    this.handle.addEventListener("keydown", (event) => this.onHandleKey(event))

    this.hiddenLine = document.createElement("button")
    this.hiddenLine.type = "button"
    this.hiddenLine.className = "x-image-hidden"
    this.hiddenLine.addEventListener("click", (event) => {
      event.preventDefault()
      this.visibility.setHidden(this.documentId(), this.src(), false)
    })

    this.dom.append(this.picture, this.bar, this.handle, this.hiddenLine)
    this.unsubscribe = this.visibility.subscribe(() => this.render())
    this.unsubscribePictures = getPictureContext().subscribe(() => this.render())
    this.render()
  }

  private makeButton(className: string, text: string, label: string): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = className
    button.textContent = text
    button.setAttribute("aria-label", label)
    // A press must not move the caret or select the node.
    button.addEventListener("mousedown", (event) => event.preventDefault())
    return button
  }

  private documentId(): string {
    return this.host.documentId() ?? ""
  }

  private src(): string {
    return String(this.node.attrs["src"] ?? "")
  }

  private width(): number | null {
    const width = this.node.attrs["width"]
    return typeof width === "number" && width > 0 ? width : null
  }

  private render(): void {
    const src = this.src()
    const alt = String(this.node.attrs["alt"] ?? "")
    const hidden = this.visibility.isHidden(this.documentId(), src)
    this.dom.classList.toggle("x-image-is-hidden", hidden)
    this.dom.dataset["imageSrc"] = src
    const documentId = this.host.documentId()
    // A hidden image loads nothing, so it needs no file and no hub copy.
    const wanted = hidden ? "" : `${documentId ?? ""}\n${src}`
    if (wanted !== this.trackedFor) {
      this.releaseTrack?.()
      this.releaseTrack = wanted === "" ? null : getPictureContext().track(documentId, src)
      this.trackedFor = wanted
    }
    const target = this.host.displayUrl(src, documentId)
    if (this.picture.getAttribute("src") !== target) this.picture.setAttribute("src", target)
    this.picture.alt = this.dom.classList.contains("x-image-broken") ? brokenImageText(alt, src) : alt
    const title = String(this.node.attrs["title"] ?? "")
    if (title !== "") this.picture.title = title
    else this.picture.removeAttribute("title")
    const width = this.liveWidth ?? this.width()
    this.picture.style.width = width === null ? "" : `${width}px`
    this.resetButton.hidden = this.width() === null
    this.hiddenLine.textContent = hiddenImageLabel(src, alt)
    this.hiddenLine.setAttribute("aria-label", `${hiddenImageLabel(src, alt)}. Click to show the image.`)
    this.hiddenLine.hidden = !hidden
    this.picture.hidden = hidden
    this.bar.hidden = hidden
    this.handle.hidden = hidden
    this.handle.setAttribute("aria-valuenow", String(Math.round(width ?? this.picture.getBoundingClientRect().width)))
  }

  // The width that fits the text column: the picture never grows past it.
  private maxWidth(): number {
    const column = this.dom.closest(".ProseMirror") as HTMLElement | null
    return column ? Math.max(MIN_IMAGE_WIDTH, column.clientWidth) : 10000
  }

  private commitWidth(width: number | null): void {
    const pos = this.getPos()
    if (pos === undefined) return
    this.liveWidth = null
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, width }))
  }

  private startResize(event: PointerEvent): void {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = this.picture.getBoundingClientRect().width
    const max = this.maxWidth()
    this.dom.classList.add("x-image-resizing")
    this.handle.setPointerCapture(event.pointerId)
    const onMove = (move: PointerEvent): void => {
      this.liveWidth = clampImageWidth(startWidth + (move.clientX - startX), max)
      this.picture.style.width = `${this.liveWidth}px`
    }
    const finish = (up: PointerEvent): void => {
      this.handle.removeEventListener("pointermove", onMove)
      this.handle.removeEventListener("pointerup", finish)
      this.handle.removeEventListener("pointercancel", finish)
      if (this.handle.hasPointerCapture(up.pointerId)) this.handle.releasePointerCapture(up.pointerId)
      this.dom.classList.remove("x-image-resizing")
      const width = this.liveWidth
      this.liveWidth = null
      // A press with no move changes nothing in the document.
      if (width !== null && width !== this.width()) this.commitWidth(width)
      else this.render()
    }
    this.handle.addEventListener("pointermove", onMove)
    this.handle.addEventListener("pointerup", finish)
    this.handle.addEventListener("pointercancel", finish)
  }

  private onHandleKey(event: KeyboardEvent): void {
    const step = event.shiftKey ? RESIZE_KEY_BIG_STEP : RESIZE_KEY_STEP
    const direction = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0
    if (direction === 0) return
    event.preventDefault()
    event.stopPropagation()
    const current = this.width() ?? this.picture.getBoundingClientRect().width
    this.commitWidth(clampImageWidth(current + direction * step, this.maxWidth()))
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    this.render()
    return true
  }

  // The handle and the buttons take their own events.
  stopEvent(event: Event): boolean {
    const target = event.target
    return target instanceof Element && (target.closest(".x-image-resize, .x-image-bar, .x-image-hidden") !== null)
  }

  ignoreMutation(): boolean {
    return true
  }

  destroy(): void {
    this.unsubscribe()
    this.unsubscribePictures()
    this.releaseTrack?.()
    this.releaseTrack = null
  }
}

// The old Crepe image block of a document that has one. It keeps its node
// and its Markdown, and shows the picture with the same address rules.
class LegacyImageBlockView implements NodeView {
  readonly dom: HTMLElement
  private readonly picture: HTMLImageElement
  private node: ProseNode
  private readonly host: ImageHost

  constructor(node: ProseNode, host: ImageHost) {
    this.node = node
    this.host = host
    this.dom = document.createElement("div")
    this.dom.className = "x-image-block"
    this.dom.contentEditable = "false"
    this.picture = document.createElement("img")
    this.picture.className = "x-image-picture"
    this.picture.draggable = false
    this.dom.append(this.picture)
    this.render()
  }

  private render(): void {
    const src = String(this.node.attrs["src"] ?? "")
    const target = this.host.displayUrl(src, this.host.documentId())
    if (this.picture.getAttribute("src") !== target) this.picture.setAttribute("src", target)
    this.picture.alt = String(this.node.attrs["caption"] ?? "")
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    this.render()
    return true
  }

  ignoreMutation(): boolean {
    return true
  }
}

// The views of the two image nodes. `host` gives the document id and the
// display address. The schema of the old image block stays in the document
// schema (`imageBlockSchema`), because a stored document can hold one.
export function imageViewPlugins(host: ImageHost, visibility: ImageVisibility = getImageVisibility()) {
  const imageView = $view(imageWidthSchema.node, () => (node, view, getPos) => new ImageNodeView(node, view, getPos, host, visibility))
  const blockView = $view(imageBlockSchema.node, () => (node) => new LegacyImageBlockView(node, host))
  return [imageBlockSchema, imageView, blockView].flat()
}
