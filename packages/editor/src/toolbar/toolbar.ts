import { editorViewCtx } from "@milkdown/kit/core"
import type { ToolbarContext, ToolbarItem } from "./toolbar-items"
import { buildToolbarItems } from "./toolbar-items"

// A native `<button>` or `<select>` keeps DOM focus after it fires its
// event. Without this, the next keystroke would go to the toolbar control
// instead of the document, so every toolbar action returns focus to the
// editor once it runs, matching how Word and Google Docs behave.
function focusEditor(context: ToolbarContext): void {
  context.ctx.get(editorViewCtx).focus()
}

export interface Toolbar {
  element: HTMLElement
  refresh: () => void
}

interface FocusableControl {
  element: HTMLButtonElement | HTMLSelectElement
  isDisabled: () => boolean
}

// Crepe ships a selection bubble toolbar and a disabled-by-default TopBar
// feature (see the Phase 3 report for what each one offers). Neither one
// exposes the roving-tabindex and per-button aria-label contract section
// 5.3 requires, and TopBar's own render tree is a Vue component this code
// does not own, so this module builds the persistent toolbar directly and
// calls Milkdown commands, per the fallback route section 5.1 names.
export function createToolbar(context: ToolbarContext): Toolbar {
  const items = buildToolbarItems()
  const root = document.createElement("div")
  root.className = "x-toolbar"
  root.setAttribute("role", "toolbar")
  root.setAttribute("aria-label", "Formatting toolbar")

  const controls: FocusableControl[] = []
  const refreshers: Array<() => void> = []

  for (const item of items) {
    renderItem(item)
  }

  function renderItem(item: ToolbarItem): void {
    if (item.kind === "separator") {
      const separator = document.createElement("div")
      separator.className = "x-toolbar-separator"
      separator.setAttribute("role", "separator")
      root.appendChild(separator)
      return
    }

    if (item.kind === "button") {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "x-toolbar-button"
      button.textContent = item.glyph
      const accessibleLabel = item.shortcut ? `${item.label} (${item.shortcut})` : item.label
      button.setAttribute("aria-label", accessibleLabel)
      button.title = accessibleLabel
      button.setAttribute("aria-pressed", "false")
      button.tabIndex = -1
      button.addEventListener("click", () => {
        item.run(context)
        focusEditor(context)
        refresh()
      })
      root.appendChild(button)

      controls.push({ element: button, isDisabled: () => item.isDisabled?.(context) ?? false })
      refreshers.push(() => {
        const active = item.isActive?.(context) ?? false
        button.classList.toggle("is-active", active)
        button.setAttribute("aria-pressed", String(active))
        button.disabled = item.isDisabled?.(context) ?? false
      })
      return
    }

    const select = document.createElement("select")
    select.className = "x-toolbar-select"
    select.setAttribute("aria-label", item.label)
    select.tabIndex = -1
    for (const option of item.options) {
      const optionElement = document.createElement("option")
      optionElement.value = option.value
      optionElement.textContent = option.label
      select.appendChild(optionElement)
    }
    select.addEventListener("change", () => {
      item.setValue(context, select.value)
      focusEditor(context)
      refresh()
    })
    root.appendChild(select)

    controls.push({ element: select, isDisabled: () => false })
    refreshers.push(() => {
      select.value = item.getValue(context)
    })
  }

  const roving = setupRovingTabindex(root, controls)

  function refresh(): void {
    refreshers.forEach((run) => run())
    roving.resync()
  }

  refresh()

  return { element: root, refresh }
}

interface RovingTabindex {
  resync: () => void
}

// One Tab press moves focus into the toolbar, at whichever control last held
// roving focus (the first enabled control on first entry). Arrow keys move
// between enabled controls without leaving the toolbar. A second Tab press
// leaves the toolbar, because only one control ever carries `tabindex="0"`.
function setupRovingTabindex(root: HTMLElement, controls: FocusableControl[]): RovingTabindex {
  function enabledControls(): FocusableControl[] {
    return controls.filter((control) => !control.isDisabled())
  }

  function setActiveControl(preferred: HTMLElement | null): void {
    controls.forEach((control) => {
      control.element.tabIndex = -1
    })
    const enabled = enabledControls()
    const match = preferred && enabled.find((control) => control.element === preferred)
    const target = match ? match.element : enabled[0]?.element
    if (target) target.tabIndex = 0
  }

  setActiveControl(null)

  root.addEventListener("focusin", (event) => {
    if (event.target instanceof HTMLElement) {
      setActiveControl(event.target)
    }
  })

  const arrowKeys = new Set(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"])

  root.addEventListener("keydown", (event) => {
    if (!arrowKeys.has(event.key)) return
    const enabled = enabledControls()
    if (enabled.length === 0) return

    const currentIndex = enabled.findIndex((control) => control.element === document.activeElement)
    let nextIndex = currentIndex < 0 ? 0 : currentIndex

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % enabled.length
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = currentIndex < 0 ? enabled.length - 1 : (currentIndex - 1 + enabled.length) % enabled.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = enabled.length - 1
    }

    const next = enabled[nextIndex]
    if (!next) return
    event.preventDefault()
    setActiveControl(next.element)
    next.element.focus()
  })

  return {
    resync: () => setActiveControl(document.activeElement instanceof HTMLElement ? document.activeElement : null),
  }
}
