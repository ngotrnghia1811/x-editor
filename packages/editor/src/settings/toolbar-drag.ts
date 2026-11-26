import {
  type DropPlace,
  TOUCH_HOLD_MS,
  autoscrollStep,
  dropPlace,
  mouseDragStarted,
  stepButton,
  touchHoldCancelled,
} from "./toolbar-drag-logic"

// Unit 38A: the grip drag of one list in Settings, Toolbar. Each row of the
// list has `data-toolbar-row="<id>"` and one grip button with
// `data-toolbar-grip`. The code calls `onMove` with the dragged id, the row
// that it dropped on, and the half of that row. The rules are in
// `toolbar-drag-logic.ts`.

export interface ToolbarDragOptions {
  list: HTMLElement
  // The element that scrolls when the pointer is near its edge.
  scroller: () => HTMLElement | null
  // The ids of the list in order, for the keyboard move.
  order: () => readonly string[]
  onMove: (id: string, target: string, place: DropPlace) => void
  // The keyboard move: the new order of the whole list.
  onReorder: (order: string[], id: string) => void
}

interface DragState {
  pointerId: number
  pointerType: string
  grip: HTMLElement
  id: string
  startX: number
  startY: number
  armed: boolean
  holdTimer: number | null
  lastX: number
  lastY: number
  target: { row: HTMLElement; place: DropPlace } | null
  scrollFrame: number | null
}

function rowOf(list: HTMLElement, element: Element | null): HTMLElement | null {
  const row = element?.closest<HTMLElement>("[data-toolbar-row]") ?? null
  return row !== null && list.contains(row) ? row : null
}

export function attachToolbarDrag(options: ToolbarDragOptions): () => void {
  const { list } = options
  let state: DragState | null = null

  function clearMarks(): void {
    for (const row of list.querySelectorAll<HTMLElement>("[data-drop], [data-dragging]")) {
      delete row.dataset["drop"]
      delete row.dataset["dragging"]
    }
  }

  function stop(): void {
    if (state === null) return
    if (state.holdTimer !== null) window.clearTimeout(state.holdTimer)
    if (state.scrollFrame !== null) window.cancelAnimationFrame(state.scrollFrame)
    try {
      state.grip.releasePointerCapture(state.pointerId)
    } catch {
      // The capture ended with the pointer.
    }
    clearMarks()
    list.dataset["dragging"] = "false"
    state = null
  }

  function arm(): void {
    if (state === null) return
    state.armed = true
    state.holdTimer = null
    list.dataset["dragging"] = "true"
    const row = rowOf(list, state.grip)
    if (row !== null) row.dataset["dragging"] = "true"
    scrollLoop()
  }

  // WHY a frame loop: the pane must keep scrolling while the pointer rests
  // near the edge and sends no move event.
  function scrollLoop(): void {
    if (state === null || !state.armed) return
    const pane = options.scroller()
    if (pane !== null) {
      const rect = pane.getBoundingClientRect()
      const step = autoscrollStep(state.lastY, rect.top, rect.bottom)
      if (step !== 0) {
        pane.scrollTop += step
        markTarget(state.lastX, state.lastY)
      }
    }
    state.scrollFrame = window.requestAnimationFrame(scrollLoop)
  }

  function markTarget(x: number, y: number): void {
    if (state === null) return
    for (const row of list.querySelectorAll<HTMLElement>("[data-drop]")) delete row.dataset["drop"]
    const row = rowOf(list, document.elementFromPoint(x, y))
    if (row === null || row.dataset["toolbarRow"] === state.id) {
      state.target = null
      return
    }
    const rect = row.getBoundingClientRect()
    const place = dropPlace(rect.top, rect.height, y)
    row.dataset["drop"] = place
    state.target = { row, place }
  }

  function onPointerDown(event: PointerEvent): void {
    if (state !== null || event.button > 0) return
    const grip = (event.target as Element | null)?.closest<HTMLElement>("[data-toolbar-grip]") ?? null
    if (grip === null || !list.contains(grip)) return
    const row = rowOf(list, grip)
    const id = row?.dataset["toolbarRow"]
    if (id === undefined) return
    state = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      grip,
      id,
      startX: event.clientX,
      startY: event.clientY,
      armed: false,
      holdTimer: null,
      lastX: event.clientX,
      lastY: event.clientY,
      target: null,
      scrollFrame: null,
    }
    if (event.pointerType === "touch") {
      state.holdTimer = window.setTimeout(arm, TOUCH_HOLD_MS)
    } else {
      try {
        grip.setPointerCapture(event.pointerId)
      } catch {
        // A synthetic pointer has no capture. The window still gets the moves.
      }
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (state === null || event.pointerId !== state.pointerId) return
    state.lastX = event.clientX
    state.lastY = event.clientY
    const deltaX = event.clientX - state.startX
    const deltaY = event.clientY - state.startY
    if (!state.armed) {
      if (state.pointerType === "touch") {
        if (touchHoldCancelled(deltaX, deltaY)) stop()
      } else if (mouseDragStarted(deltaX, deltaY)) {
        arm()
        markTarget(event.clientX, event.clientY)
      }
      return
    }
    event.preventDefault()
    markTarget(event.clientX, event.clientY)
  }

  function onPointerUp(event: PointerEvent): void {
    if (state === null || event.pointerId !== state.pointerId) return
    const drop = state.armed ? state.target : null
    const id = state.id
    stop()
    if (drop !== null) {
      const target = drop.row.dataset["toolbarRow"]
      if (target !== undefined) options.onMove(id, target, drop.place)
    }
  }

  function onPointerCancel(event: PointerEvent): void {
    if (state === null || event.pointerId !== state.pointerId) return
    stop()
  }

  // WHY: once the hold has ended, a touch move must not scroll the pane.
  function onTouchMove(event: TouchEvent): void {
    if (state !== null && state.armed && event.cancelable) event.preventDefault()
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return
    const grip = (event.target as Element | null)?.closest<HTMLElement>("[data-toolbar-grip]") ?? null
    const id = grip === null ? undefined : rowOf(list, grip)?.dataset["toolbarRow"]
    if (id === undefined) return
    event.preventDefault()
    const order = stepButton(options.order(), id, event.key === "ArrowUp" ? -1 : 1)
    options.onReorder(order, id)
  }

  list.addEventListener("pointerdown", onPointerDown)
  list.addEventListener("touchmove", onTouchMove, { passive: false })
  list.addEventListener("keydown", onKeyDown)
  // WHY the window: a drag that leaves the list still ends and still moves.
  window.addEventListener("pointermove", onPointerMove)
  window.addEventListener("pointerup", onPointerUp)
  window.addEventListener("pointercancel", onPointerCancel)

  return () => {
    stop()
    list.removeEventListener("pointerdown", onPointerDown)
    list.removeEventListener("touchmove", onTouchMove)
    list.removeEventListener("keydown", onKeyDown)
    window.removeEventListener("pointermove", onPointerMove)
    window.removeEventListener("pointerup", onPointerUp)
    window.removeEventListener("pointercancel", onPointerCancel)
  }
}
