import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  maxSidebarWidth,
  MIN_SIDEBAR_WIDTH,
  parseStoredWidth,
  SIDEBAR_WIDTH_STORAGE_KEY,
  widthAfterKey,
} from "./sidebar-width"

export interface SidebarResizer {
  element: HTMLElement
  getWidth(): number
  destroy(): void
}

// A browser in private mode can throw on `localStorage` access. The width
// is a visual convenience, so a blocked storage API only means the default
// width, never a crash. The same rule as the collapsed state in
// `sidebar.ts`.
function readStoredWidth(): string | null {
  try {
    return window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeStoredWidth(width: number | null): void {
  try {
    if (width === null) window.localStorage.removeItem(SIDEBAR_WIDTH_STORAGE_KEY)
    else window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width))
  } catch {
    // See `readStoredWidth` above.
  }
}

// Round 22, resizable sidebar. A drag handle on the right edge of
// `sidebar`, in the WAI-ARIA window splitter pattern:
// - `role="separator"` with `aria-valuenow`, `aria-valuemin`, and
//   `aria-valuemax` in pixels, and `aria-controls` for the sidebar.
// - Tab reaches it. ArrowLeft and ArrowRight change the width by 16px, 64px
//   with Shift. Home and End go to the minimum and the maximum.
// - A drag with the mouse, the pen, or a finger changes the width.
// - A double click puts the default width back.
// The width lives in the `--x-sidebar-width` custom property of `sidebar`.
// WHY a custom property and not `style.width`: an inline width outranks
// the `.x-sidebar.is-collapsed` rule, so the sidebar could not collapse.
// `localStorage` keeps the width across a reload.
export function createSidebarResizer(sidebar: HTMLElement): SidebarResizer {
  const element = document.createElement("div")
  element.className = "x-sidebar-resizer"
  element.tabIndex = 0
  element.setAttribute("role", "separator")
  element.setAttribute("aria-orientation", "vertical")
  element.setAttribute("aria-label", "Resize the sidebar")
  element.setAttribute("aria-valuemin", String(MIN_SIDEBAR_WIDTH))
  if (!sidebar.id) sidebar.id = "sidebar-root"
  element.setAttribute("aria-controls", sidebar.id)
  element.title = "Drag to resize the sidebar. Double-click for the default width."

  let width = parseStoredWidth(readStoredWidth(), window.innerWidth)

  function apply(next: number): void {
    width = next
    sidebar.style.setProperty("--x-sidebar-width", `${width}px`)
    element.setAttribute("aria-valuenow", String(width))
    element.setAttribute("aria-valuemax", String(maxSidebarWidth(window.innerWidth)))
    element.setAttribute("aria-valuetext", `${width} pixels`)
  }

  apply(width)

  element.addEventListener("keydown", (event) => {
    const next = widthAfterKey(event.key, event.shiftKey, width, window.innerWidth)
    if (next === null) return
    event.preventDefault()
    apply(next)
    writeStoredWidth(width)
  })

  let drag: { pointerId: number; startX: number; startWidth: number } | null = null

  element.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }
    element.setPointerCapture(event.pointerId)
    element.classList.add("is-dragging")
    document.body.classList.add("x-sidebar-resizing")
  })

  element.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    apply(clampSidebarWidth(drag.startWidth + (event.clientX - drag.startX), window.innerWidth))
  })

  function endDrag(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    drag = null
    element.classList.remove("is-dragging")
    document.body.classList.remove("x-sidebar-resizing")
    if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
    writeStoredWidth(width)
  }

  element.addEventListener("pointerup", endDrag)
  element.addEventListener("pointercancel", endDrag)

  element.addEventListener("dblclick", () => {
    apply(clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH, window.innerWidth))
    writeStoredWidth(null)
  })

  // A narrower window lowers the maximum. The saved width stays, so the
  // sidebar grows back when the window grows again.
  function onResize(): void {
    const saved = parseStoredWidth(readStoredWidth(), window.innerWidth)
    apply(saved)
  }
  window.addEventListener("resize", onResize)

  return {
    element,
    getWidth: () => width,
    destroy(): void {
      window.removeEventListener("resize", onResize)
      element.remove()
    },
  }
}
