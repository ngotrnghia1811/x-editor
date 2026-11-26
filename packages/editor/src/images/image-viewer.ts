// Unit 36B (Q-A 24.6): the full-screen view of a picture. A double click on
// the picture, or the button "Full screen", opens it large over the page. Esc
// or a click closes it. It works on the desktop app, in a browser, and on the
// iPad (a tap on the button).

export interface ViewerOptions {
  // The address that the picture loads (`image-display.ts`).
  url: string
  alt: string
  caption: string
}

let openViewer: (() => void) | null = null

// Opens the view and returns the function that closes it. A second call closes
// the first view.
export function openImageViewer(options: ViewerOptions): () => void {
  openViewer?.()
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null

  const overlay = document.createElement("div")
  overlay.className = "x-image-viewer"
  overlay.setAttribute("role", "dialog")
  overlay.setAttribute("aria-modal", "true")
  overlay.setAttribute("aria-label", options.alt === "" ? "Picture" : options.alt)
  overlay.tabIndex = -1

  const picture = document.createElement("img")
  picture.className = "x-image-viewer-picture"
  picture.src = options.url
  picture.alt = options.alt
  picture.draggable = false

  const close = document.createElement("button")
  close.type = "button"
  close.className = "x-image-viewer-close"
  close.textContent = "Close"
  close.setAttribute("aria-label", "Close the full-screen view")

  overlay.append(picture)
  if (options.caption !== "") {
    const caption = document.createElement("div")
    caption.className = "x-image-viewer-caption"
    caption.textContent = options.caption
    overlay.append(caption)
  }
  overlay.append(close)

  let closed = false
  const finish = (): void => {
    if (closed) return
    closed = true
    document.removeEventListener("keydown", onKey, true)
    overlay.remove()
    if (openViewer === finish) openViewer = null
    previous?.focus({ preventScroll: true })
  }
  // WHY the capture phase and stopPropagation: Esc must close only the view.
  // The editor and the app must not see it (Esc also closes a dialog or leaves
  // the title field).
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    finish()
  }
  overlay.addEventListener("click", () => finish())
  document.addEventListener("keydown", onKey, true)
  document.body.append(overlay)
  openViewer = finish
  overlay.focus({ preventScroll: true })
  return finish
}
