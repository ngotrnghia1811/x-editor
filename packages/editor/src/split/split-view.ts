// Unit 38C: the panes of the split view, as DOM. The rules (layouts, sizes,
// the fold of a narrow window) live in `split-logic.ts`, and `main.ts` decides
// which document and which view mode each pane holds. This module only builds
// the pane elements, puts them in a grid, and draws the lines between them.
//
// WHY the panes keep the SAME element ids as the page had before (`#document-row`,
// `#source-root`, `#editor-column`, `#title-root`, `#editor-root`): about 15
// style sheets, the print sheet, and the browser checks select them by id.
// With two or more panes, the page holds duplicate ids on purpose. A selector
// by id still matches each of them. The code never calls `getElementById` for
// these ids. It reads the elements from the `PaneView` object. A Single layout
// has one pane, so its ids are unique, as they were before this unit.
import { type SplitLayout, clampFraction, dragFraction, gridTracks, stepFraction } from "./split-logic"

// The width of the line between two panes, in px.
export const GUTTER_PX = 6

export interface PaneView {
  // The `.x-pane` box. It holds the document row and the empty hint.
  readonly element: HTMLElement
  // The part of `#toolbar-root` that belongs to this pane. The session of the
  // pane builds its toolbar, its status row, and its find panel here. Only the
  // active pane shows its part, so the one toolbar acts on the active pane.
  readonly toolbarRoot: HTMLElement
  readonly documentRow: HTMLElement
  readonly sourceRoot: HTMLElement
  readonly editorColumn: HTMLElement
  readonly titleRoot: HTMLElement
  readonly editorRoot: HTMLElement
  // A small bar in `toolbarRoot` for a pane with no document. It holds the
  // layout button, so the user can always change the layout.
  readonly emptyBar: HTMLElement
  // Shows the hint "Pick a document" and hides the document row, or the
  // reverse. An empty pane holds no editor.
  setEmpty(empty: boolean): void
  destroy(): void
}

export interface Arrangement {
  // The layout on screen (`displayLayout`).
  shown: SplitLayout
  panes: readonly PaneView[]
  // The indexes of `panes` on screen, in screen order (`visiblePanes`).
  visible: readonly number[]
  active: number
  // The saved size of the first column and of the first row, from 0.2 to 0.8.
  col: number
  row: number
  // True while a narrow window folds the layout. The sizes of a folded grid
  // are not saved, so the saved sizes come back on a wide window.
  folded: boolean
}

export interface SplitViewOptions {
  mainRoot: HTMLElement
  // The grid. `#split-root`.
  host: HTMLElement
  // `#toolbar-root`.
  toolbarHost: HTMLElement
  // The line under "Pick a document" in an empty pane.
  emptyHint: string
  // A click or a focus inside a pane. Called often, so it must be cheap when
  // the pane is already active.
  onActivate: (pane: PaneView) => void
  // The button of an empty pane.
  onPick: (pane: PaneView) => void
  // The user ended a drag or a key step on a line. Not called for a folded grid.
  onSizes: (sizes: { col: number; row: number }) => void
  // The width of a pane in px, after each change of its size. Not called while
  // the pane has no box (Single layout, or a pane that is away).
  onPaneSize: (pane: PaneView, width: number) => void
}

export interface SplitView {
  createPane(): PaneView
  arrange(arrangement: Arrangement): void
  destroy(): void
}

type Axis = "col" | "row"

function node(tag: string, className: string, id?: string): HTMLElement {
  const element = document.createElement(tag)
  element.className = className
  if (id !== undefined) element.id = id
  return element
}

