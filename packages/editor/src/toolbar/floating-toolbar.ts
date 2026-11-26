import { createFileActionButton } from "../file-transfer/file-transfer-controls"
import { type FloatingPrefs, floatingFraction, floatingPlace, floatingVisible } from "./floating-prefs"
import { barItems, createItemButton, setupRovingTabindex, type FocusableControl, type ItemButton } from "./toolbar"
import type { ToolbarContext } from "./toolbar-items"
import { EXPORT_ENTRY_ID, IMPORT_ENTRY_ID } from "./toolbar-layout"
import type { ToolbarPrefs } from "./toolbar-prefs"

// Unit 38A (Q-A 31.4): the floating toolbar. It is off by default and turns
// on in Settings, Toolbar. It has its own list of buttons and its own order
// (`floating-prefs.ts`). A grip moves it, by mouse, pen, or finger. The place
// is a fraction of the window, so a resize keeps the bar inside. Fold turns
// it into a round dot, and Rotate makes it vertical. The model is the
// floating toolbar of x-pdf.
//
// WHY it stops pointer events on itself only: a press on the bar must not
// reach the handlers of the page below. A press elsewhere is not touched.

export interface FloatingToolbar {
  element: HTMLElement
  refresh: () => void
  destroy: () => void
}

export interface FloatingToolbarOptions {
  prefs: ToolbarPrefs
}

// A move of this many pixels turns a press on the dot into a drag.
const DRAG_THRESHOLD = 4
// The step of a key press on the grip, as a fraction of the window.
const KEY_STEP = 0.02
const KEY_STEP_LARGE = 0.1

function controlButton(className: string, label: string, glyph: string): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.className = className
  button.setAttribute("aria-label", label)
  button.title = label
  button.textContent = glyph
  return button
}

