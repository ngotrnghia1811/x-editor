import { editorViewCtx } from "@milkdown/kit/core"
import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx"
import { chainCommands } from "@milkdown/kit/prose/commands"
import { NodeSelection, Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view"
import { $prose, $useKeymap } from "@milkdown/kit/utils"
import { ySyncPluginKey } from "y-prosemirror"
import { ownUndoStep, stopUndoCapturing } from "../collab/undo-boundary"
import {
  dropTargetAt,
  insertColumns,
  nodeSelectionOf,
  normalizeInto,
  removeEmptiedColumns,
  removeEmptyColumn,
  sideDropTransaction,
  widthsTransaction,
  type DropTarget,
} from "./columns-commands"
import {
  COLUMN_NODE_NAME,
  COLUMNS_NODE_NAME,
  GAP_PX,
  dragWidths,
  gridTemplate,
  isNarrow,
  percentOfDrag,
  sideOfBlock,
  type DropSide,
} from "./columns-logic"
import { columnsSchemaPlugins } from "./columns-schema"

// Unit 36A: the DOM part of the column layout. The rules are in
// `columns-logic.ts` and `columns-commands.ts`. This file only reads the
// pointer, draws, and dispatches.
//
// Four jobs:
// - The layout: a grid on each row, a grip between the columns, and the
//   class `x-columns-narrow` on the editor below 600 px (Q-A 24.4 c).
// - The gap drag: the width of two neighbours changes, and one transaction
//   saves it on pointer up.
// - The side drop: a block that the user drags with the block handle onto
//   the left or right strip of another block (Q-A 24.3).
// - The block handle inside a row.

export const columnsPluginKey = new PluginKey<ColumnsState>("x-editor-columns")

const DROPPING_CLASS = "x-columns-dropping"
const NARROW_CLASS = "x-columns-narrow"
const LINE_CLASS = "x-columns-drop-line"

// ---------------------------------------------------------------------------
// The layout: decorations

// The widths of a gap drag that is under way. WHY plugin state and not a
// style on the row: ProseMirror watches the DOM of its nodes. A class or a
// style that the code sets on the row makes it read the row again and draw
// the row new, and the grip under the pointer goes away.
interface Preview {
  pos: number
  widths: (number | null)[]
}

interface ColumnsState {
  preview: Preview | null
}

interface PreviewMeta {
  preview: Preview | null
}

function layoutDecorations(state: EditorState, preview: Preview | null): DecorationSet {
  const decorations: Decoration[] = []
  state.doc.descendants((node, pos) => {
    if (node.isTextblock) return false
    if (node.type.name !== COLUMNS_NODE_NAME) return true
    const widths: (number | null)[] = []
    node.forEach((column) => {
      const width = column.attrs["width"]
      widths.push(typeof width === "number" ? width : null)
    })
    const resizing = preview !== null && preview.pos === pos && preview.widths.length === widths.length
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        style: `grid-template-columns: ${gridTemplate(resizing ? preview.widths : widths)}`,
        "data-columns": String(node.childCount),
        ...(resizing ? { class: "x-columns-resizing" } : {}),
      }),
    )
    // A grip between each two columns. It is a track of the grid, so it
    // takes no part of the columns.
    node.forEach((_column, offset, index) => {
      if (index === 0) return
      decorations.push(
        Decoration.widget(pos + 1 + offset, (view, getPos) => createGap(view, getPos), {
          side: -1,
          key: `x-column-gap:${pos}:${index}`,
          // WHY: the pointer events of the grip are ours, not those of ProseMirror.
          stopEvent: () => true,
          ignoreSelection: true,
        }),
      )
    })
    return false
  })
  return DecorationSet.create(state.doc, decorations)
}

// ---------------------------------------------------------------------------
// The gap drag

function createGap(view: EditorView, getPos: () => number | undefined): HTMLElement {
  const gap = document.createElement("div")
  gap.className = "x-column-gap"
  gap.contentEditable = "false"
  gap.setAttribute("role", "separator")
  gap.setAttribute("aria-orientation", "vertical")
  gap.setAttribute("aria-label", "Change the width of the columns")
  const grip = document.createElement("div")
  grip.className = "x-column-gap-grip"
  gap.append(grip)
  gap.addEventListener("pointerdown", (event) => startGapDrag(view, getPos, gap, event))
  return gap
}

