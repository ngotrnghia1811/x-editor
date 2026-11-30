import { $view } from "@milkdown/kit/utils"
import { imageBlockSchema } from "@milkdown/kit/component/image-block"
import type { MarkType, Node as ProseNode } from "@milkdown/kit/prose/model"
import type { EditorView, NodeView } from "@milkdown/kit/prose/view"
import { linkTargetOf, openLinkHint } from "../links/link-open"
import { isMacPlatform } from "../palette/palette-logic"
import { fileLinkTitle, filePathFromHref } from "./file-link"
import { imageWidthSchema } from "./image-markdown"
import { brokenImageText, clampImageWidth, hiddenImageLabel, IMAGE_ALIGNS, MIN_IMAGE_WIDTH, normalizeImageText, readImageAlign, type ImageAlign } from "./image-logic"
import { fetchPictureBlob, toPngBlob } from "./image-bytes"
import { openImageCrop } from "./image-crop"
import {
  cropRefusal,
  cropSrcOf,
  IMAGE_LINK_BAD_MESSAGE,
  imageMenuItems,
  pathExtension,
  readImageLink,
  type ImageMenuAction,
  type ImageMenuFacts,
} from "./image-menu-logic"
import { openImageViewer } from "./image-viewer"
import { getHostImagesBridge, readActionAnswer, readCropAnswer, readImageAnswer, readReplaceAnswer, type HostImagesBridge } from "./host-images-bridge"
import { getImageVisibility, type ImageVisibility } from "./image-visibility"
import { getPictureContext } from "./picture-context"

// Unit 35A (Q-A 16.4, 16.5): the picture of an `image` node, with a handle
// to resize it, a button "Hide image", and the line "photo.png (hidden)".
//
// Unit 36B (Q-A 24.6): the caption under the picture (the title of the
// image), the alignment, the link, the alt text, the full-screen view, and the
// menu "More" (Copy, Show in Finder, Replace, Crop). The pure rules sit in
// `image-logic.ts`, `image-menu-logic.ts`, and `image-crop-logic.ts`.
//
// The view draws the node and changes nothing in the document except what a
// person asks for: the width (a drag or a key of the handle), the caption, the
// alt text, the alignment, the link, a replaced file, and a cropped file. Each
// change is one `setNodeMarkup`. The link is the attribute `href` of the node
// (unit 38I). A hidden image is a state of
// this machine (`image-visibility.ts`), so the document and the file text stay
// the same.

export interface ImageHost {
  // The id of the open document, for the hidden state of each image.
  documentId: () => string | null
  // The address that the `img` element loads (`image-display.ts`). Unit 35C:
  // the id of the document is the second argument, because a picture path is
  // relative to the folder of the .md file of the document.
  displayUrl: (src: string, documentId?: string | null) => string
  // Unit 36B: shows one short message to the person (the app alert).
  notify?: (message: string) => void
}

const RESIZE_KEY_STEP = 10
const RESIZE_KEY_BIG_STEP = 50

const SVG_OPEN = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="'
const ALIGN_ICONS: Record<ImageAlign, string> = {
  left: `${SVG_OPEN}M2 3h12M2 6.5h7M2 10h12M2 13.5h7"/></svg>`,
  center: `${SVG_OPEN}M2 3h12M4.5 6.5h7M2 10h12M4.5 13.5h7"/></svg>`,
  right: `${SVG_OPEN}M2 3h12M7 6.5h7M2 10h12M7 13.5h7"/></svg>`,
}