export function createFloatingToolbar(context: ToolbarContext, options: FloatingToolbarOptions): FloatingToolbar {
  const root = document.createElement("aside")
  root.className = "x-floating-toolbar"
  root.setAttribute("role", "toolbar")
  root.setAttribute("aria-label", "Floating toolbar")
  root.hidden = true

  const grip = controlButton("x-floating-grip", "Move the floating toolbar", "\u283F")
  grip.title = "Drag to move. Arrow keys move it too."
  const rotate = controlButton("x-floating-control", "Rotate the floating toolbar", "\u21BB")
  rotate.setAttribute("aria-pressed", "false")
  const fold = controlButton("x-floating-control", "Fold the floating toolbar", "\u2212")
  const controlsRow = document.createElement("div")
  controlsRow.className = "x-floating-controls"
  controlsRow.append(grip, rotate, fold)

  const buttonsRow = document.createElement("div")
  buttonsRow.className = "x-floating-buttons"

  const dot = controlButton("x-floating-dot", "Unfold the floating toolbar", "")
  root.append(controlsRow, buttonsRow, dot)

  // One button for each id of the floating list. The bar shows the ones that
  // the prefs name, in the order of the prefs.
  const itemButtons = new Map<string, ItemButton>()
  for (const item of barItems()) itemButtons.set(item.id, createItemButton(item, context, () => refresh()))
  const elements = new Map<string, HTMLElement>()
  for (const [id, button] of itemButtons) elements.set(id, button.element)
  const exportButton = createFileActionButton("export")
  const importButton = createFileActionButton("import")
  exportButton.addEventListener("click", () => context.fileTransfer?.exportDocument())
  importButton.addEventListener("click", () => context.fileTransfer?.chooseImportFile())
  elements.set(EXPORT_ENTRY_ID, exportButton)
  elements.set(IMPORT_ENTRY_ID, importButton)

  const controls: FocusableControl[] = []
  const roving = setupRovingTabindex(root, controls)

  // WHY no buttons while the bar is off: the buttons share the class and the
  // `data-toolbar-id` of the main bar, and a hidden copy would double every
  // lookup by id (a script, a test, a screen reader tool).
  function applyButtons(): void {
    const floating = options.prefs.get().floating
    const ids = floating.enabled ? floatingVisible(floating) : []
    const nodes: HTMLElement[] = []
    controls.length = 0
    for (const id of ids) {
      const element = elements.get(id)
      if (!element) continue
      nodes.push(element)
      const button = itemButtons.get(id)
      if (button) controls.push(button)
    }
    buttonsRow.replaceChildren(...nodes)
    roving.resync()
  }

  function place(): void {
    const { floating } = options.prefs.get()
    if (!floating.enabled) return
    const spot = floatingPlace(floating.x, floating.y, root.offsetWidth, root.offsetHeight, window.innerWidth, window.innerHeight)
    root.style.left = `${spot.left}px`
    root.style.top = `${spot.top}px`
  }

  let lastLayout = ""
  function applyPrefs(): void {
    const { floating } = options.prefs.get()
    root.hidden = !floating.enabled
    root.dataset.folded = String(floating.folded)
    root.dataset.vertical = String(floating.vertical)
    rotate.setAttribute("aria-pressed", String(floating.vertical))
    const layout = JSON.stringify([floating.enabled, floating.buttons, floating.order])
    if (layout !== lastLayout) {
      lastLayout = layout
      applyButtons()
    }
    refresh()
    place()
  }

  function refresh(): void {
    if (root.hidden) return
    for (const button of itemButtons.values()) button.refresh()
    roving.resync()
  }

  function save(change: Partial<FloatingPrefs>): void {
    options.prefs.setFloating({ ...options.prefs.get().floating, ...change })
  }

  rotate.addEventListener("click", () => save({ vertical: !options.prefs.get().floating.vertical }))
  fold.addEventListener("click", () => save({ folded: true }))

  // A drag by pointer events. WHY pointer capture: the pointer can leave the
  // small grip while a finger or a mouse moves fast, and the move events must
  // keep coming. `touch-action: none` on the grip (CSS) keeps the page from
  // scrolling under a finger.
  let drag: { id: number; startX: number; startY: number; left: number; top: number; moved: boolean; source: HTMLElement } | null = null
  // The time when a drag of the dot ended. WHY a time and not a flag: the
  // click that follows the drag must not unfold the bar, and a browser may
  // send no click at all, which would leave a flag set.
  let dragEndedAt = -Infinity

  function startDrag(event: PointerEvent, source: HTMLElement): void {
    if (event.button !== 0 && event.pointerType === "mouse") return
    const rect = root.getBoundingClientRect()
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, moved: false, source }
    source.setPointerCapture?.(event.pointerId)
  }

  function moveDrag(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    drag.moved = true
    const width = root.offsetWidth
    const height = root.offsetHeight
    const x = floatingFraction(drag.left + dx, width, window.innerWidth)
    const y = floatingFraction(drag.top + dy, height, window.innerHeight)
    const spot = floatingPlace(x, y, width, height, window.innerWidth, window.innerHeight)
    root.style.left = `${spot.left}px`
    root.style.top = `${spot.top}px`
    root.dataset.dragging = "true"
  }

  function endDrag(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id) return
    const finished = drag
    drag = null
    delete root.dataset.dragging
    finished.source.releasePointerCapture?.(event.pointerId)
    if (!finished.moved) return
    if (finished.source === dot) dragEndedAt = performance.now()
    const rect = root.getBoundingClientRect()
    save({ x: floatingFraction(rect.left, root.offsetWidth, window.innerWidth), y: floatingFraction(rect.top, root.offsetHeight, window.innerHeight) })
  }

  for (const handle of [grip, dot]) {
    handle.addEventListener("pointerdown", (event) => startDrag(event, handle))
    handle.addEventListener("pointermove", moveDrag)
    handle.addEventListener("pointerup", endDrag)
    handle.addEventListener("pointercancel", endDrag)
  }
  // A drag that ends on the dot must not unfold the bar.
  dot.addEventListener("click", () => {
    if (performance.now() - dragEndedAt < 400) return
    save({ folded: false })
  })

  // The keys of the grip move the bar by a small step, so the bar is not
  // only for a pointer.
  grip.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP
    const { floating } = options.prefs.get()
    const clamp = (value: number): number => Math.min(1, Math.max(0, value))
    if (event.key === "ArrowLeft") save({ x: clamp(floating.x - step) })
    else if (event.key === "ArrowRight") save({ x: clamp(floating.x + step) })
    else if (event.key === "ArrowUp") save({ y: clamp(floating.y - step) })
    else if (event.key === "ArrowDown") save({ y: clamp(floating.y + step) })
    else return
    event.preventDefault()
  })

  // Pointer input on the bar stays on the bar.
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "wheel"] as const) {
    root.addEventListener(type, (event) => event.stopPropagation())
  }

  const unsubscribe = options.prefs.subscribe(applyPrefs)
  const onResize = (): void => place()
  window.addEventListener("resize", onResize)
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => place())
  observer?.observe(root)

  document.body.appendChild(root)
  applyPrefs()

  return {
    element: root,
    refresh,
    destroy() {
      unsubscribe()
      window.removeEventListener("resize", onResize)
      observer?.disconnect()
      root.remove()
    },
  }
}
