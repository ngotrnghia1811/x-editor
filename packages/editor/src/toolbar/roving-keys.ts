// The keyboard half of the toolbar's roving tabindex (`toolbar.ts`). This
// module holds no DOM code, so `tests/roving-keys.test.ts` runs it under
// plain Node with plain objects in place of elements and events.

export interface RovingKeyEvent {
  readonly key: string
  readonly target: unknown
  preventDefault(): void
}

export interface RovingControl<E> {
  readonly element: E
  isDisabled(): boolean
}

const ROVING_KEYS = new Set(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"])

function nextIndex(key: string, currentIndex: number, count: number): number {
  if (key === "Home") return 0
  if (key === "End") return count - 1
  if (key === "ArrowRight" || key === "ArrowDown") return (currentIndex + 1) % count
  return (currentIndex - 1 + count) % count
}

// Returns the control that must take focus next, or `null` when this key
// press is not a toolbar move. It calls `preventDefault()` only when it
// returns a control.
//
// WHY the early return for a target that is not a managed control: the
// toolbar element also holds the connection panel and the file transfer
// buttons. Arrow keys inside the hub address field must move the text
// cursor. Before this check, ArrowRight in that field moved focus to Undo.
export function handleRovingKeydown<E>(event: RovingKeyEvent, controls: readonly RovingControl<E>[]): RovingControl<E> | null {
  if (!ROVING_KEYS.has(event.key)) return null
  const enabled = controls.filter((control) => !control.isDisabled())
  const currentIndex = enabled.findIndex((control) => control.element === event.target)
  if (currentIndex < 0) return null
  const next = enabled[nextIndex(event.key, currentIndex, enabled.length)]
  if (!next) return null
  event.preventDefault()
  return next
}