function startGapDrag(view: EditorView, getPos: () => number | undefined, gap: HTMLElement, event: PointerEvent): void {
  if (event.button !== 0 || !view.editable) return
  const pos = getPos()
  const row = gap.parentElement
  if (pos === undefined || !row) return
  const $pos = view.state.doc.resolve(pos)
  const layout = $pos.parent
  if (layout.type.name !== COLUMNS_NODE_NAME) return
  const gapIndex = $pos.index() - 1
  const widths: (number | null)[] = []
  layout.forEach((column) => {
    const width = column.attrs["width"]
    widths.push(typeof width === "number" ? width : null)
  })
  // The width of the tracks that hold the columns, with no grips.
  const tracks = row.getBoundingClientRect().width - GAP_PX * (layout.childCount - 1)
  if (tracks <= 0) return

  event.preventDefault()
  const startX = event.clientX
  const layoutPos = $pos.before()
  let current: (number | null)[] = widths
  try {
    gap.setPointerCapture(event.pointerId)
  } catch {
    // A pointer that is gone gives no capture. The listeners on the window still work.
  }
  gap.classList.add("x-column-gap-active")

  const preview = (value: Preview | null): Transaction => view.state.tr.setMeta(columnsPluginKey, { preview: value } satisfies PreviewMeta)
  const move = (next: PointerEvent): void => {
    current = dragWidths(widths, gapIndex, percentOfDrag(next.clientX - startX, tracks))
    view.dispatch(preview({ pos: layoutPos, widths: current }))
  }
  const finish = (apply: boolean): void => {
    window.removeEventListener("pointermove", move)
    window.removeEventListener("pointerup", up)
    window.removeEventListener("pointercancel", cancel)
    window.removeEventListener("keydown", key, true)
    if (gap.hasPointerCapture(event.pointerId)) gap.releasePointerCapture(event.pointerId)
    gap.classList.remove("x-column-gap-active")
    // One transaction saves the widths and ends the preview. A drag with no
    // change, or a cancel, only ends the preview.
    const tr = apply ? widthsTransaction(view.state, layoutPos, current) : null
    stopUndoCapturing(view.state)
    view.dispatch((tr ?? view.state.tr).setMeta(columnsPluginKey, { preview: null } satisfies PreviewMeta))
    stopUndoCapturing(view.state)
  }
  const up = (): void => finish(true)
  const cancel = (): void => finish(false)
  const key = (keyEvent: KeyboardEvent): void => {
    if (keyEvent.key !== "Escape") return
    keyEvent.preventDefault()
    keyEvent.stopPropagation()
    finish(false)
  }
  window.addEventListener("pointermove", move)
  window.addEventListener("pointerup", up)
  window.addEventListener("pointercancel", cancel)
  window.addEventListener("keydown", key, true)
}

// ---------------------------------------------------------------------------
// The side drop

interface SideTarget {
  target: DropTarget
  side: DropSide
  rect: DOMRect
}

// The selection that a drag of this editor takes with it. The block handle
// of Crepe puts the node in `view.dragging`.
// WHY the cast: the types of `prosemirror-view` leave out `node`.
function draggedNode(view: EditorView): NodeSelection | null {
  if (!view.dragging) return null
  return nodeSelectionOf((view.dragging as { node?: unknown }).node)
}

// WHY: the block handle of Milkdown looks one level up for the first block
// of a parent (made for the first paragraph of a list item). In a column it
// finds the column, so a drag would take the whole column. The user means
// the first block of the column, so the drag takes that block.
function dragTheFirstBlock(view: EditorView): void {
  const dragging = view.dragging
  const node = draggedNode(view)
  if (!dragging || !node || node.node.type.name !== COLUMN_NODE_NAME) return
  if (!node.node.firstChild) return
  const selection = NodeSelection.create(view.state.doc, node.from + 1)
  view.dragging = { slice: selection.content(), move: dragging.move, node: selection } as typeof dragging
}

