import type { ColorName } from "../markdown/color-logic"
import { colorChoices, firstEnabledIndex, lastEnabledIndex, LONG_PRESS_MS, movedTooFar, nextEnabledIndex, openerMoved, placeMenu, pointRect, type MenuItemSpec, type Rect } from "./row-menu-logic"

// Unit 34B: the menu of a sidebar row and of a group header, drawn by the page.
// WHY the page and not Electron: it must work in a browser and on the iPad
// too. One menu at a time. The sidebar (`sidebar.ts`) builds the items and
// runs the actions. This module owns the DOM, the keys, and the ways to close.
//
// Keys: Arrow Up and Down move between the items, Home and End go to the
// first and the last item, Enter and Space run the item, Escape closes the
// menu, and Tab closes it too. Arrow Right opens the list of colors, and
// Arrow Left goes back from it.
//
// A click outside, a resize, and the loss of focus of the window close the
// menu. A scroll closes it only when the scroll moved the "..." button
// (`openerMoved`), so a scroll of the editor, or a scroll event that comes
// late for a scroll before the open, keeps it.

export type RowMenuCloseReason = "action" | "escape" | "outside" | "scroll" | "blur"

export interface RowMenuRequest {
  // The accessible name of the menu, for example "Actions for Notes".
  label: string
  items: readonly MenuItemSpec[]
  // The color that shows as checked in the list of colors.
  currentColor: ColorName | null
  // Where the menu goes: the box of the "..." button, or a point.
  anchor: Rect
  // The "..." button of the row, or null. It shows `aria-expanded`, and a
  // press on it does not count as a press outside.
  opener: HTMLElement | null
  // Runs after the menu closed. `byKeyboard` is true for Enter or Space.
  onAction(action: string, byKeyboard: boolean): void
  onColor(color: ColorName | null): void
  // Runs after every close. The sidebar puts the focus back on the opener
  // after Escape.
  onClose(reason: RowMenuCloseReason): void
}

export interface RowMenu {
  open(request: RowMenuRequest): void
  close(reason?: RowMenuCloseReason): void
  isOpen(): boolean
  // The "..." button that the open menu belongs to, or null.
  opener(): HTMLElement | null
  // The sidebar renders its rows again after each index change. The new
  // button of the same row takes the place of the old one. `null` closes the
  // menu, for a row that is gone.
  retarget(opener: HTMLElement | null): void
  contains(node: Node | null): boolean
}

const COLORS_LIST_LABEL = "Color tag"