type PanelKind = "alt" | "link"
type Popover = "menu" | PanelKind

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
  private readonly frame: HTMLElement
  // Unit 38I: the link of the picture. It holds the picture, and it has an
  // `href` only while the node has an `href` that the link rules open.
  private readonly anchor: HTMLAnchorElement
  private readonly picture: HTMLImageElement
  private readonly caption: HTMLTextAreaElement
  private readonly handle: HTMLButtonElement
  private readonly hideButton: HTMLButtonElement
  private readonly resetButton: HTMLButtonElement
  private readonly hiddenLine: HTMLButtonElement
  private readonly bar: HTMLElement
  private readonly alignButtons: Record<ImageAlign, HTMLButtonElement>
  private readonly altButton: HTMLButtonElement
  private readonly linkButton: HTMLButtonElement
  private readonly fullButton: HTMLButtonElement
  private readonly moreButton: HTMLButtonElement
  private readonly menu: HTMLElement
  private readonly panel: HTMLElement
  private readonly panelLabelText: HTMLElement
  private readonly panelInput: HTMLInputElement
  private readonly panelStatus: HTMLElement
  private readonly panelRemove: HTMLButtonElement
  private popover: Popover | null = null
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
    // WHY: a linked image sits inside an `<a href>`. A click on the bar, the
    // caption or a panel is a click on that link in Chromium, and the page
    // would leave the editor. The link plugin opens a link on a click on the
    // picture only, and it never sees a click that this view stops.
    this.dom.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("a[href]") !== null) event.preventDefault()
    })

    this.frame = document.createElement("span")
    this.frame.className = "x-image-frame"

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
    this.picture.addEventListener("dblclick", (event) => {
      event.preventDefault()
      this.openFullScreen()
    })

    this.bar = document.createElement("span")
    this.bar.className = "x-image-bar"
    this.alignButtons = {
      left: this.makeAlignButton("left"),
      center: this.makeAlignButton("center"),
      right: this.makeAlignButton("right"),
    }
    this.altButton = this.makeButton("x-image-alt", "Alt", "Edit the alt text")
    this.altButton.addEventListener("click", () => this.togglePopover("alt"))
    this.linkButton = this.makeButton("x-image-link", "Link", "Add a link")
    this.linkButton.addEventListener("click", () => this.togglePopover("link"))
    this.fullButton = this.makeButton("x-image-full", "Full screen", "Show the picture full screen")
    this.fullButton.addEventListener("click", () => this.openFullScreen())
    this.moreButton = this.makeButton("x-image-more", "…", "More image actions")
    this.moreButton.setAttribute("aria-haspopup", "menu")
    this.moreButton.addEventListener("click", () => this.togglePopover("menu"))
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

    this.menu = document.createElement("span")
    this.menu.className = "x-image-menu"
    this.menu.setAttribute("role", "menu")
    this.menu.hidden = true

    this.panel = document.createElement("span")
    this.panel.className = "x-image-panel"
    this.panel.setAttribute("role", "group")
    this.panel.hidden = true
    const panelLabel = document.createElement("label")
    panelLabel.className = "x-image-panel-label"
    this.panelLabelText = document.createElement("span")
    this.panelInput = document.createElement("input")
    this.panelInput.type = "text"
    this.panelInput.className = "x-image-panel-input"
    this.panelInput.autocomplete = "off"
    this.panelInput.spellcheck = false
    panelLabel.append(this.panelLabelText, this.panelInput)
    this.panelStatus = document.createElement("span")
    this.panelStatus.className = "x-image-panel-status"
    this.panelStatus.setAttribute("role", "status")
    const panelActions = document.createElement("span")
    panelActions.className = "x-image-panel-actions"
    this.panelRemove = this.makeButton("x-image-panel-remove", "Remove link", "Remove the link")
    this.panelRemove.addEventListener("click", () => this.removeLink())
    const panelCancel = this.makeButton("x-image-panel-cancel", "Cancel", "Close without a change")
    panelCancel.addEventListener("click", () => this.closePopover())
    const panelSave = this.makeButton("x-image-panel-save", "Save", "Save")
    panelSave.addEventListener("click", () => this.savePanel())
    panelActions.append(this.panelRemove, panelCancel, panelSave)
    this.panel.append(panelLabel, this.panelStatus, panelActions)
    this.panelInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault()
        event.stopPropagation()
        this.savePanel()
      } else if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        this.closePopover()
      }
    })

    this.bar.append(
      this.alignButtons.left,
      this.alignButtons.center,
      this.alignButtons.right,
      this.altButton,
      this.linkButton,
      this.fullButton,
      this.moreButton,
      this.resetButton,
      this.hideButton,
      this.menu,
      this.panel,
    )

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

    // The caption sits under the picture. A click under the picture edits it.
    this.caption = document.createElement("textarea")
    this.caption.className = "x-image-caption"
    this.caption.rows = 1
    this.caption.placeholder = "Add a caption"
    this.caption.setAttribute("aria-label", "Image caption")
    this.caption.spellcheck = true
    this.caption.addEventListener("input", () => this.fitCaption())
    this.caption.addEventListener("keydown", (event) => this.onCaptionKey(event))
    this.caption.addEventListener("blur", () => this.commitCaption())

    // WHY an anchor in the view and not a `link` mark (unit 38I, Q-A 37.2): the
    // link is an attribute of the node, so it survives a reload. The link
    // plugin (`links/link-open-plugin.ts`) finds any `a[href]` of the editor,
    // so Cmd/Ctrl+click opens it with the rules of unit 35A.
    this.anchor = document.createElement("a")
    this.anchor.className = "x-image-anchor"
    this.anchor.draggable = false
    this.anchor.append(this.picture)

    this.frame.append(this.anchor, this.bar, this.handle, this.hiddenLine)
    this.dom.append(this.frame, this.caption)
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

  private makeAlignButton(align: ImageAlign): HTMLButtonElement {
    const button = this.makeButton(`x-image-align x-image-align-${align}`, "", `Align ${align}`)
    button.innerHTML = ALIGN_ICONS[align]
    button.title = `Align ${align}`
    button.addEventListener("click", () => {
      // A second press on the chosen button goes back to the default.
      this.patch({ align: this.align() === align ? null : align })
    })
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

  private align(): ImageAlign | null {
    return readImageAlign(this.node.attrs["align"])
  }

  private title(): string {
    return String(this.node.attrs["title"] ?? "")
  }

  private notify(message: string): void {
    this.host.notify?.(message)
  }

  private linkType(): MarkType | undefined {
    return this.view.state.schema.marks["link"]
  }

  // The link of the picture: the `href` of the node (unit 38I), else the
  // `link` mark of a node from an old session or a pasted `<a>`.
  private linkHref(): string | null {
    const own = this.node.attrs["href"]
    if (typeof own === "string" && own !== "") return own
    const type = this.linkType()
    const mark = type ? this.node.marks.find((candidate) => candidate.type === type) : undefined
    return mark ? String(mark.attrs["href"] ?? "") : null
  }

  // The transaction that sets the link (an address) or removes it (null). One
  // step writes the attribute and removes a `link` mark that the node still
  // carries, so the two never both stay.
  private linkTransaction(pos: number, href: string | null) {
    const tr = this.view.state.tr
    const type = this.linkType()
    if (type && this.node.marks.some((mark) => mark.type === type)) tr.removeMark(pos, pos + this.node.nodeSize, type)
    return tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, href })
  }

  // The path of the picture file in the sync folder, or null for a web address.
  private key(): string | null {
    return getPictureContext().keyFor(this.src(), this.host.documentId())
  }

  private bridge(): HostImagesBridge | undefined {
    const bridge = getHostImagesBridge()
    return bridge?.readImage && bridge.copyImage && bridge.showImage && bridge.replaceImage && bridge.cropImage ? bridge : undefined
  }

  private facts(): ImageMenuFacts {
    const desktop = this.bridge() !== undefined
    return {
      desktop,
      isMac: isMacPlatform(navigator.platform),
      local: this.key() !== null,
      browserClipboard: !desktop && typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function",
      editable: this.view.editable,
    }
  }

  private render(): void {
    const src = this.src()
    const alt = String(this.node.attrs["alt"] ?? "")
    const hidden = this.visibility.isHidden(this.documentId(), src)
    const editable = this.view.editable
    this.dom.classList.toggle("x-image-is-hidden", hidden)
    this.dom.dataset["imageSrc"] = src
    const align = this.align()
    if (align === null) delete this.dom.dataset["align"]
    else this.dom.dataset["align"] = align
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
    // WHY no tooltip: the title is the caption now, and it shows under the picture.
    this.picture.removeAttribute("title")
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

    for (const name of IMAGE_ALIGNS) {
      const button = this.alignButtons[name]
      button.hidden = !editable
      button.setAttribute("aria-pressed", String(align === name))
    }
    this.altButton.hidden = !editable
    this.linkButton.hidden = !editable
    const href = this.linkHref()
    // A node with a `link` mark has its anchor from the mark (outside of this
    // view), so only the `href` attribute fills the anchor of the view.
    const own = this.node.attrs["href"]
    if (typeof own === "string" && linkTargetOf(own) !== null) {
      const hint = openLinkHint(isMacPlatform(navigator.platform))
      const filePath = filePathFromHref(own)
      this.anchor.setAttribute("href", own)
      this.anchor.title = filePath === null ? hint : fileLinkTitle(filePath, hint)
    } else {
      this.anchor.removeAttribute("href")
      this.anchor.removeAttribute("title")
    }
    this.linkButton.setAttribute("aria-pressed", String(href !== null))
    this.linkButton.setAttribute("aria-label", href === null ? "Add a link" : "Edit the link")
    this.linkButton.title = href === null ? "Add a link" : `Link: ${href}`
    this.moreButton.hidden = imageMenuItems(this.facts()).length === 0

    const title = this.title()
    this.caption.readOnly = !editable
    this.caption.classList.toggle("x-image-caption-empty", title === "")
    this.caption.hidden = hidden || (!editable && title === "")
    // A caption that the person is typing stays as typed.
    if (document.activeElement !== this.caption && this.caption.value !== title) this.caption.value = title
    this.fitCaption()
  }

  // The caption grows with its text, so no scroll bar shows.
  private fitCaption(): void {
    this.caption.style.height = "auto"
    if (this.caption.scrollHeight > 0) this.caption.style.height = `${this.caption.scrollHeight}px`
  }

  private onCaptionKey(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      this.caption.blur()
      this.view.focus()
    } else if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      this.caption.value = this.title()
      this.caption.blur()
      this.view.focus()
    }
  }

  // An empty caption removes the title. A text that did not change writes
  // nothing, so a click in the field never edits the document.
  private commitCaption(): void {
    if (!this.view.editable) return
    const next = normalizeImageText(this.caption.value)
    this.caption.value = next
    this.fitCaption()
    if (next !== this.title()) this.patch({ title: next })
  }

  private patch(change: Record<string, unknown>): void {
    const pos = this.getPos()
    if (pos === undefined || !this.view.editable) return
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, ...change }))
  }

  // ---- Popovers: the menu "More", the alt text, the link ----

  private readonly onOutsidePress = (event: Event): void => {
    if (event.target instanceof Node && this.bar.contains(event.target)) return
    this.closePopover()
  }

  private togglePopover(kind: Popover): void {
    if (this.popover === kind) {
      this.closePopover()
      return
    }
    this.closePopover()
    if (kind === "menu") this.openMenu()
    else this.openPanel(kind)
  }

  private closePopover(): void {
    if (this.popover === null) return
    this.popover = null
    this.menu.hidden = true
    this.panel.hidden = true
    this.dom.classList.remove("x-image-popover-open")
    this.moreButton.setAttribute("aria-expanded", "false")
    document.removeEventListener("pointerdown", this.onOutsidePress, true)
  }

  private showPopover(kind: Popover): void {
    this.popover = kind
    this.dom.classList.add("x-image-popover-open")
    document.addEventListener("pointerdown", this.onOutsidePress, true)
  }

  private openMenu(): void {
    const items = imageMenuItems(this.facts())
    if (items.length === 0) return
    this.menu.replaceChildren()
    for (const item of items) {
      const button = this.makeButton("x-image-menu-item", item.label, item.label)
      button.dataset["action"] = item.action
      button.setAttribute("role", "menuitem")
      button.addEventListener("click", () => {
        this.closePopover()
        void this.runAction(item.action)
      })
      this.menu.append(button)
    }
    this.menu.hidden = false
    this.moreButton.setAttribute("aria-expanded", "true")
    this.showPopover("menu")
  }

  private openPanel(kind: PanelKind): void {
    const href = this.linkHref()
    this.panelStatus.textContent = ""
    this.panel.setAttribute("aria-label", kind === "alt" ? "Alt text" : "Link")
    this.panel.dataset["kind"] = kind
    this.panelLabelText.textContent = kind === "alt" ? "Alt text" : "Link address"
    this.panelInput.value = kind === "alt" ? String(this.node.attrs["alt"] ?? "") : (href ?? "")
    this.panelInput.placeholder = kind === "alt" ? "Describe the picture" : "https://example.com"
    this.panelRemove.hidden = kind !== "link" || href === null
    this.panel.hidden = false
    this.showPopover(kind)
    this.panelInput.focus({ preventScroll: true })
    this.panelInput.select()
  }

  private savePanel(): void {
    if (this.popover === "alt") {
      const next = normalizeImageText(this.panelInput.value)
      this.closePopover()
      if (next !== String(this.node.attrs["alt"] ?? "")) this.patch({ alt: next })
      this.view.focus()
      return
    }
    if (this.popover !== "link") return
    const input = readImageLink(this.panelInput.value)
    if (input.kind === "bad") {
      this.panelStatus.textContent = IMAGE_LINK_BAD_MESSAGE
      return
    }
    if (input.kind === "empty") {
      this.removeLink()
      return
    }
    this.setLink(input.href)
  }

  private setLink(href: string): void {
    const pos = this.getPos()
    this.closePopover()
    if (pos === undefined || !this.view.editable) return
    if (href !== this.linkHref()) this.view.dispatch(this.linkTransaction(pos, href))
    this.view.focus()
  }

  private removeLink(): void {
    const pos = this.getPos()
    const had = this.linkHref() !== null
    this.closePopover()
    if (pos === undefined || !this.view.editable) return
    if (had) this.view.dispatch(this.linkTransaction(pos, null))
    this.view.focus()
  }

  // ---- Actions ----

  private openFullScreen(): void {
    if (this.dom.classList.contains("x-image-broken") || this.picture.hidden) {
      this.notify("The picture does not load, so x-editor cannot show it full screen.")
      return
    }
    openImageViewer({ url: this.picture.getAttribute("src") ?? "", alt: String(this.node.attrs["alt"] ?? ""), caption: this.title() })
  }

  private async runAction(action: ImageMenuAction): Promise<void> {
    try {
      if (action === "copy") await this.copyImage()
      else if (action === "show") await this.showImage()
      else if (action === "replace") await this.replaceImage()
      else await this.cropImage()
    } catch (error) {
      this.notify(error instanceof Error ? error.message : "x-editor could not finish this action.")
    }
  }

  // The bytes of the picture file: the desktop app reads the file in the sync
  // folder, a browser loads the address of the picture.
  private async pictureBlob(): Promise<Blob> {
    const bridge = this.bridge()
    const key = this.key()
    if (bridge && key !== null) {
      const answer = readImageAnswer(await bridge.readImage?.(key))
      if (!answer.ok) throw new Error(answer.message)
      return new Blob([answer.bytes], { type: answer.type })
    }
    return fetchPictureBlob(this.picture.getAttribute("src") ?? "")
  }

  private async copyImage(): Promise<void> {
    const bridge = this.bridge()
    if (bridge) {
      const png = await toPngBlob(await this.pictureBlob())
      const answer = readActionAnswer(await bridge.copyImage?.(await png.arrayBuffer()), "x-editor could not copy the image.")
      this.notify(answer.ok ? "Copied the image." : answer.message)
      return
    }
    // WHY a promise inside the item: Safari accepts a clipboard write only
    // when the item is made in the click, before the bytes are ready.
    const png = this.pictureBlob().then((blob) => toPngBlob(blob))
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
    this.notify("Copied the image.")
  }

  private async showImage(): Promise<void> {
    const bridge = this.bridge()
    const key = this.key()
    if (!bridge || key === null) return
    const answer = readActionAnswer(await bridge.showImage?.(key), "x-editor could not show the file.")
    if (!answer.ok) this.notify(answer.message)
  }

  private async replaceImage(): Promise<void> {
    const bridge = this.bridge()
    if (!bridge) return
    const answer = readReplaceAnswer(await bridge.replaceImage?.())
    if (!answer.ok) {
      if (!answer.cancelled) this.notify(answer.message)
      return
    }
    // The width, the caption, the alt text, the alignment, and the link stay.
    this.patch({ src: answer.src })
  }

  private async cropImage(): Promise<void> {
    const bridge = this.bridge()
    const key = this.key()
    if (!bridge || key === null) return
    const refusal = cropRefusal(this.src())
    if (refusal !== null) {
      this.notify(refusal)
      return
    }
    const read = readImageAnswer(await bridge.readImage?.(key))
    if (!read.ok) {
      this.notify(read.message)
      return
    }
    const message = await openImageCrop({
      bytes: read.bytes,
      extension: pathExtension(this.src()),
      save: async (bytes) => {
        const answer = readCropAnswer(await bridge.cropImage?.(key, bytes))
        if (!answer.ok) return answer.message
        // The new path keeps the style of the old path (`cropSrcOf`). A dropped
        // image gets its own path from the desktop app.
        this.patch({ src: answer.src ?? cropSrcOf(this.src(), answer.name) })
        return null
      },
    })
    if (message !== null) this.notify(message)
  }

  // ---- Resize ----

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

  // The handle, the buttons, the panels, and the caption take their own events.
  stopEvent(event: Event): boolean {
    const target = event.target
    return target instanceof Element && target.closest(".x-image-resize, .x-image-bar, .x-image-hidden, .x-image-caption") !== null
  }

  ignoreMutation(): boolean {
    return true
  }

  destroy(): void {
    this.closePopover()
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