function sideTargetAt(view: EditorView, event: DragEvent): SideTarget | null {
  if (!view.dragging) return null
  dragTheFirstBlock(view)
  const hit = view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (!hit || hit.inside < 0) return null
  const target = dropTargetAt(view.state.doc, hit.inside)
  if (!target) return null
  const pos = target.kind === "wrap" ? target.pos : target.columnPos
  const dom = view.nodeDOM(pos)
  if (!(dom instanceof HTMLElement)) return null
  const rect = dom.getBoundingClientRect()
  const side = sideOfBlock(rect.left, rect.right, event.clientX)
  if (!side) return null
  // The same test as the drop, so the line shows only where a drop works.
  const dragging = view.dragging
  if (!sideDropTransaction(view.state, target, side, dragging.slice, copyOf(dragging, event) ? null : draggedNode(view))) return null
  return { target, side, rect }
}

// The rule of ProseMirror: Alt (Ctrl on Windows and Linux) makes a copy.
function copyOf(dragging: { move: boolean }, event: DragEvent): boolean {
  return !dragging.move || (/Mac|iPhone|iPad/.test(navigator.platform) ? event.altKey : event.ctrlKey)
}

let line: HTMLElement | null = null

function showLine(view: EditorView, side: SideTarget | null): void {
  view.dom.parentElement?.classList.toggle(DROPPING_CLASS, side !== null)
  if (!side) {
    line?.remove()
    line = null
    return
  }
  if (!line) {
    line = document.createElement("div")
    line.className = LINE_CLASS
    document.body.append(line)
  }
  line.style.left = `${(side.side === "left" ? side.rect.left : side.rect.right) - 1.5}px`
  line.style.top = `${side.rect.top}px`
  line.style.height = `${side.rect.height}px`
}

// ---------------------------------------------------------------------------
// The block handle inside a row

// WHY: the block handle of Milkdown finds the block under the pointer at the
// horizontal CENTER of the editor (`block-service.ts`, `#mousemoveCallback`).
// In a row, the center is the gap between two columns, so the handle never
// showed for a block in a column. The plugin keeps the last pointer position
// and, for the one call of the handle with the center and the same height as
// the pointer, asks for the real position. A call of any other code, and a
// pointer outside a row, keep the answer of ProseMirror.
interface Pointer {
  x: number
  y: number
  inRow: boolean
}

function patchPosAtCoords(view: EditorView, pointer: () => Pointer | null): () => void {
  const original = view.posAtCoords.bind(view)
  const patched: EditorView["posAtCoords"] = (coords) => {
    const last = pointer()
    if (last?.inRow && !view.dragging && coords.top === last.y) {
      const rect = view.dom.getBoundingClientRect()
      if (Math.abs(coords.left - (rect.left + rect.width / 2)) < 1) return original({ left: last.x, top: last.y })
    }
    return original(coords)
  }
  const holder = view as { posAtCoords: EditorView["posAtCoords"] }
  holder.posAtCoords = patched
  return () => {
    delete (holder as Partial<typeof holder>).posAtCoords
  }
}

// ---------------------------------------------------------------------------
// The plugin

