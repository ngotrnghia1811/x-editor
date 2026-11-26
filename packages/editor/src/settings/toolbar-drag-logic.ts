// Unit 38A: the rules of the grip drag in Settings, Toolbar. The code has no
// DOM, so `tests/toolbar-drag-logic.test.ts` runs it under plain Node.
// `toolbar-drag.ts` reads the pointer and applies these rules. The model is
// `toolbar-drag.ts` of x-pdf: a mouse drags after a few pixels, a finger
// holds first, and the pane scrolls near its edge.

// A mouse or a pen starts a drag when the pointer moves this far.
export const MOUSE_DRAG_DISTANCE = 6
// A finger must stay this long on the grip. WHY: a finger that moves at once
// wants to scroll the pane.
export const TOUCH_HOLD_MS = 500
// A finger that moves this far before the hold ends cancels the drag.
export const TOUCH_CANCEL_DISTANCE = 8
// The pane scrolls when the pointer is this close to its top or bottom edge.
export const AUTOSCROLL_EDGE = 36
export const AUTOSCROLL_MAX_STEP = 14

export type DropPlace = "before" | "after"

// The half of a row that the pointer is in.
export function dropPlace(rowTop: number, rowHeight: number, pointerY: number): DropPlace {
  return pointerY < rowTop + rowHeight / 2 ? "before" : "after"
}

// True when a mouse or pen pointer has moved far enough to start a drag.
export function mouseDragStarted(deltaX: number, deltaY: number): boolean {
  return Math.hypot(deltaX, deltaY) > MOUSE_DRAG_DISTANCE
}

// True when a finger has moved too far before the hold ended.
export function touchHoldCancelled(deltaX: number, deltaY: number): boolean {
  return Math.hypot(deltaX, deltaY) > TOUCH_CANCEL_DISTANCE
}

// The scroll step in pixels for the pointer position. Negative scrolls up.
// The step grows as the pointer gets closer to the edge.
export function autoscrollStep(pointerY: number, paneTop: number, paneBottom: number): number {
  if (pointerY < paneTop + AUTOSCROLL_EDGE) {
    const depth = Math.min(AUTOSCROLL_EDGE, paneTop + AUTOSCROLL_EDGE - pointerY)
    return -Math.max(1, Math.round((depth / AUTOSCROLL_EDGE) * AUTOSCROLL_MAX_STEP))
  }
  if (pointerY > paneBottom - AUTOSCROLL_EDGE) {
    const depth = Math.min(AUTOSCROLL_EDGE, pointerY - (paneBottom - AUTOSCROLL_EDGE))
    return Math.max(1, Math.round((depth / AUTOSCROLL_EDGE) * AUTOSCROLL_MAX_STEP))
  }
  return 0
}

// The order after a one-place move with the keyboard. The first button
// cannot move up and the last cannot move down.
export function stepButton(order: readonly string[], id: string, delta: -1 | 1): string[] {
  const index = order.indexOf(id)
  const target = index + delta
  if (index < 0 || target < 0 || target >= order.length) return [...order]
  const next = [...order]
  const [moved] = next.splice(index, 1)
  if (moved === undefined) return [...order]
  next.splice(target, 0, moved)
  return next
}
