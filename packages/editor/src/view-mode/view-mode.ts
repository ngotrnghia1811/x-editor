import { CYCLE_VIEW_MODE_SHORTCUT } from "../editor/shortcuts"
import { formatShortcut, isMacPlatform } from "../palette/palette-logic"
import { handleRovingKeydown } from "../toolbar/roving-keys"
import {
  OLD_SOURCE_PANE_STORAGE_KEY,
  parseStoredViewMode,
  nextViewMode,
  VIEW_MODE_GLYPHS,
  VIEW_MODE_LABELS,
  VIEW_MODE_STORAGE_KEY,
  VIEW_MODES,
  type ViewMode,
} from "./view-mode-logic"

// Unit 28B: the one view mode of the page. `main.ts` creates it once. The
// open document session shows its source and its editor by the mode, and
// puts the switch at the right end of its toolbar.
export interface ViewModeController {
  get(): ViewMode
  set(mode: ViewMode, how?: { focus?: boolean }): void
  // The key: Editor, Source, Side by side, Web, then Editor again.
  cycle(): void
  // Calls `listener` after each change of the mode.
  subscribe(listener: (mode: ViewMode, how: { focus: boolean }) => void): () => void
  // Unit 32B: calls `listener` with the old and the new mode before the page
  // shows the new mode, so a listener can read the caret and the scroll
  // position of the old mode.
  subscribeBefore(listener: (from: ViewMode, to: ViewMode) => void): () => void
  // The four-part switch. The session moves it into its toolbar.
  readonly switchElement: HTMLElement
}

// A browser in private mode can throw on `localStorage` access. Blocked
// storage only means the default mode, Editor.
function readStored(): ViewMode {
  try {
    const storage = window.localStorage
    return parseStoredViewMode(storage.getItem(VIEW_MODE_STORAGE_KEY), storage.getItem(OLD_SOURCE_PANE_STORAGE_KEY))
  } catch {
    return "editor"
  }
}

// The key of the machine. Pane 0 of the split view keeps it current, so the
// Single layout shows the mode of pane 0 as before.
export function writeStoredViewMode(mode: ViewMode): void {
  writeStored(mode)
}

// The mode that the machine keeps for the Single layout.
export function readStoredViewMode(): ViewMode {
  return readStored()
}

function writeStored(mode: ViewMode): void {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
    // The old pane key has no use after the first start with the modes.
    window.localStorage.removeItem(OLD_SOURCE_PANE_STORAGE_KEY)
  } catch {
    // See `readStored` above.
  }
}

// Unit 38C: each pane of the split view has its own controller. Pane 0 and
// the Single layout use the stored mode of the machine, as before. A pane
// that starts with an `initial` mode reports each change to `persist`, and
// does not write the key of the machine (`persist` decides).
export interface ViewModeOptions {
  initial?: ViewMode
  persist?: (mode: ViewMode) => void
}

// `root` gets `data-view-mode`, which `view-mode.css` reads.
export function createViewMode(root: HTMLElement, options: ViewModeOptions = {}): ViewModeController {
  const listeners = new Set<(mode: ViewMode, how: { focus: boolean }) => void>()
  const beforeListeners = new Set<(from: ViewMode, to: ViewMode) => void>()
  let mode = options.initial ?? readStored()

  // A radio group: one Tab stop, the arrow keys move and choose, the same
  // keys as the toolbar (`toolbar/roving-keys.ts`). WHY radios and not
  // pressed buttons: exactly one mode is on at a time.
  const group = document.createElement("div")
  group.className = "x-view-switch"
  group.setAttribute("role", "radiogroup")
  group.setAttribute("aria-label", "View mode")

  const radios = VIEW_MODES.map((value) => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "x-view-switch-option"
    button.dataset["mode"] = value
    button.setAttribute("role", "radio")
    button.textContent = VIEW_MODE_GLYPHS[value]
    button.setAttribute("aria-label", VIEW_MODE_LABELS[value])
    button.title = `${VIEW_MODE_LABELS[value]} (next mode: ${formatShortcut(CYCLE_VIEW_MODE_SHORTCUT, isMacPlatform(navigator.platform))})`
    button.addEventListener("click", (event) => {
      // A pointer click puts the focus into the text of the new mode. A
      // key press on the switch keeps the focus on the switch.
      set(value, { focus: event.detail > 0 })
    })
    return { element: button, value, isDisabled: () => false }
  })
  group.append(...radios.map((radio) => radio.element))

  group.addEventListener("keydown", (event) => {
    const moved = handleRovingKeydown(event, radios)
    const next = radios.find((radio) => radio === moved)
    if (!next) return
    set(next.value, { focus: false })
    next.element.focus()
  })

  function paint(): void {
    root.dataset["viewMode"] = mode
    for (const radio of radios) {
      const checked = radio.value === mode
      radio.element.setAttribute("aria-checked", String(checked))
      radio.element.tabIndex = checked ? 0 : -1
      radio.element.classList.toggle("is-active", checked)
    }
  }

  function set(next: ViewMode, how: { focus?: boolean } = {}): void {
    const focus = how.focus ?? true
    if (next === mode) {
      for (const listener of listeners) listener(mode, { focus })
      return
    }
    for (const listener of beforeListeners) listener(mode, next)
    mode = next
    if (options.persist) options.persist(mode)
    else writeStored(mode)
    paint()
    for (const listener of listeners) listener(mode, { focus })
  }

  paint()

  return {
    get: () => mode,
    set,
    cycle: () => set(nextViewMode(mode)),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    subscribeBefore(listener) {
      beforeListeners.add(listener)
      return () => beforeListeners.delete(listener)
    },
    switchElement: group,
  }
}
