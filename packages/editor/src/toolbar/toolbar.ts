import { editorViewCtx } from "@milkdown/kit/core"
import { handleRovingKeydown } from "./roving-keys"
import type { ToolbarButtonItem, ToolbarContext, ToolbarDropdownItem } from "./toolbar-items"
import { buildToolbarItems } from "./toolbar-items"
import {
  EXPORT_ENTRY_ID,
  IMPORT_ENTRY_ID,
  SPLIT_LAYOUT_ENTRY_ID,
  VIEW_SWITCH_ENTRY_ID,
  barSlots,
  trailingSwitchStart,
} from "./toolbar-layout"
import type { ToolbarPrefs } from "./toolbar-prefs"

// A native `<button>` keeps DOM focus after it fires its event. Without this,
// the next keystroke would go to the toolbar control instead of the document,
// so every toolbar action returns focus to the editor once it runs, matching
// how Word and Google Docs behave.
// Unit 28B: in Source mode, the source takes the focus (`focusText`).
export function focusEditor(context: ToolbarContext): void {
  if (context.focusText) context.focusText()
  else context.ctx.get(editorViewCtx).focus()
}

export interface Toolbar {
  element: HTMLElement
  refresh: () => void
  // Unit 38A: adds the controls that this module does not build. The file
  // controls hold the Export and Import buttons (`data-toolbar-id`), and the
  // view switch is the radio group of `view-mode/view-mode.ts`. The bar
  // places them by the saved order like every other button.
  // Unit 38C: the split layout button is a third adopted control.
  adopt: (parts: { fileControls: HTMLElement; viewSwitch: HTMLElement; splitLayout?: HTMLElement }) => void
  destroy: () => void
}

export interface ToolbarOptions {
  prefs: ToolbarPrefs
  // Runs after each refresh, so the floating toolbar shows the same state.
  onRefresh?: () => void
}

export interface FocusableControl {
  element: HTMLButtonElement
  isDisabled: () => boolean
}

// A button of the bar or of the floating bar for one item of
// `toolbar-items.ts`. `refresh` redraws the state of the button. WHY one
// factory for both bars: one registry, one behavior, one set of labels.
export interface ItemButton extends FocusableControl {
  id: string
  refresh: () => void
}

export type BarItem = ToolbarButtonItem | ToolbarDropdownItem

// The items that have a button: every button item, and each dropdown item
// that has a `menuButton`, except the items that are `barless`.
export function barItems(): BarItem[] {
  const result: BarItem[] = []
  for (const item of buildToolbarItems()) {
    if (item.kind === "separator" || item.barless === true) continue
    if (item.kind === "dropdown" && item.menuButton === undefined) continue
    result.push(item)
  }
  return result
}

// `after` runs after a click, so the bar shows the state of now.
export function createItemButton(item: BarItem, context: ToolbarContext, after: () => void): ItemButton {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "x-toolbar-button"
  button.dataset.toolbarId = item.id
  button.tabIndex = -1

  if (item.kind === "dropdown") return createMenuButton(item, button, context, after)

  // Unit 37B: a button with a value (the size box) shows the value and a
  // caret in place of the glyph.
  const valueSpan = item.valueText ? document.createElement("span") : null
  if (valueSpan) {
    valueSpan.className = "x-toolbar-value"
    const caret = document.createElement("span")
    caret.className = "x-toolbar-caret"
    caret.setAttribute("aria-hidden", "true")
    caret.textContent = item.glyph
    button.append(valueSpan, caret)
  } else button.textContent = item.glyph
  const accessibleLabel = item.shortcut ? `${item.label} (${item.shortcut})` : item.label
  button.setAttribute("aria-label", accessibleLabel)
  button.title = accessibleLabel
  if (item.opensMenu) {
    button.setAttribute("aria-haspopup", "menu")
    button.setAttribute("aria-expanded", "false")
  } else button.setAttribute("aria-pressed", "false")
  button.addEventListener("click", () => {
    item.run(context, button)
    if (!item.keepsFocus) focusEditor(context)
    after()
  })
  return {
    id: item.id,
    element: button,
    isDisabled: () => item.isDisabled?.(context) ?? false,
    refresh: () => {
      const active = item.isActive?.(context) ?? false
      button.classList.toggle("is-active", active)
      button.setAttribute(item.opensMenu ? "aria-expanded" : "aria-pressed", String(active))
      button.disabled = item.isDisabled?.(context) ?? false
      if (valueSpan && item.valueText) {
        // Read the value only while the editor shows: in Source mode the
        // button is disabled and the text stays empty.
        const value = button.disabled ? "" : item.valueText(context)
        valueSpan.textContent = value
        const label = value ? `${item.label}, ${value}` : item.label
        button.setAttribute("aria-label", label)
        button.title = label
      }
    },
  }
}

// Unit 38A (Q-A 31.3): a dropdown item is one small square button that shows
// the current value (¶ or H1 to H6), and a click opens the choice menu under
// it.
function createMenuButton(item: ToolbarDropdownItem, button: HTMLButtonElement, context: ToolbarContext, after: () => void): ItemButton {
  const menuButton = item.menuButton
  const label = menuButton?.label ?? item.label
  button.setAttribute("aria-haspopup", "menu")
  button.setAttribute("aria-expanded", "false")
  const isDisabled = (): boolean => (item.isDisabled?.(context) ?? false) || context.choiceMenu === undefined
  button.addEventListener("click", () => {
    if (isDisabled()) return
    context.choiceMenu?.toggle(button, {
      label,
      options: item.options,
      current: item.getValue(context),
      onPick: (value) => {
        item.setValue(context, value)
        focusEditor(context)
        after()
      },
    })
    after()
  })
  return {
    id: item.id,
    element: button,
    isDisabled,
    refresh: () => {
      const value = item.getValue(context)
      button.textContent = menuButton?.text(value) ?? ""
      const name = item.options.find((option) => option.value === value)?.label ?? ""
      const text = name === "" ? label : `${label}, ${name}`
      button.setAttribute("aria-label", text)
      button.title = text
      button.disabled = isDisabled()
    },
  }
}

