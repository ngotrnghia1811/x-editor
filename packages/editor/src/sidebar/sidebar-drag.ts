import { DRAG_HOLD_MS, pressStep, type PressState } from "./sidebar-drop"

// Unit 38B: the drag of a document row or a section header by pointer events
// (Q-A 31.7). The rules of the start are in `sidebar-drop.ts` (`pressStep`).
// This module owns the DOM: the listeners, the ghost under the pointer, and
// the click after a drop. `sidebar.ts` finds the target and runs the drop.
//
// - A drag ends with a lift (drop), a cancel of the pointer, or Escape (no
//   drop).
// - WHY the click after a drop is eaten: the lift over the title button of a
//   row would open that document, and over a header it would fold it.
// - WHY `touchmove` gets `preventDefault` once the hold armed the drag: else
//   the finger scrolls the list in place of a move of the row.

export interface DragSource {
  kind: "row" | "section"
  // The document id of a row, or the key of a section.
  id: string
  element: HTMLElement
  // The text of the ghost.
  label: string
}

export interface PointerDragHandlers {
  // The source for a press on `target`, or null for no drag (a button, a
  // field, a section that does not move).
  sourceOf(target: Element): DragSource | null
  // False while a rename runs.
  allowed(): boolean
  onStart(source: DragSource): void
  onMove(source: DragSource, x: number, y: number): void
  onDrop(source: DragSource, x: number, y: number): void
  // After each drag that started, with or without a drop.
  onEnd(source: DragSource): void
}

const EAT_CLICK_MS = 400

interface Gesture {
  source: DragSource
  pointerId: number
  pointerType: string
  startX: number
  startY: number
  state: PressState
  dragging: boolean
  timer: number | null
  ghost: HTMLElement | null
}

export function bindPointerDrag(root: HTMLElement, handlers: PointerDragHandlers): () => void {
  let gesture: Gesture | null = null

  function placeGhost(ghost: HTMLElement, x: number, y: number): void {
    ghost.style.transform = `translate(${Math.round(x + 12)}px, ${Math.round(y + 8)}px)`
  }

  // WHY only a pointer click: a click by the keyboard (Enter or Space on a
  // button) has `detail` 0. It comes from a new action of the user, and the
  // drop must not eat it. A new press ends the wait too.
  function eatNextClick(): void {
    const stop = (): void => {
      window.removeEventListener("click", eat, true)
      window.removeEventListener("pointerdown", stop, true)
    }
    const eat = (event: MouseEvent): void => {
      stop()
      if (event.detail === 0) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener("click", eat, true)
    window.addEventListener("pointerdown", stop, true)
    window.setTimeout(stop, EAT_CLICK_MS)
  }

  function finish(drop: { x: number; y: number } | null): void {
    const done = gesture
    if (!done) return
    gesture = null
    if (done.timer !== null) window.clearTimeout(done.timer)
    window.removeEventListener("pointermove", onPointerMove, true)
    window.removeEventListener("pointerup", onPointerUp, true)
    window.removeEventListener("pointercancel", onPointerCancel, true)
    window.removeEventListener("keydown", onKeyDown, true)
    done.source.element.classList.remove("is-drag-armed")
    if (!done.dragging) return
    done.ghost?.remove()
    root.classList.remove("is-pointer-dragging")
    if (drop) {
      eatNextClick()
      handlers.onDrop(done.source, drop.x, drop.y)
    }
    handlers.onEnd(done.source)
  }

  function begin(active: Gesture, x: number, y: number): void {
    active.dragging = true
    if (active.timer !== null) window.clearTimeout(active.timer)
    active.timer = null
    window.getSelection()?.removeAllRanges()
    const ghost = document.createElement("div")
    ghost.className = "x-sidebar-drag-ghost"
    ghost.setAttribute("aria-hidden", "true")
    ghost.textContent = active.source.label
    document.body.append(ghost)
    placeGhost(ghost, x, y)
    active.ghost = ghost
    root.classList.add("is-pointer-dragging")
    handlers.onStart(active.source)
  }

  function onPointerMove(event: PointerEvent): void {
    const active = gesture
    if (!active || event.pointerId !== active.pointerId) return
    if (!active.dragging) {
      const distance = Math.hypot(event.clientX - active.startX, event.clientY - active.startY)
      const step = pressStep(active.pointerType, active.state, distance)
      if (step === "cancel") {
        finish(null)
        return
      }
      if (step === "wait") return
      begin(active, event.clientX, event.clientY)
    }
    event.preventDefault()
    if (active.ghost) placeGhost(active.ghost, event.clientX, event.clientY)
    handlers.onMove(active.source, event.clientX, event.clientY)
  }

  function onPointerUp(event: PointerEvent): void {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    finish(gesture.dragging ? { x: event.clientX, y: event.clientY } : null)
  }

  function onPointerCancel(event: PointerEvent): void {
    if (!gesture || event.pointerId !== gesture.pointerId) return
    finish(null)
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !gesture?.dragging) return
    event.preventDefault()
    event.stopPropagation()
    finish(null)
  }

  function onPointerDown(event: PointerEvent): void {
    if (!event.isPrimary || gesture !== null) return
    if (event.pointerType === "mouse" && event.button !== 0) return
    if (!handlers.allowed() || !(event.target instanceof Element)) return
    const source = handlers.sourceOf(event.target)
    if (!source) return
    const active: Gesture = {
      source,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      state: event.pointerType === "mouse" ? "armed" : "pressed",
      dragging: false,
      timer: null,
      ghost: null,
    }
    if (event.pointerType !== "mouse") {
      active.timer = window.setTimeout(() => {
        active.timer = null
        active.state = "armed"
        source.element.classList.add("is-drag-armed")
      }, DRAG_HOLD_MS)
    }
    gesture = active
    window.addEventListener("pointermove", onPointerMove, true)
    window.addEventListener("pointerup", onPointerUp, true)
    window.addEventListener("pointercancel", onPointerCancel, true)
    window.addEventListener("keydown", onKeyDown, true)
  }

  function onTouchMove(event: TouchEvent): void {
    if (gesture && (gesture.state === "armed" || gesture.dragging) && gesture.pointerType !== "mouse") event.preventDefault()
  }

  root.addEventListener("pointerdown", onPointerDown)
  root.addEventListener("touchmove", onTouchMove, { passive: false })
  return () => {
    finish(null)
    root.removeEventListener("pointerdown", onPointerDown)
    root.removeEventListener("touchmove", onTouchMove)
  }
}