export function createSplitView(options: SplitViewOptions): SplitView {
  const { host, mainRoot, toolbarHost } = options
  const panes = new Set<PaneView>()
  const sizes = { col: 0.5, row: 0.5, fold: 0.5 }
  let shown: SplitLayout = "single"
  let folded = false

  const paneObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const pane = [...panes].find((candidate) => candidate.element === entry.target)
      if (!pane) continue
      const { width, height } = entry.contentRect
      if (width === 0 || height === 0) continue
      pane.element.style.setProperty("--x-pane-height", `${Math.round(height)}px`)
      options.onPaneSize(pane, width)
    }
  })

  const colGutter = makeGutter("col")
  const rowGutter = makeGutter("row")
  host.append(colGutter, rowGutter)

  function fractionOf(axis: Axis): number {
    return folded ? sizes.fold : sizes[axis]
  }

  function setFraction(axis: Axis, value: number): void {
    const next = clampFraction(value)
    if (folded) sizes.fold = next
    else sizes[axis] = next
    applyTracks()
  }

  function applyTracks(): void {
    const columns = gridTracks(fractionOf("col"), GUTTER_PX)
    const rows = gridTracks(fractionOf("row"), GUTTER_PX)
    const one = "minmax(0, 1fr)"
    host.style.gridTemplateColumns = shown === "1x2" || shown === "2x2" ? columns : one
    host.style.gridTemplateRows = shown === "2x1" || shown === "2x2" ? rows : one
    for (const [gutter, axis] of [
      [colGutter, "col"],
      [rowGutter, "row"],
    ] as const) {
      gutter.setAttribute("aria-valuenow", String(Math.round(fractionOf(axis) * 100)))
    }
  }

  function makeGutter(axis: Axis): HTMLElement {
    const gutter = node("div", `x-gutter x-gutter-${axis}`)
    gutter.setAttribute("role", "separator")
    gutter.setAttribute("aria-orientation", axis === "col" ? "vertical" : "horizontal")
    gutter.setAttribute("aria-label", axis === "col" ? "Change the width of the left and right panes" : "Change the height of the top and bottom panes")
    gutter.setAttribute("aria-valuemin", "20")
    gutter.setAttribute("aria-valuemax", "80")
    gutter.tabIndex = 0
    gutter.dataset["axis"] = axis

    let drag: { startPos: number; total: number; start: number } | null = null
    const position = (event: PointerEvent): number => (axis === "col" ? event.clientX : event.clientY)

    gutter.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      const rect = host.getBoundingClientRect()
      drag = {
        startPos: position(event),
        total: (axis === "col" ? rect.width : rect.height) - GUTTER_PX,
        start: fractionOf(axis),
      }
      gutter.setPointerCapture(event.pointerId)
      gutter.classList.add("is-dragging")
    })
    gutter.addEventListener("pointermove", (event) => {
      if (!drag) return
      setFraction(axis, dragFraction(drag.start, position(event) - drag.startPos, drag.total))
    })
    const end = (): void => {
      if (!drag) return
      drag = null
      gutter.classList.remove("is-dragging")
      persist()
    }
    gutter.addEventListener("pointerup", end)
    gutter.addEventListener("pointercancel", end)
    gutter.addEventListener("keydown", (event) => {
      const back = axis === "col" ? "ArrowLeft" : "ArrowUp"
      const forward = axis === "col" ? "ArrowRight" : "ArrowDown"
      if (event.key !== back && event.key !== forward) return
      event.preventDefault()
      setFraction(axis, stepFraction(fractionOf(axis), event.key === back ? -1 : 1))
      persist()
    })
    return gutter
  }

  function persist(): void {
    if (folded) return
    options.onSizes({ col: sizes.col, row: sizes.row })
  }

  function createPane(): PaneView {
    const element = node("div", "x-pane")
    const empty = node("div", "x-pane-empty")
    const pick = node("button", "x-pane-pick") as HTMLButtonElement
    pick.type = "button"
    pick.textContent = "Pick a document"
    const hint = node("p", "x-pane-hint")
    hint.textContent = options.emptyHint
    empty.append(pick, hint)

    const documentRow = node("div", "", "document-row")
    documentRow.dataset["viewMode"] = "editor"
    const sourceRoot = node("div", "", "source-root")
    const editorColumn = node("div", "", "editor-column")
    const titleRoot = node("div", "", "title-root")
    const editorRoot = node("div", "", "editor-root")
    editorColumn.append(titleRoot, editorRoot)
    documentRow.append(sourceRoot, editorColumn)
    element.append(empty, documentRow)

    const toolbarRoot = node("div", "x-pane-toolbar")
    const emptyBar = node("div", "x-toolbar x-pane-empty-bar")
    emptyBar.hidden = true

    const pane: PaneView = {
      element,
      toolbarRoot,
      documentRow,
      sourceRoot,
      editorColumn,
      titleRoot,
      editorRoot,
      emptyBar,
      setEmpty(value: boolean): void {
        element.classList.toggle("is-empty", value)
        emptyBar.hidden = !value
        // WHY the bar leaves the DOM: it carries the class x-toolbar. A hidden
        // copy before the real toolbar would be the first x-toolbar of the
        // page, and every script and style that picks the first one would miss.
        if (value) toolbarRoot.append(emptyBar)
        else emptyBar.remove()
      },
      destroy(): void {
        paneObserver.unobserve(element)
        panes.delete(pane)
        element.remove()
        toolbarRoot.remove()
      },
    }

    // WHY the capture phase: a click inside the editor must make the pane
    // active before the editor handles it, so a toolbar button that the user
    // presses next already acts on this pane. `focusin` covers the keyboard.
    // The "Pick a document" button activates the pane in its click handler.
    // A pane switch on pointer down could move the button before the click.
    element.addEventListener(
      "pointerdown",
      (event) => {
        if (event.target instanceof Element && event.target.closest(".x-pane-pick")) return
        options.onActivate(pane)
      },
      true,
    )
    element.addEventListener("focusin", (event) => {
      if (event.target instanceof Element && event.target.closest(".x-pane-pick")) return
      options.onActivate(pane)
    })
    pick.addEventListener("click", () => {
      options.onActivate(pane)
      options.onPick(pane)
    })

    panes.add(pane)
    host.append(element)
    toolbarHost.append(toolbarRoot)
    paneObserver.observe(element)
    return pane
  }

  // The grid cell of the slot `slot` of a layout, in the tracks that include
  // the line: column 1 and 3, row 1 and 3, with the line at 2.
  function cellOf(layout: SplitLayout, slot: number): { column: number; row: number } {
    if (layout === "1x2") return { column: slot === 0 ? 1 : 3, row: 1 }
    if (layout === "2x1") return { column: 1, row: slot === 0 ? 1 : 3 }
    if (layout === "2x2") return { column: slot % 2 === 0 ? 1 : 3, row: slot < 2 ? 1 : 3 }
    return { column: 1, row: 1 }
  }

  function arrange(arrangement: Arrangement): void {
    shown = arrangement.shown
    folded = arrangement.folded
    sizes.col = clampFraction(arrangement.col)
    sizes.row = clampFraction(arrangement.row)
    const split = shown !== "single"
    mainRoot.classList.toggle("is-split", split)
    host.dataset["layout"] = shown
    host.classList.toggle("is-folded", folded)
    applyTracks()

    arrangement.panes.forEach((pane, index) => {
      const slot = arrangement.visible.indexOf(index)
      const away = slot < 0
      const active = index === arrangement.active
      pane.element.classList.toggle("is-away", away)
      pane.element.classList.toggle("is-active-pane", active)
      pane.toolbarRoot.classList.toggle("is-active-pane", active)
      if (away) {
        pane.element.style.gridColumn = ""
        pane.element.style.gridRow = ""
        return
      }
      const cell = cellOf(shown, slot)
      pane.element.style.gridColumn = split ? String(cell.column) : ""
      pane.element.style.gridRow = split ? String(cell.row) : ""
    })
    colGutter.hidden = !(shown === "1x2" || shown === "2x2")
    rowGutter.hidden = !(shown === "2x1" || shown === "2x2")
    // WHY the span depends on the layout: a layout with one row has one row
    // track only, and a span of three would add two implicit rows.
    colGutter.style.gridColumn = "2"
    colGutter.style.gridRow = shown === "2x2" ? "1 / 4" : "1"
    rowGutter.style.gridRow = "2"
    rowGutter.style.gridColumn = shown === "2x2" ? "1 / 4" : "1"
  }

  return {
    createPane,
    arrange,
    destroy(): void {
      paneObserver.disconnect()
      for (const pane of [...panes]) pane.destroy()
      colGutter.remove()
      rowGutter.remove()
    },
  }
}
