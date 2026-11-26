// Unit 38A: the saved state of the floating toolbar, and the maths of its
// place. The code has no DOM, so `tests/floating-prefs.test.ts` runs it under
// plain Node. The model is the floating toolbar of x-pdf.
import { DEFAULT_ORDER, SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID, isBarId } from "./toolbar-layout"

// The floating toolbar holds each button of the bar except the view switch
// and the split layout button. WHY: both are page controls that sit at the
// right end of the bar (unit 38C: the view switch of a pane, and the layout of
// all panes), so they do not stand in the bubble of a selection.
const NOT_FLOATING: readonly string[] = [VIEW_SWITCH_ENTRY_ID, SPLIT_LAYOUT_ENTRY_ID]
export const FLOATING_IDS: readonly string[] = DEFAULT_ORDER.filter((id) => !NOT_FLOATING.includes(id))

// The buttons that show on the floating toolbar when the user turns it on.
export const DEFAULT_FLOATING_BUTTONS: readonly string[] = ["bold", "italic", "highlight", "color", "size", "link", "heading"]

// The distance in pixels between the floating toolbar and the window edge.
export const FLOATING_MARGIN = 8

export interface FloatingPrefs {
  enabled: boolean
  // The ids that show, in the order of `order`.
  buttons: string[]
  // Every id of FLOATING_IDS once. The order of the list in Settings.
  order: string[]
  // The place of the top left corner as a fraction of the free room, 0 to 1.
  x: number
  y: number
  vertical: boolean
  folded: boolean
}

export function defaultFloatingOrder(): string[] {
  return [...DEFAULT_FLOATING_BUTTONS, ...FLOATING_IDS.filter((id) => !DEFAULT_FLOATING_BUTTONS.includes(id))]
}

export function defaultFloatingPrefs(): FloatingPrefs {
  return {
    enabled: false,
    buttons: [...DEFAULT_FLOATING_BUTTONS],
    order: defaultFloatingOrder(),
    x: 0.5,
    y: 0.2,
    vertical: false,
    folded: false,
  }
}

function isFloatingId(value: unknown): value is string {
  return isBarId(value) && !NOT_FLOATING.includes(value)
}

function ids(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of raw) {
    if (!isFloatingId(value) || seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

function fraction(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.min(1, Math.max(0, value))
}

// The saved prefs. Anything that is not an object gives the default prefs.
// The order keeps each known id once, then appends each id that it lacks, so
// a button that a later version adds still shows in Settings. The shown list
// keeps only ids of the order.
export function parseFloatingPrefs(raw: unknown): FloatingPrefs {
  const base = defaultFloatingPrefs()
  if (typeof raw !== "object" || raw === null) return base
  const source = raw as Record<string, unknown>
  const order = ids(source.order)
  for (const id of defaultFloatingOrder()) if (!order.includes(id)) order.push(id)
  const buttons = Array.isArray(source.buttons) ? ids(source.buttons) : base.buttons
  const shown = new Set(buttons)
  return {
    enabled: source.enabled === true,
    buttons: order.filter((id) => shown.has(id)),
    order,
    x: fraction(source.x, base.x),
    y: fraction(source.y, base.y),
    vertical: source.vertical === true,
    folded: source.folded === true,
  }
}

// The buttons that show on the floating toolbar, in order.
export function floatingVisible(prefs: FloatingPrefs): string[] {
  const shown = new Set(prefs.buttons)
  return prefs.order.filter((id) => shown.has(id))
}

// Shows or hides one button. The order stays as it is.
export function withFloatingButton(prefs: FloatingPrefs, id: string, show: boolean): FloatingPrefs {
  if (!isFloatingId(id)) return prefs
  const shown = new Set(prefs.buttons)
  if (show) shown.add(id)
  else shown.delete(id)
  return { ...prefs, buttons: prefs.order.filter((entry) => shown.has(entry)) }
}

// The top left corner in pixels from the fractions and the sizes. The bar
// stays inside the window with the margin on each side. A window smaller than
// the bar pins the bar to the top left.
export function floatingPlace(x: number, y: number, width: number, height: number, viewWidth: number, viewHeight: number): { left: number; top: number } {
  return {
    left: FLOATING_MARGIN + Math.max(0, viewWidth - width - FLOATING_MARGIN * 2) * fraction(x, 0.5),
    top: FLOATING_MARGIN + Math.max(0, viewHeight - height - FLOATING_MARGIN * 2) * fraction(y, 0.2),
  }
}

// The reverse of floatingPlace for one axis: the fraction of a pixel place.
export function floatingFraction(position: number, size: number, view: number): number {
  const room = Math.max(1, view - size - FLOATING_MARGIN * 2)
  return Math.min(1, Math.max(0, (position - FLOATING_MARGIN) / room))
}
