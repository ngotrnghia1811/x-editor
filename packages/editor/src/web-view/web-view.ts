// Unit 37A (Q-A 25.3): the Web view mode and Export HTML.
//
// The page owns one `#web-root` inside `#document-row`. In the mode "web" the
// editor column is hidden (`web-view.css`, the editor stays alive so the sync
// goes on) and `#web-root` shows the open document as a web page. The view is
// read only: the text of the document is the one place to edit.
//
// "Live as you type": the page calls `notifyChange` after each change of the
// document text (local, remote or a theme change). A change shows after 300 ms.
import { readImageAnswer, getHostImagesBridge } from "../images/host-images-bridge"
import { brokenImageText } from "../images/image-logic"
import { fetchPictureBlob } from "../images/image-bytes"
import { createImageDisplayUrl } from "../images/image-display"
import { PENDING_PICTURE_URL, getPictureContext } from "../images/picture-context"
import type { ViewModeController } from "../view-mode/view-mode"
import { getHostHtmlBridge, htmlAnswerNotice, readHostHtmlAnswer } from "./host-html-bridge"
import { exportHtmlFileName, missingNotice, planExport, treeHasMath, type ExportPicture } from "./web-export"
import { renderWebMarkdown } from "./web-render"
import { buildDom } from "./web-tree"

export const WEB_RENDER_DELAY_MS = 300

export interface WebViewOptions {
  documentRow: HTMLElement
  viewMode: ViewModeController
  // The id of the open document, or null.
  documentId: () => string | null
  // The Markdown text of the open document with the typed text applied, or
  // null when no document is open.
  markdown: () => string | null
  title: () => string
  onNotice: (message: string) => void
}

export interface WebView {
  readonly element: HTMLElement
  // Call after each change of the document text.
  notifyChange(): void
  // Show the page again now, for example after a document switch.
  refresh(): void
  exportHtml(): Promise<void>
  destroy(): void
}

interface Shown {
  image: HTMLImageElement
  src: string
}

function toBytes(buffer: ArrayBuffer): Uint8Array {
  return new Uint8Array(buffer)
}

