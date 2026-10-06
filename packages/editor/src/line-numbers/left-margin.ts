import { LEFT_MARGIN_STORAGE_KEY, parseStoredLeftMargin, type LeftMargin } from "./line-numbers-logic"

// Unit 27A: the one "Left margin" setting for the whole page, a view option
// of this machine like the line numbers. `main.ts` creates it once. The
// Theme section of Settings, the command palette, and each document
// session (the place of the block handle) read it.
export interface LeftMarginSetting {
  get(): LeftMargin
  set(margin: LeftMargin): void
  // Calls `listener` after each change of the value.
  subscribe(listener: (margin: LeftMargin) => void): () => void
}

// The class on `<html>` that `line-numbers.css` reads for the Minimal margin.
export const MINIMAL_MARGIN_CLASS = "x-margin-minimal"

// The parts of `localStorage` and of `<html>` this module uses, so
// `tests/left-margin.test.ts` can pass plain objects.
export interface LeftMarginOptions {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">
  root: { classList: { toggle(name: string, force: boolean): unknown } }
}

// The same rule as the line numbers: blocked storage only means the
// default, Normal.
function readStored(options: LeftMarginOptions): LeftMargin {
  try {
    return parseStoredLeftMargin(options.storage().getItem(LEFT_MARGIN_STORAGE_KEY))
  } catch {
    return "normal"
  }
}

function writeStored(options: LeftMarginOptions, margin: LeftMargin): void {
  try {
    if (margin === "minimal") options.storage().setItem(LEFT_MARGIN_STORAGE_KEY, "minimal")
    else options.storage().removeItem(LEFT_MARGIN_STORAGE_KEY)
  } catch {
    // See `readStored` above.
  }
}

export function createLeftMarginSetting(
  options: LeftMarginOptions = { storage: () => window.localStorage, root: document.documentElement }
): LeftMarginSetting {
  const listeners = new Set<(margin: LeftMargin) => void>()
  let margin = readStored(options)
  options.root.classList.toggle(MINIMAL_MARGIN_CLASS, margin === "minimal")

  return {
    get: () => margin,
    set(next: LeftMargin): void {
      if (next === margin) return
      margin = next
      options.root.classList.toggle(MINIMAL_MARGIN_CLASS, margin === "minimal")
      writeStored(options, margin)
      for (const listener of listeners) listener(margin)
    },
    subscribe(listener: (next: LeftMargin) => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
