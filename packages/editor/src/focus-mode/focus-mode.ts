import { TOGGLE_FOCUS_MODE_SHORTCUT } from "../editor/shortcuts"
import { formatShortcut } from "../palette/palette-logic"
import { escapeHandledElsewhere, FOCUS_MODE_STORAGE_KEY, focusModeKeyAction, parseStoredFocusMode } from "./focus-mode-logic"

// The Crepe menus that close on Escape. `data-show="true"` marks an open one.
const FLOATING_MENU_SELECTOR = [".milkdown-slash-menu", ".milkdown-link-edit", ".milkdown-link-preview", ".milkdown-toolbar"]
  .map((name) => `${name}[data-show="true"]`)
  .join(", ")

export interface FocusMode {
  isActive(): boolean
  toggle(): void
  setActive(active: boolean): void
  destroy(): void
}

// A browser in private mode can throw on `localStorage` access. The same
// rule as the collapsed sidebar: a blocked storage API only means that
// focus mode starts off, never a crash.
function readStored(): boolean {
  try {
    return parseStoredFocusMode(window.localStorage.getItem(FOCUS_MODE_STORAGE_KEY))
  } catch {
    return false
  }
}

function writeStored(active: boolean): void {
  try {
    if (active) window.localStorage.setItem(FOCUS_MODE_STORAGE_KEY, "1")
    else window.localStorage.removeItem(FOCUS_MODE_STORAGE_KEY)
  } catch {
    // See `readStored` above.
  }
}

export interface FocusModeOptions {
  isMac: boolean
  // Puts focus back in the document after a change, so typing goes on.
  focusEditor: () => void
  // Round 22: runs after each change, and once at creation with the stored
  // state. The Markdown source pane hides itself in focus mode.
  onChange?: (active: boolean) => void
}

// Round 22, focus mode. The class `x-focus-mode` on `<body>` hides the
// sidebar, its resize handle, the toolbar with its status rows, and the
// diagnostics panel (`focus-mode.css`). The editor column then fills the
// window, and its own `max-width` and auto margins center the text.
// - `Mod-Shift-Enter` or the palette command turns it on and off.
// - Escape leaves it. A small button in the corner also leaves it, for a
//   pointer user and for a screen reader user.
// - `localStorage` keeps the state across a reload, the same pattern as the
//   collapsed sidebar.
// The failure alert and the undo toast stay visible, because they report
// something the user must see.
export function createFocusMode(options: FocusModeOptions): FocusMode {
  const exitButton = document.createElement("button")
  exitButton.type = "button"
  exitButton.className = "x-focus-mode-exit"
  const shortcutText = formatShortcut(TOGGLE_FOCUS_MODE_SHORTCUT, options.isMac)
  exitButton.textContent = "Exit focus mode"
  exitButton.title = `Exit focus mode (Escape or ${shortcutText})`
  exitButton.hidden = true
  document.body.appendChild(exitButton)

  let active = false

  function setActive(next: boolean): void {
    active = next
    document.body.classList.toggle("x-focus-mode", active)
    exitButton.hidden = !active
    writeStored(active)
    options.onChange?.(active)
  }

  setActive(readStored())

  exitButton.addEventListener("click", () => {
    setActive(false)
    options.focusEditor()
  })

  // WHY a capture listener: it runs before the target handles the Escape.
  // - It still sees whether a Crepe menu was open, before the menu hides.
  // - An Escape in the document text leaves focus mode here, and never
  //   reaches ProseMirror. ProseMirror binds Escape to `selectParentNode`,
  //   which selects the whole paragraph, so the next typed key replaced it.
  let floatingMenuOpen = false
  function onKeydownCapture(event: KeyboardEvent): void {
    if (event.key !== "Escape") return
    floatingMenuOpen = document.querySelector(FLOATING_MENU_SELECTOR) !== null
    const target = event.target
    const fromEditorText = target instanceof HTMLElement && target.classList.contains("ProseMirror")
    if (!active || !fromEditorText || floatingMenuOpen) return
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    floatingMenuOpen = false
    setActive(false)
    options.focusEditor()
  }

  function onKeydown(event: KeyboardEvent): void {
    const target = event.target
    const handledElsewhere = escapeHandledElsewhere({
      defaultPrevented: event.defaultPrevented,
      fromEditorText: target instanceof HTMLElement && target.classList.contains("ProseMirror"),
      floatingMenuOpen,
    })
    floatingMenuOpen = false
    const action = focusModeKeyAction(
      { key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, isComposing: event.isComposing, handledElsewhere },
      TOGGLE_FOCUS_MODE_SHORTCUT,
      options.isMac,
      active,
    )
    if (action === null) return
    event.preventDefault()
    setActive(action === "toggle" ? !active : false)
    options.focusEditor()
  }
  window.addEventListener("keydown", onKeydownCapture, true)
  window.addEventListener("keydown", onKeydown)

  return {
    isActive: () => active,
    toggle(): void {
      setActive(!active)
      options.focusEditor()
    },
    setActive,
    destroy(): void {
      window.removeEventListener("keydown", onKeydownCapture, true)
      window.removeEventListener("keydown", onKeydown)
      exitButton.remove()
      document.body.classList.remove("x-focus-mode")
    },
  }
}