// Crepe ships a selection bubble toolbar and a disabled-by-default TopBar
// feature (see the Phase 3 report for what each one offers). Neither one
// exposes the roving-tabindex and per-button aria-label contract section
// 5.3 requires, and TopBar's own render tree is a Vue component this code
// does not own, so this module builds the persistent toolbar directly and
// calls Milkdown commands, per the fallback route section 5.1 names.
export function createToolbar(context: ToolbarContext, options: ToolbarOptions): Toolbar {
  const root = document.createElement("div")
  root.className = "x-toolbar"
  root.setAttribute("role", "toolbar")
  root.setAttribute("aria-label", "Formatting toolbar")

  const buttons = new Map<string, ItemButton>()
  for (const item of barItems()) buttons.set(item.id, createItemButton(item, context, () => refresh()))

  // The elements of the bar by id: the built buttons, then the adopted ones.
  const elements = new Map<string, HTMLElement>()
  for (const [id, button] of buttons) elements.set(id, button.element)
  let fileControls: HTMLElement | null = null

  // Roving focus runs over the visible item buttons, in the order of the
  // bar. `applyLayout` fills the list again.
  const controls: FocusableControl[] = []
  const roving = setupRovingTabindex(root, controls)

  let layoutKey = ""

  // Puts the elements in the saved order, hides the hidden ones, and draws a
  // separator between two groups. WHY real DOM order and not CSS `order`: a
  // screen reader and the Tab key follow the DOM.
  function applyLayout(): void {
    const { order, hidden } = options.prefs.get()
    const key = JSON.stringify([order, hidden, elements.size])
    if (key === layoutKey) return
    layoutKey = key
    const nodes: HTMLElement[] = []
    const shown = new Set<HTMLElement>()
    let last: string | null = null
    controls.length = 0
    for (const slot of barSlots(order, hidden)) {
      if (slot.kind === "separator") {
        const separator = document.createElement("div")
        separator.className = "x-toolbar-separator"
        separator.setAttribute("role", "separator")
        nodes.push(separator)
        continue
      }
      const element = elements.get(slot.id)
      if (!element) continue
      element.hidden = false
      nodes.push(element)
      shown.add(element)
      last = slot.id
      const button = buttons.get(slot.id)
      if (button) controls.push(button)
      // The status line of Export and Import follows the Import button.
      if (slot.id === IMPORT_ENTRY_ID && fileControls) nodes.push(fileControls)
    }
    // A separator never stands at an end, because `barSlots` puts one only
    // between two buttons. A missing element (not adopted yet) can leave one
    // at an end, so cut it here.
    while (nodes[0]?.classList.contains("x-toolbar-separator")) nodes.shift()
    while (nodes[nodes.length - 1]?.classList.contains("x-toolbar-separator")) nodes.pop()
    // A hidden button stays in the DOM, with the attribute `hidden`.
    const rest: HTMLElement[] = []
    for (const element of elements.values()) {
      if (shown.has(element)) continue
      element.hidden = true
      rest.push(element)
    }
    if (fileControls && !nodes.includes(fileControls)) nodes.push(fileControls)
    root.replaceChildren(...nodes, ...rest)
    // The run of switch buttons (the split layout button and the view
    // switch) sits at the right edge only while it ends the row. Its first
    // button takes the auto margin.
    const runStart = last === null ? null : trailingSwitchStart(order, hidden)
    for (const id of [SPLIT_LAYOUT_ENTRY_ID, VIEW_SWITCH_ENTRY_ID]) {
      const element = elements.get(id)
      if (element) element.dataset.barEnd = String(id === runStart)
    }
    roving.resync()
  }

  function refresh(): void {
    for (const button of buttons.values()) button.refresh()
    roving.resync()
    options.onRefresh?.()
  }

  const unsubscribe = options.prefs.subscribe(() => applyLayout())

  applyLayout()
  refresh()

  return {
    element: root,
    refresh,
    adopt(parts) {
      fileControls = parts.fileControls
      for (const id of [EXPORT_ENTRY_ID, IMPORT_ENTRY_ID]) {
        const element = parts.fileControls.querySelector<HTMLElement>(`[data-toolbar-id="${id}"]`)
        if (element) elements.set(id, element)
      }
      elements.set(VIEW_SWITCH_ENTRY_ID, parts.viewSwitch)
      if (parts.splitLayout) elements.set(SPLIT_LAYOUT_ENTRY_ID, parts.splitLayout)
      applyLayout()
    },
    destroy() {
      unsubscribe()
    },
  }
}

export interface RovingTabindex {
  resync: () => void
}

// One Tab press moves focus into the toolbar, at whichever control last held
// roving focus (the first enabled control on first entry). Arrow keys move
// between enabled controls without leaving the toolbar. A second Tab press
// leaves the toolbar, because only one control ever carries `tabindex="0"`.
// `controls` is a live list: the bar fills it again when the layout changes.
export function setupRovingTabindex(root: HTMLElement, controls: FocusableControl[]): RovingTabindex {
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

  root.addEventListener("keydown", (event) => {
    const next = handleRovingKeydown(event, controls)
    if (!next) return
    setActiveControl(next.element)
    next.element.focus()
  })

  return {
    resync: () => setActiveControl(document.activeElement instanceof HTMLElement ? document.activeElement : null),
  }
}