export function createColumnsPlugin(): Plugin {
  let last: Pointer | null = null
  return new Plugin<ColumnsState>({
    key: columnsPluginKey,
    state: {
      init: () => ({ preview: null }),
      apply: (tr, value) => {
        const meta = tr.getMeta(columnsPluginKey) as PreviewMeta | undefined
        if (meta) return { preview: meta.preview }
        // An edit during a drag moves the row, and the preview with it.
        return value.preview && tr.docChanged ? { preview: { pos: tr.mapping.map(value.preview.pos), widths: value.preview.widths } } : value
      },
    },
    view(view) {
      const restore = patchPosAtCoords(view, () => last)
      // WHY a native listener in the capture phase and not `handleDOMEvents`:
      // the block plugin reads `pointermove` in its own `handleDOMEvents`, which
      // runs before the handlers of this later plugin, and its throttle runs
      // the first call at once. The position must be set before that call.
      const remember = (event: PointerEvent): void => {
        const target = event.target instanceof Element ? event.target : null
        last = { x: event.clientX, y: event.clientY, inRow: Boolean(target?.closest(".x-columns")) }
      }
      view.dom.addEventListener("pointermove", remember, true)
      const watch = (): void => {
        view.dom.classList.toggle(NARROW_CLASS, isNarrow(view.dom.getBoundingClientRect().width, window.innerWidth))
      }
      const observer = new ResizeObserver(watch)
      observer.observe(view.dom)
      // WHY the window too: the iPad rule reads the window (`isNarrow`).
      window.addEventListener("resize", watch)
      watch()
      return {
        destroy() {
          observer.disconnect()
          window.removeEventListener("resize", watch)
          view.dom.removeEventListener("pointermove", remember, true)
          restore()
          showLine(view, null)
          view.dom.classList.remove(NARROW_CLASS)
        },
      }
    },
    props: {
      decorations: (state) => layoutDecorations(state, columnsPluginKey.getState(state)?.preview ?? null),
      handleDOMEvents: {
        dragover: (view, event) => {
          showLine(view, sideTargetAt(view, event))
          return false
        },
        dragleave: (view, event) => {
          if (!(event.relatedTarget instanceof Node) || !view.dom.contains(event.relatedTarget)) showLine(view, null)
          return false
        },
        dragend: (view) => {
          showLine(view, null)
          return false
        },
        drop: (view, event) => {
          const side = sideTargetAt(view, event)
          showLine(view, null)
          const dragging = view.dragging
          if (!side || !dragging) return false
          const tr = sideDropTransaction(view.state, side.target, side.side, dragging.slice, copyOf(dragging, event) ? null : draggedNode(view))
          if (!tr) return false
          event.preventDefault()
          view.dragging = null
          view.focus()
          stopUndoCapturing(view.state)
          view.dispatch(tr)
          stopUndoCapturing(view.state)
          return true
        },
      },
    },
    // The rules d and e (Q-A 24.5): an empty column goes away, a row with
    // one column turns back into blocks, no row in a row.
    // WHY not for a change from another machine: that machine ran the same
    // rules, and its repair comes with its change. A second repair here
    // would make a second change for the same fault.
    appendTransaction: (transactions, old, state) => {
      if (!transactions.some((tr) => tr.docChanged)) return null
      const local = transactions.some((tr) => tr.docChanged && !(tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin)
      if (!local) return null
      // A block that a drag took out of a column takes the column with it.
      const tr = state.tr
      const emptied = removeEmptiedColumns(tr, old.doc, transactions)
      const repaired = normalizeInto(tr)
      return emptied || repaired ? tr : null
    },
  })
}

export const columnsPlugin = $prose(() => createColumnsPlugin())

// ---------------------------------------------------------------------------
// Insert, keys, menu

// WHY priority 60: the Backspace of Milkdown has priority 50.
export const columnsKeymap = $useKeymap("xEditorColumnsKeymap", {
  RemoveEmptyColumn: {
    shortcuts: "Backspace",
    priority: 60,
    command: () => ownUndoStep(chainCommands(removeEmptyColumn)),
  },
})

// Inserts a row of `count` columns at the caret. Returns false when the
// caret is in a column. The slash menu and the palette call it.
export function insertColumnsBlock(ctx: Ctx, count: number): boolean {
  const view = ctx.get(editorViewCtx)
  const done = insertColumns(view.state, (tr) => view.dispatch(tr), count)
  if (done) view.focus()
  return done
}

// The icon of the slash menu item: `count` boxes side by side.
export function columnsMenuIcon(count: number): string {
  const gap = 2
  const inner = 17
  const width = (inner - gap * (count - 1)) / count
  const boxes = Array.from({ length: count }, (_value, index) => `<rect x="${(3.5 + index * (width + gap)).toFixed(2)}" y="4.5" width="${width.toFixed(2)}" height="15" rx="1.5"/>`).join("")
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${boxes}</svg>`
}

export const columnsPlugins: MilkdownPlugin[] = [...columnsSchemaPlugins, columnsKeymap, columnsPlugin].flat()