export function createRowMenu(): RowMenu {
  let root: HTMLDivElement | null = null
  let current: RowMenuRequest | null = null
  let level: "main" | "colors" = "main"
  let removeListeners: (() => void) | null = null
  // The box of the "..." button when the menu opened, or after the sidebar
  // gave the menu a new button. A scroll closes the menu only when the button
  // is no longer here (`openerMoved`).
  let openerBox: Rect | null = null

  function boxOf(element: HTMLElement | null): Rect | null {
    if (element === null || !element.isConnected) return null
    const box = element.getBoundingClientRect()
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
  }

  function viewport(): { width: number; height: number } {
    return { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }
  }

  function buttons(): HTMLButtonElement[] {
    return root ? Array.from(root.querySelectorAll<HTMLButtonElement>(".x-row-menu-item")) : []
  }

  function focusItem(index: number): void {
    buttons()[index]?.focus({ preventScroll: true })
  }

  function disabledFlags(): boolean[] {
    return buttons().map((button) => button.disabled)
  }

  function itemButton(label: string, role: "menuitem" | "menuitemradio" | "menuitemcheckbox", attributes: Record<string, string>): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "x-row-menu-item"
    button.setAttribute("role", role)
    for (const [name, value] of Object.entries(attributes)) button.setAttribute(name, value)
    const text = document.createElement("span")
    text.className = "x-row-menu-label"
    text.textContent = label
    button.append(text)
    // WHY: with a mouse, the item under the pointer is the item with the
    // focus, so two items never look active at once.
    button.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse" && document.activeElement !== button && !button.disabled) button.focus({ preventScroll: true })
    })
    return button
  }

  function mainList(request: RowMenuRequest): HTMLButtonElement[] {
    return request.items.map((item) => {
      // Unit 38B: a check item (the sort menu) is a `menuitemcheckbox` with
      // `aria-checked` and the same check mark as the list of colors.
      const button =
        item.checked === undefined
          ? itemButton(item.label, "menuitem", { "data-action": item.action })
          : itemButton(item.label, "menuitemcheckbox", { "data-action": item.action, "aria-checked": String(item.checked) })
      if (item.checked === true) {
        const check = document.createElement("span")
        check.className = "x-row-menu-check"
        check.setAttribute("aria-hidden", "true")
        check.textContent = "\u2713"
        button.append(check)
      }
      if (item.disabled === true) button.disabled = true
      if (item.danger === true) button.classList.add("is-danger")
      if (item.opensColors === true) {
        button.setAttribute("aria-haspopup", "menu")
        const chevron = document.createElement("span")
        chevron.className = "x-row-menu-chevron"
        chevron.setAttribute("aria-hidden", "true")
        chevron.textContent = "\u203a"
        button.append(chevron)
        button.addEventListener("click", (event) => {
          event.stopPropagation()
          showColors(true)
        })
        return button
      }
      button.addEventListener("click", (event) => {
        event.stopPropagation()
        const done = current
        if (!done) return
        close("action")
        done.onAction(item.action, event.detail === 0)
      })
      return button
    })
  }

  function colorList(request: RowMenuRequest): HTMLButtonElement[] {
    const back = itemButton(COLORS_LIST_LABEL, "menuitem", { "data-action": "back" })
    back.classList.add("is-back")
    const arrow = document.createElement("span")
    arrow.className = "x-row-menu-chevron is-back"
    arrow.setAttribute("aria-hidden", "true")
    arrow.textContent = "\u2039"
    back.prepend(arrow)
    back.addEventListener("click", (event) => {
      event.stopPropagation()
      showMain(true)
    })
    const choices = colorChoices(request.currentColor).map((choice) => {
      const button = itemButton(choice.label, "menuitemradio", {
        "aria-checked": String(choice.checked),
        "data-color": choice.color ?? "none",
      })
      const swatch = document.createElement("span")
      swatch.className = choice.color === null ? "x-row-menu-swatch is-none" : "x-row-menu-swatch"
      swatch.setAttribute("aria-hidden", "true")
      if (choice.color !== null) swatch.style.setProperty("--x-swatch", `var(--x-color-text-${choice.color})`)
      button.prepend(swatch)
      if (choice.checked) {
        const check = document.createElement("span")
        check.className = "x-row-menu-check"
        check.setAttribute("aria-hidden", "true")
        check.textContent = "\u2713"
        button.append(check)
      }
      button.addEventListener("click", (event) => {
        event.stopPropagation()
        const done = current
        if (!done) return
        close("action")
        done.onColor(choice.color)
      })
      return button
    })
    return [back, ...choices]
  }

  // Draws the list of the level now, places it, and puts the focus on one
  // item. `focusFirst` is false only when the menu opens by a pointer and
  // no key was used: the first item still takes the focus, so the keys work.
  function draw(request: RowMenuRequest, focusIndex: "first" | "checked"): void {
    if (!root) return
    const list = level === "main" ? mainList(request) : colorList(request)
    root.setAttribute("aria-label", level === "main" ? request.label : COLORS_LIST_LABEL)
    root.dataset["level"] = level
    root.replaceChildren(...list)
    // Measure first, then place. The menu is fixed, so its size does not
    // depend on its place.
    root.style.left = "0px"
    root.style.top = "0px"
    const box = root.getBoundingClientRect()
    const place = placeMenu(request.anchor, { width: box.width, height: box.height }, viewport())
    root.style.left = `${place.left}px`
    root.style.top = `${place.top}px`
    const flags = disabledFlags()
    let index = firstEnabledIndex(flags)
    if (focusIndex === "checked") {
      const checked = list.findIndex((button) => button.getAttribute("aria-checked") === "true")
      if (checked >= 0) index = checked
    }
    if (index >= 0) focusItem(index)
    else root.focus({ preventScroll: true })
  }

  function showColors(focusChecked: boolean): void {
    if (!current) return
    level = "colors"
    draw(current, focusChecked ? "checked" : "first")
  }

  function showMain(focusColorItem: boolean): void {
    if (!current) return
    level = "main"
    draw(current, "first")
    if (focusColorItem) {
      const index = buttons().findIndex((button) => button.dataset["action"] === "color")
      if (index >= 0) focusItem(index)
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!root) return
    const list = buttons()
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    const flags = disabledFlags()
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const next = nextEnabledIndex(at, event.key === "ArrowDown" ? 1 : -1, flags)
      if (next >= 0) focusItem(next)
    } else if (event.key === "Home") {
      event.preventDefault()
      const first = firstEnabledIndex(flags)
      if (first >= 0) focusItem(first)
    } else if (event.key === "End") {
      event.preventDefault()
      const last = lastEnabledIndex(flags)
      if (last >= 0) focusItem(last)
    } else if (event.key === "ArrowRight" && level === "main" && list[at]?.dataset["action"] === "color") {
      event.preventDefault()
      showColors(true)
    } else if (event.key === "ArrowLeft" && level === "colors") {
      event.preventDefault()
      showMain(true)
    } else if (event.key === "Tab") {
      // The menu is at the end of the page, so a Tab would leave the sidebar.
      // It closes the menu, and the focus goes back to the button.
      event.preventDefault()
      close("escape")
    }
  }

  function close(reason: RowMenuCloseReason = "escape"): void {
    const done = current
    if (!root || !done) return
    root.remove()
    root = null
    current = null
    openerBox = null
    level = "main"
    removeListeners?.()
    removeListeners = null
    done.opener?.setAttribute("aria-expanded", "false")
    done.onClose(reason)
  }

  function open(request: RowMenuRequest): void {
    if (current) close("outside")
    current = request
    level = "main"
    const element = document.createElement("div")
    element.className = "x-row-menu"
    element.setAttribute("role", "menu")
    element.tabIndex = -1
    element.addEventListener("keydown", onKeyDown)
    // A right click on the menu must not open the menu of the page.
    element.addEventListener("contextmenu", (event) => event.preventDefault())
    root = element
    document.body.appendChild(element)
    request.opener?.setAttribute("aria-expanded", "true")
    openerBox = boxOf(request.opener)

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null
      if (root?.contains(target)) return
      // WHY: a press on the "..." button of the open menu closes it through
      // the click of that button, so the click does not open it again.
      if (current?.opener?.contains(target)) return
      close("outside")
    }
    const onScroll = (event: Event): void => {
      const target = event.target instanceof Node ? event.target : null
      if (root?.contains(target)) return
      // WHY compare the place of the button, and not the box that scrolled:
      // see `openerMoved`. The capture listener sees the scroll of every box
      // of the page, also the editor, and a late event of an old scroll.
      if (!openerMoved(openerBox, boxOf(current?.opener ?? null))) return
      close("scroll")
    }
    const onWindowBlur = (): void => close("blur")
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      event.preventDefault()
      // WHY: an Escape that reaches `window` closes the find panel
      // (`find-replace-panel.ts`).
      event.stopPropagation()
      close("escape")
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("scroll", onScroll, true)
    window.addEventListener("blur", onWindowBlur)
    window.addEventListener("resize", onWindowBlur)
    window.addEventListener("keydown", onEscape, true)
    removeListeners = () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("blur", onWindowBlur)
      window.removeEventListener("resize", onWindowBlur)
      window.removeEventListener("keydown", onEscape, true)
    }
    draw(request, "first")
  }

  return {
    open,
    close,
    isOpen: () => current !== null,
    opener: () => current?.opener ?? null,
    retarget(opener): void {
      if (!current) return
      if (opener === null) {
        close("outside")
        return
      }
      current.opener?.setAttribute("aria-expanded", "false")
      current = { ...current, opener }
      opener.setAttribute("aria-expanded", "true")
      // The new button is the new place to compare with.
      openerBox = boxOf(opener)
    },
    contains: (node) => root?.contains(node) === true,
  }
}

