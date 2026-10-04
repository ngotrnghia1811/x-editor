import { createSettingsDialogState, settingsKeyAction, trapFocusIndex } from "./settings-dialog-logic"
import type { SettingsRegistry, SettingsSection } from "./settings-registry"

// Unit 26A: the Settings dialog. The gear button in the sidebar header, the
// palette command "Open settings", the `Mod-,` key, the connection status
// in the status row, and the desktop app menu open it.
//
// The dialog has the same form as the Trash dialog (`trash/trash-panel.ts`):
// modal, Tab stays inside it, and Escape closes it. A list of sections on
// the left shows one section at a time. In a narrow window, the list goes
// above the section (`settings.css`).
//
// The dialog builds the content of every section once, when it is built,
// and hides each section that does not show. WHY not build on each open:
// the hub controls listen to the connection all the time, and the checks of
// `scripts/` read the discovered-hub list with the dialog closed.

export interface SettingsDialogOptions {
  registry: SettingsRegistry
  // Runs after a close when the element that opened the dialog is gone,
  // for example the connection status of a document that closed.
  onCloseWithoutOpener(): void
}

export interface SettingsDialog {
  element: HTMLElement
  // Opens the dialog at the section `sectionId`, or at the section that
  // showed last. An open dialog stays open and shows that section. A plain
  // open of an open dialog changes nothing.
  open(sectionId?: string): void
  close(): void
  isOpen(): boolean
  // The id of the section that shows now.
  selectedSection(): string | null
  // Puts the focus back into the open dialog when it left the dialog, for
  // example after a document switch removed the focused hub control.
  keepFocusInside(): void
}

const TITLE_ID = "x-settings-title"

function navId(section: SettingsSection): string {
  return `x-settings-nav-${section.id}`
}

function panelId(section: SettingsSection): string {
  return `x-settings-panel-${section.id}`
}

// The elements that Tab reaches, in page order. A control in a hidden
// section has no layout box, so `getClientRects` leaves it out.
const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(", ")

export function createSettingsDialog(options: SettingsDialogOptions): SettingsDialog {
  const sections = options.registry.sections()
  const state = createSettingsDialogState(options.registry)

  const backdrop = document.createElement("div")
  backdrop.className = "x-settings-backdrop"
  backdrop.hidden = true

  const dialog = document.createElement("div")
  dialog.className = "x-settings"
  dialog.setAttribute("role", "dialog")
  dialog.setAttribute("aria-modal", "true")
  dialog.setAttribute("aria-labelledby", TITLE_ID)

  const header = document.createElement("div")
  header.className = "x-settings-header"
  const title = document.createElement("h2")
  title.className = "x-settings-title"
  title.id = TITLE_ID
  title.textContent = "Settings"
  const closeButton = document.createElement("button")
  closeButton.type = "button"
  closeButton.className = "x-settings-close"
  closeButton.textContent = "Close"
  header.append(title, closeButton)

  const body = document.createElement("div")
  body.className = "x-settings-body"

  const nav = document.createElement("nav")
  nav.className = "x-settings-nav"
  nav.setAttribute("aria-label", "Settings sections")
  const navList = document.createElement("ul")
  navList.className = "x-settings-nav-list"
  nav.appendChild(navList)

  const panels = document.createElement("div")
  panels.className = "x-settings-panels"

  const navButtons = new Map<string, HTMLButtonElement>()
  const panelElements = new Map<string, HTMLElement>()

  for (const section of sections) {
    const item = document.createElement("li")
    const button = document.createElement("button")
    button.type = "button"
    button.className = "x-settings-nav-item"
    button.id = navId(section)
    button.textContent = section.label
    button.dataset["section"] = section.id
    button.setAttribute("aria-controls", panelId(section))
    button.addEventListener("click", () => {
      if (state.select(section.id)) paint()
    })
    item.appendChild(button)
    navList.appendChild(item)
    navButtons.set(section.id, button)

    const panel = document.createElement("section")
    panel.className = "x-settings-panel"
    panel.id = panelId(section)
    panel.dataset["section"] = section.id
    panel.setAttribute("aria-labelledby", `${panelId(section)}-heading`)
    panel.hidden = true
    const heading = document.createElement("h3")
    heading.className = "x-settings-panel-heading"
    heading.id = `${panelId(section)}-heading`
    heading.textContent = section.label
    panel.append(heading, section.render())
    panels.appendChild(panel)
    panelElements.set(section.id, panel)
  }

  body.append(nav, panels)
  dialog.append(header, body)
  backdrop.appendChild(dialog)

  let opener: HTMLElement | null = null

  // Shows the selected section and marks its button in the list.
  function paint(): void {
    const selected = state.selected()
    for (const section of sections) {
      const shown = section.id === selected
      const button = navButtons.get(section.id)
      if (shown) button?.setAttribute("aria-current", "true")
      else button?.removeAttribute("aria-current")
      const panel = panelElements.get(section.id)
      if (panel) panel.hidden = !shown
      if (shown) section.onShow?.()
    }
    backdrop.dataset["section"] = selected ?? ""
  }

  function focusables(): HTMLElement[] {
    return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => element.getClientRects().length > 0)
  }

  function focusSelectedNavItem(): void {
    const selected = state.selected()
    const button = selected === null ? null : navButtons.get(selected)
    ;(button ?? closeButton).focus()
  }

  function close(): void {
    if (!state.close()) return
    backdrop.hidden = true
    const target = opener
    opener = null
    // WHY a check of the layout box: an opener that still exists can be
    // hidden, for example the gear of a collapsed sidebar.
    if (target?.isConnected && target.getClientRects().length > 0) target.focus()
    else options.onCloseWithoutOpener()
  }

  dialog.addEventListener("keydown", (event) => {
    const action = settingsKeyAction(event)
    if (action === null) return
    if (action === "close") {
      event.preventDefault()
      // WHY: `find-replace-panel.ts` closes the find panel, and focus mode
      // ends, on an Escape that reaches `window`. This Escape only closes
      // the dialog.
      event.stopPropagation()
      close()
      return
    }
    const items = focusables()
    const active = document.activeElement
    const index = trapFocusIndex(items.length, active instanceof HTMLElement ? items.indexOf(active) : -1, event.shiftKey)
    if (index === null) return
    event.preventDefault()
    items[index]?.focus()
  })

  closeButton.addEventListener("click", close)

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    close()
  })

  return {
    element: backdrop,

    open(sectionId?: string): void {
      const wasOpen = state.isOpen()
      // A second plain open, for example `Mod-,` from the menu and from the
      // page, keeps the section and the focus as they are.
      if (wasOpen && sectionId === undefined) return
      state.open(sectionId)
      if (!wasOpen) {
        const active = document.activeElement
        opener = active instanceof HTMLElement && active !== document.body ? active : null
        backdrop.hidden = false
      }
      paint()
      focusSelectedNavItem()
    },

    close,
    isOpen: () => state.isOpen(),
    selectedSection: () => state.selected(),

    keepFocusInside(): void {
      if (!state.isOpen()) return
      if (document.activeElement instanceof Node && dialog.contains(document.activeElement)) return
      focusSelectedNavItem()
    },
  }
}
