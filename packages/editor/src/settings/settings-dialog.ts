import { createSettingsDialogState, nextFocusIndex, settingsKeyAction } from "./settings-dialog-logic"
import type { SettingsRegistry, SettingsSection } from "./settings-registry"
import { createSettingsSearch, SEARCH_HIDDEN_CLASS } from "./settings-search"
import { isFindKey, searchEscapeAction } from "./settings-search-logic"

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
//
// Unit 32C: a search box sits between the header and the body
// (`settings-search.ts`). With no query, the dialog shows one section at a
// time, as before. With a query, it shows every section that has a match, in
// one list, with the rows that match. The list of sections on the left then
// lists only those sections, and a click on one scrolls to it. The box keeps
// its text while you click through the list. A close of the dialog, and an
// open at a named section, empty the box.

export interface SettingsDialogOptions {
  registry: SettingsRegistry
  // Cmd+F on macOS and the iPad, Ctrl+F elsewhere, puts the caret in the
  // search box. Defaults to the platform of the page.
  isMac?: boolean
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
  const isMac = options.isMac ?? /Mac|iP(hone|[oa]d)/.test(navigator.platform)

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
  const navItems = new Map<string, HTMLElement>()
  const panelElements = new Map<string, HTMLElement>()
  const contents: Array<{ id: string; title: string; content: HTMLElement }> = []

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
      if (!state.select(section.id)) return
      paint()
      // With a query, every section that matches shows in one list. The
      // click takes you to the section.
      if (search.isActive()) panelElements.get(section.id)?.scrollIntoView({ block: "start" })
    })
    item.appendChild(button)
    navList.appendChild(item)
    navButtons.set(section.id, button)
    navItems.set(section.id, item)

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
    const content = section.render()
    panel.append(heading, content)
    panels.appendChild(panel)
    panelElements.set(section.id, panel)
    contents.push({ id: section.id, title: section.label, content })
  }

  // Unit 32C: the search box. `paint` runs after each change of the query.
  const search = createSettingsSearch({ panels: contents, onChange: () => paint() })
  panels.appendChild(search.emptyElement)

  body.append(nav, panels)
  dialog.append(header, search.element, body)
  backdrop.appendChild(dialog)

  let opener: HTMLElement | null = null

  // The ids of the sections that showed in the last paint with a query.
  let shownInSearch = new Set<string>()

  // Shows the selected section and marks its button in the list. With a
  // query, it shows every section that has a match, and the list holds only
  // those sections. This function alone sets the `hidden` attribute of a
  // panel. The search hides rows with its own class (`settings-search.ts`).
  function paint(): void {
    const selected = state.selected()
    const verdict = search.verdict()
    const searching = verdict.active
    const nowShown = new Set<string>()
    for (const section of sections) {
      const matched = verdict.sections.find((entry) => entry.id === section.id)?.shown === true
      const shown = searching ? matched : section.id === selected
      const button = navButtons.get(section.id)
      if (section.id === selected && (!searching || matched)) button?.setAttribute("aria-current", "true")
      else button?.removeAttribute("aria-current")
      navItems.get(section.id)?.classList.toggle(SEARCH_HIDDEN_CLASS, searching && !matched)
      const panel = panelElements.get(section.id)
      if (panel) panel.hidden = !shown
      if (shown) nowShown.add(section.id)
      // WHY only a new section with a query: `onShow` changes the text of its
      // section, the search sees that change and paints again, and an
      // `onShow` on each paint would not stop.
      if (shown && (!searching || !shownInSearch.has(section.id))) section.onShow?.()
    }
    shownInSearch = searching ? nowShown : new Set()
    backdrop.dataset["section"] = selected ?? ""
    backdrop.dataset["search"] = searching ? "on" : "off"
    backdrop.dataset["searchSections"] = String(searching ? verdict.sectionCount : sections.length)
    backdrop.dataset["searchItems"] = String(verdict.itemCount)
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
    search.clear()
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
      // Unit 32C: a box with text clears first. An empty box keeps the old
      // meaning of Escape.
      if (searchEscapeAction(search.query()) === "clear") {
        search.clear()
        // A control in a section that the clear hides loses the focus.
        const active = document.activeElement
        if (!(active instanceof HTMLElement) || !dialog.contains(active) || active.getClientRects().length === 0) search.input.focus()
        return
      }
      close()
      return
    }
    const items = focusables()
    const active = document.activeElement
    const index = nextFocusIndex(items.length, active instanceof HTMLElement ? items.indexOf(active) : -1, event.shiftKey)
    if (index === null) return
    event.preventDefault()
    items[index]?.focus()
  })

  closeButton.addEventListener("click", close)

  // Unit 32C: Cmd+F (Ctrl+F elsewhere) puts the caret in the search box
  // while the dialog is open. WHY a capture listener on the document: it
  // runs before the find of the editor (`find-replace-panel.ts`, a `window`
  // listener) and before the find of the browser. A palette or a picker above
  // the dialog keeps its own keys.
  document.addEventListener(
    "keydown",
    (event) => {
      if (!state.isOpen() || !isFindKey(event, isMac)) return
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body && !dialog.contains(active)) return
      event.preventDefault()
      event.stopPropagation()
      search.focus()
    },
    true,
  )

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target !== backdrop) return
    event.preventDefault()
    close()
  })

  return {
    element: backdrop,

    open(sectionId?: string): void {
      const wasOpen = state.isOpen()
      // An open at a named section shows that section, so the box empties.
      if (sectionId !== undefined) search.clear()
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
