// Unit 38A: the toolbar settings of this device. The order, the hidden set,
// and the floating toolbar live in localStorage under three keys. WHY per
// device: an iPad and a Mac need different bars, like the page setup and the
// view mode (`x-editor.page-setup`, `x-editor.view-mode`).
import { type FloatingPrefs, defaultFloatingPrefs, parseFloatingPrefs } from "./floating-prefs"
import { DEFAULT_ORDER, parseHiddenButtons, parseToolbarOrder } from "./toolbar-layout"

export const TOOLBAR_ORDER_STORAGE_KEY = "x-editor.toolbar-order"
export const TOOLBAR_HIDDEN_STORAGE_KEY = "x-editor.toolbar-hidden"
export const TOOLBAR_FLOATING_STORAGE_KEY = "x-editor.toolbar-floating"

export interface ToolbarPrefsStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface ToolbarPrefsState {
  order: string[]
  hidden: string[]
  floating: FloatingPrefs
}

export interface ToolbarPrefs {
  get(): ToolbarPrefsState
  setOrder(order: readonly string[]): void
  setHidden(hidden: readonly string[]): void
  setFloating(floating: FloatingPrefs): void
  // Back to the default order, every button shown, the floating toolbar at
  // its default.
  reset(): void
  subscribe(listener: () => void): () => void
}

function readJson(storage: ToolbarPrefsStorage | null, key: string): unknown {
  if (storage === null) return null
  try {
    const text = storage.getItem(key)
    return text === null ? null : (JSON.parse(text) as unknown)
  } catch {
    return null
  }
}

function writeJson(storage: ToolbarPrefsStorage | null, key: string, value: unknown): void {
  if (storage === null) return
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // Blocked or full storage: the choice holds until the page closes.
  }
}

function browserStorage(): ToolbarPrefsStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

// WHY the state is read once and then held: a blocked storage must not lose
// the choice of the session, and the Settings list and the bar must show the
// same state.
export function createToolbarPrefs(storage: ToolbarPrefsStorage | null = browserStorage()): ToolbarPrefs {
  let state: ToolbarPrefsState = {
    order: parseToolbarOrder(readJson(storage, TOOLBAR_ORDER_STORAGE_KEY)),
    hidden: parseHiddenButtons(readJson(storage, TOOLBAR_HIDDEN_STORAGE_KEY)),
    floating: parseFloatingPrefs(readJson(storage, TOOLBAR_FLOATING_STORAGE_KEY)),
  }
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }
  return {
    get: () => state,
    setOrder(order) {
      state = { ...state, order: parseToolbarOrder(order) }
      writeJson(storage, TOOLBAR_ORDER_STORAGE_KEY, state.order)
      notify()
    },
    setHidden(hidden) {
      state = { ...state, hidden: parseHiddenButtons(hidden) }
      writeJson(storage, TOOLBAR_HIDDEN_STORAGE_KEY, state.hidden)
      notify()
    },
    setFloating(floating) {
      state = { ...state, floating: parseFloatingPrefs(floating) }
      writeJson(storage, TOOLBAR_FLOATING_STORAGE_KEY, state.floating)
      notify()
    },
    reset() {
      state = { order: [...DEFAULT_ORDER], hidden: [], floating: defaultFloatingPrefs() }
      try {
        storage?.removeItem(TOOLBAR_ORDER_STORAGE_KEY)
        storage?.removeItem(TOOLBAR_HIDDEN_STORAGE_KEY)
        storage?.removeItem(TOOLBAR_FLOATING_STORAGE_KEY)
      } catch {
        // See writeJson.
      }
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
