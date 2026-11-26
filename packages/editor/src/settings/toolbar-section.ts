import { withFloatingButton } from "../toolbar/floating-prefs"
import { type ToolbarEntryInfo, toolbarEntryInfos } from "../toolbar/toolbar-entries"
import { moveButton, withHidden } from "../toolbar/toolbar-layout"
import type { ToolbarPrefs } from "../toolbar/toolbar-prefs"
import type { SettingsSection } from "./settings-registry"
import { attachToolbarDrag } from "./toolbar-drag"

// Unit 38A: the "Toolbar" section of Settings. Two lists, like Settings,
// Toolbar in x-pdf: the buttons of the bar, and the buttons of the floating
// toolbar. Each row has a grip (drag it, or press Alt and an arrow key), the
// icon, the name, and a Show switch. The choices live on this device
// (`toolbar/toolbar-prefs.ts`).

export const TOOLBAR_SECTION_ID = "toolbar"

const GRIP_GLYPH = "\u283F"

interface ListRow {
  row: HTMLElement
  grip: HTMLButtonElement
  show: HTMLInputElement
}

interface ListSpec {
  // The accessible prefix of the Show switch: "Show" or "Show floating".
  showLabel: string
  order: () => readonly string[]
  isShown: (id: string) => boolean
  setShown: (id: string, shown: boolean) => void
  setOrder: (order: string[]) => void
  move: (id: string, target: string, place: "before" | "after") => void
}

