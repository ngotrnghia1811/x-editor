import { LINE_NUMBERS_STORAGE_KEY, parseStoredLineNumbers } from "./line-numbers-logic"

// The one "Line numbers" toggle for the whole page. `main.ts` creates it
// once. The document gutter (`block-gutter.ts`) and the Markdown source
// subscribe to it. The toolbar button and the command palette call
// `toggle`.
export interface LineNumbersToggle {
  isOn(): boolean
  toggle(): void
  setOn(on: boolean): void
  // Calls `listener` after each change of the state.
  subscribe(listener: (on: boolean) => void): () => void
}

// The class on `<html>` that the CSS of the document gutter and of the
// code block numbers reads.
export const LINE_NUMBERS_CLASS = "x-line-numbers"

// The parts of `localStorage` and of `<html>` this module uses, so
// `tests/line-numbers-toggle.test.ts` can pass plain objects.
export interface LineNumbersToggleOptions {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">
  root: { classList: { toggle(name: string, force: boolean): unknown } }
}

// A browser in private mode can throw on `localStorage` access. The same
// rule as the collapsed sidebar: blocked storage only means the default, off.
function readStored(options: LineNumbersToggleOptions): boolean {
  try {
    return parseStoredLineNumbers(options.storage().getItem(LINE_NUMBERS_STORAGE_KEY))
  } catch {
    return false
  }
}

function writeStored(options: LineNumbersToggleOptions, on: boolean): void {
  try {
    if (on) options.storage().setItem(LINE_NUMBERS_STORAGE_KEY, "1")
    else options.storage().removeItem(LINE_NUMBERS_STORAGE_KEY)
  } catch {
    // See `readStored` above.
  }
}

export function createLineNumbersToggle(
  options: LineNumbersToggleOptions = { storage: () => window.localStorage, root: document.documentElement }
): LineNumbersToggle {
  const listeners = new Set<(on: boolean) => void>()
  let on = readStored(options)
  options.root.classList.toggle(LINE_NUMBERS_CLASS, on)

  function apply(next: boolean): void {
    on = next
    options.root.classList.toggle(LINE_NUMBERS_CLASS, on)
    writeStored(options, on)
    for (const listener of listeners) listener(on)
  }

  return {
    isOn: () => on,
    toggle: () => apply(!on),
    setOn: apply,
    subscribe(listener: (next: boolean) => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