function downloadHtmlFile(filename: string, html: string): void {
  const blob = new Blob([html], { type: "text/html" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export function createWebView(options: WebViewOptions): WebView {
  const root = document.createElement("div")
  root.id = "web-root"
  const bar = document.createElement("div")
  bar.className = "x-web-bar"
  const exportButton = document.createElement("button")
  exportButton.type = "button"
  exportButton.className = "x-web-export"
  exportButton.textContent = "Export HTML"
  exportButton.title = "Save this post as a web page (.html) with its pictures"
  bar.appendChild(exportButton)
  const page = document.createElement("article")
  page.className = "x-web-page"
  page.setAttribute("aria-label", "Web view of the document")
  root.append(bar, page)
  options.documentRow.appendChild(root)

  const display = createImageDisplayUrl()
  let shown: Shown[] = []
  let releases: (() => void)[] = []
  let timer: number | null = null
  let exporting = false

  function releaseAll(): void {
    for (const release of releases) release()
    releases = []
    shown = []
  }

  function applyPicture(entry: Shown, documentId: string): void {
    const next = display(entry.src, documentId)
    if (entry.image.getAttribute("src") !== next) entry.image.setAttribute("src", next)
  }

  function render(): void {
    const documentId = options.documentId()
    const markdown = options.markdown()
    releaseAll()
    if (documentId === null || markdown === null) {
      page.replaceChildren()
      return
    }
    const result = renderWebMarkdown(markdown)
    const fragment = buildDom(result.nodes, document, {
      onPicture: (image, src) => {
        // A web address or data address shows as it is. A picture file shows
        // through the same address as the editor (desktop scheme or hub).
        const entry: Shown = { image, src }
        image.addEventListener("error", () => {
          image.classList.add("x-web-broken")
          if (image.getAttribute("src") !== PENDING_PICTURE_URL) image.setAttribute("title", brokenImageText(image.alt, src))
        })
        image.addEventListener("load", () => image.classList.remove("x-web-broken"))
        if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src)) {
          image.setAttribute("src", src)
          return
        }
        releases.push(getPictureContext().track(documentId, src))
        shown.push(entry)
        applyPicture(entry, documentId)
      },
    })
    page.replaceChildren(fragment)
  }

  function renderIfShown(): void {
    if (options.viewMode.get() === "web") render()
  }

  function schedule(): void {
    if (options.viewMode.get() !== "web") return
    if (timer !== null) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = null
      renderIfShown()
    }, WEB_RENDER_DELAY_MS)
  }

  const stopMode = options.viewMode.subscribe((mode) => {
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
    if (mode === "web") {
      render()
    } else {
      // The page is not shown, so it holds no picture and no timer.
      releaseAll()
      page.replaceChildren()
    }
  })

  // A picture that arrives or changes later gets its new address with no
  // new render, so the scroll position stays.
  const stopPictures = getPictureContext().subscribe(() => {
    const documentId = options.documentId()
    if (documentId === null) return
    for (const entry of shown) applyPicture(entry, documentId)
  })

  async function readPicture(src: string, documentId: string): Promise<ExportPicture | null> {
    const key = getPictureContext().keyFor(src, documentId)
    if (key === null) return null
    try {
      const bridge = getHostImagesBridge()
      if (bridge?.readImage) {
        const answer = readImageAnswer(await bridge.readImage(key))
        return answer.ok ? { bytes: toBytes(answer.bytes), type: answer.type } : null
      }
      const url = display(src, documentId)
      if (url === PENDING_PICTURE_URL) return null
      const blob = await fetchPictureBlob(url)
      return { bytes: toBytes(await blob.arrayBuffer()), type: blob.type }
    } catch {
      return null
    }
  }

  async function exportHtml(): Promise<void> {
    if (exporting) return
    const documentId = options.documentId()
    const markdown = options.markdown()
    if (documentId === null || markdown === null) {
      options.onNotice("Open a document first. Then use Export HTML.")
      return
    }
    exporting = true
    exportButton.disabled = true
    try {
      const result = renderWebMarkdown(markdown)
      const pictures = new Map<string, ExportPicture | null>()
      for (const src of result.pictures) pictures.set(src, await readPicture(src, documentId))
      const title = options.title()
      const bridge = getHostHtmlBridge()
      // Unit 37D: the KaTeX style with its fonts is a separate chunk. It loads
      // only for a page that holds a formula.
      const mathCss = treeHasMath(result.nodes) ? (await import("./web-math-assets")).KATEX_EXPORT_CSS : undefined
      const plan = planExport({ title, nodes: result.nodes, pictures, mode: bridge ? "files" : "inline", mathCss })
      const notices: string[] = []
      if (bridge) {
        const files = plan.files.map((file) => ({ name: file.name, bytes: file.bytes.slice().buffer as ArrayBuffer }))
        const answer = readHostHtmlAnswer(await bridge.exportHtml({ title, html: plan.html, files }))
        const saved = htmlAnswerNotice(answer)
        if (saved) notices.push(saved)
        // A canceled save leaves no file, so the missing list has no use.
        if (answer.ok) {
          const missing = missingNotice(plan.missing)
          if (missing) notices.push(missing)
        }
      } else {
        downloadHtmlFile(exportHtmlFileName(title), plan.html)
        const missing = missingNotice(plan.missing)
        if (missing) notices.push(missing)
      }
      if (notices.length > 0) options.onNotice(notices.join(" "))
    } catch (error) {
      options.onNotice(error instanceof Error && error.message !== "" ? error.message : "x-editor could not export the page.")
    } finally {
      exporting = false
      exportButton.disabled = false
    }
  }

  exportButton.addEventListener("click", () => void exportHtml())

  // A link of the page: a web address opens as the editor opens it (a new
  // tab, or the system browser on desktop), an anchor scrolls the page, and
  // the page never follows any other address.
  page.addEventListener("click", (event) => {
    const anchor = (event.target as Element | null)?.closest("a")
    if (!anchor || !page.contains(anchor)) return
    event.preventDefault()
    const href = anchor.getAttribute("href") ?? ""
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1))
      const target = page.querySelector(`[id="${CSS.escape(id)}"]`)
      target?.scrollIntoView({ block: "start" })
      return
    }
    if (/^(https?:|mailto:)/i.test(href)) window.open(href, "_blank", "noopener,noreferrer")
  })

  return {
    element: root,
    notifyChange: schedule,
    refresh: renderIfShown,
    exportHtml,
    destroy() {
      if (timer !== null) window.clearTimeout(timer)
      stopMode()
      stopPictures()
      releaseAll()
      root.remove()
    },
  }
}