// ---------------------------------------------------------------------
// Long press on a touch screen
// ---------------------------------------------------------------------

export interface LongPressOptions {
  // False while a rename runs, or for a press on a button of the row.
  allowed(event: PointerEvent): boolean
  // Runs after 0.5 s with the finger still, at the place of the finger.
  onLongPress(point: { x: number; y: number }): void
}

// Unit 34B: a touch of 0.5 s on a row or a header opens its menu (Q-A 6.7).
// WHY pointer events: Safari on the iPad sends them for a finger. A finger
// that moves more than 10 px, a lift, and a cancel all stop the wait, so a
// scroll and the drag of a row keep working. After the menu opened, the same
// touch can still start a native drag or give a click. The row ignores the
// next drag start and the next click for one second, or until a new touch
// starts.
export function bindLongPress(element: HTMLElement, options: LongPressOptions): { suppressing(): boolean } {
  let timer: number | null = null
  let start: { x: number; y: number } | null = null
  let suppressUntil = 0

  const cancel = (): void => {
    if (timer !== null) window.clearTimeout(timer)
    timer = null
    start = null
  }

  element.addEventListener("pointerdown", (event) => {
    cancel()
    // WHY: the click of the long press follows its release and has no new
    // pointerdown. A new touch is a new gesture, so its click must work.
    suppressUntil = 0
    if (event.pointerType !== "touch" || !options.allowed(event)) return
    const point = { x: event.clientX, y: event.clientY }
    start = point
    timer = window.setTimeout(() => {
      timer = null
      start = null
      suppressUntil = Date.now() + 1000
      options.onLongPress(point)
    }, LONG_PRESS_MS)
  })
  element.addEventListener("pointermove", (event) => {
    if (start && movedTooFar(start.x, start.y, event.clientX, event.clientY)) cancel()
  })
  element.addEventListener("pointerup", cancel)
  element.addEventListener("pointercancel", cancel)
  element.addEventListener("pointerleave", cancel)

  const suppressing = (): boolean => Date.now() < suppressUntil
  // The release of the long press must not open the document or start a
  // drag. The capture phase runs before the click handler of the title.
  element.addEventListener(
    "click",
    (event) => {
      if (!suppressing()) return
      event.preventDefault()
      event.stopPropagation()
    },
    true,
  )
  element.addEventListener("dragstart", (event) => {
    if (!suppressing()) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
  return { suppressing }
}

// ---------------------------------------------------------------------
// Where a menu opens
// ---------------------------------------------------------------------

// The box of a "..." button. Unit 35B: the sidebar and the Opened section
// share these two helpers.
export function buttonRect(button: HTMLElement): Rect {
  const box = button.getBoundingClientRect()
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
}

// The place of a right click. A click that the keyboard made (the menu key)
// has no place, so the menu opens at the "..." button.
export function anchorOfContextMenu(event: MouseEvent, fallback: HTMLElement): Rect {
  if (event.clientX === 0 && event.clientY === 0) return buttonRect(fallback)
  return pointRect(event.clientX, event.clientY)
}