export function createToolbarSection(prefs: ToolbarPrefs): SettingsSection {
  const infos = toolbarEntryInfos()
  const root = document.createElement("div")
  root.className = "x-settings-toolbar"

  const note = document.createElement("p")
  note.className = "x-settings-note"
  note.textContent =
    "Drag the grip to arrange the buttons. On an iPad, hold the grip first. To move a button with keys, press Alt and an arrow key on its grip. Turn a button off to hide it. A shortcut still works when its button is hidden."

  const barHeading = document.createElement("h3")
  barHeading.className = "x-toolbar-section-heading"
  barHeading.textContent = "Toolbar buttons"
  const barList = document.createElement("div")
  barList.className = "x-toolbar-list"
  barList.dataset["toolbarList"] = "bar"
  barList.setAttribute("role", "list")
  barList.setAttribute("aria-label", "Toolbar buttons")

  const floatingHeading = document.createElement("h3")
  floatingHeading.className = "x-toolbar-section-heading"
  floatingHeading.textContent = "Floating toolbar"
  const floatingNote = document.createElement("p")
  floatingNote.className = "x-settings-note"
  floatingNote.textContent =
    "The floating toolbar stays above the page. It is off by default. Drag its grip to move it. It has its own list of buttons."
  const floatingSwitchRow = document.createElement("label")
  floatingSwitchRow.className = "x-settings-row x-toolbar-floating-switch"
  const floatingSwitch = document.createElement("input")
  floatingSwitch.type = "checkbox"
  floatingSwitch.className = "x-toolbar-floating-enabled"
  floatingSwitch.setAttribute("aria-label", "Show the floating toolbar")
  floatingSwitchRow.append(floatingSwitch, document.createTextNode("Show the floating toolbar"))
  const floatingList = document.createElement("div")
  floatingList.className = "x-toolbar-list"
  floatingList.dataset["toolbarList"] = "floating"
  floatingList.setAttribute("role", "list")
  floatingList.setAttribute("aria-label", "Floating toolbar buttons")

  const resetRow = document.createElement("div")
  resetRow.className = "x-settings-row x-toolbar-reset-row"
  const reset = document.createElement("button")
  reset.type = "button"
  reset.className = "x-settings-button x-toolbar-reset"
  reset.textContent = "Reset"
  reset.title = "Restore the default order and show every button"
  reset.setAttribute("aria-label", "Reset the toolbar")
  resetRow.append(reset)

  root.append(note, barHeading, barList, floatingHeading, floatingNote, floatingSwitchRow, floatingList, resetRow)

  function createRow(info: ToolbarEntryInfo, spec: ListSpec): ListRow {
    const row = document.createElement("div")
    row.className = "x-toolbar-list-row"
    row.setAttribute("role", "listitem")
    row.dataset["toolbarRow"] = info.id
    const grip = document.createElement("button")
    grip.type = "button"
    grip.className = "x-toolbar-grip"
    grip.dataset["toolbarGrip"] = "true"
    grip.textContent = GRIP_GLYPH
    grip.setAttribute("aria-label", `Move ${info.name}`)
    grip.title = "Drag to move. Hold first on an iPad. Alt and an arrow key move it too."
    const icon = document.createElement("span")
    icon.className = "x-toolbar-list-icon"
    icon.setAttribute("aria-hidden", "true")
    icon.textContent = info.icon
    const name = document.createElement("span")
    name.className = "x-toolbar-list-name"
    name.textContent = info.name
    const label = document.createElement("label")
    label.className = "x-toolbar-list-show"
    const show = document.createElement("input")
    show.type = "checkbox"
    show.setAttribute("aria-label", `${spec.showLabel} ${info.name}`)
    label.append(show)
    show.addEventListener("change", () => spec.setShown(info.id, show.checked))
    row.append(grip, icon, name, label)
    return { row, grip, show }
  }

  function createList(list: HTMLElement, spec: ListSpec): () => void {
    const rows = new Map<string, ListRow>()
    attachToolbarDrag({
      list,
      scroller: () => root.closest<HTMLElement>(".x-settings-panels"),
      order: spec.order,
      onMove: spec.move,
      onReorder: (order, id) => {
        spec.setOrder(order)
        // WHY: the rows move in the DOM, and the grip must keep the focus.
        rows.get(id)?.grip.focus()
      },
    })
    return function paint(): void {
      const order = spec.order()
      const hadFocus = list.contains(document.activeElement) ? document.activeElement : null
      for (const id of order) {
        const info = infos.get(id)
        if (info === undefined) continue
        let entry = rows.get(id)
        if (entry === undefined) {
          entry = createRow(info, spec)
          rows.set(id, entry)
        }
        list.append(entry.row)
        entry.show.checked = spec.isShown(id)
      }
      if (hadFocus instanceof HTMLElement && document.activeElement !== hadFocus) hadFocus.focus()
    }
  }

  const paintBar = createList(barList, {
    showLabel: "Show",
    order: () => prefs.get().order,
    isShown: (id) => !prefs.get().hidden.includes(id),
    setShown: (id, shown) => prefs.setHidden(withHidden(prefs.get().hidden, id, !shown)),
    setOrder: (order) => prefs.setOrder(order),
    move: (id, target, place) => prefs.setOrder(moveButton(prefs.get().order, id, target, place)),
  })

  const paintFloating = createList(floatingList, {
    showLabel: "Show floating",
    order: () => prefs.get().floating.order,
    isShown: (id) => prefs.get().floating.buttons.includes(id),
    setShown: (id, shown) => prefs.setFloating(withFloatingButton(prefs.get().floating, id, shown)),
    setOrder: (order) => prefs.setFloating({ ...prefs.get().floating, order }),
    move: (id, target, place) => prefs.setFloating({ ...prefs.get().floating, order: moveButton(prefs.get().floating.order, id, target, place) }),
  })

  floatingSwitch.addEventListener("change", () => prefs.setFloating({ ...prefs.get().floating, enabled: floatingSwitch.checked }))
  reset.addEventListener("click", () => prefs.reset())

  function paint(): void {
    paintBar()
    paintFloating()
    floatingSwitch.checked = prefs.get().floating.enabled
    floatingList.dataset["enabled"] = String(prefs.get().floating.enabled)
  }

  prefs.subscribe(paint)
  paint()

  return { id: TOOLBAR_SECTION_ID, label: "Toolbar", render: () => root, onShow: paint }
}
