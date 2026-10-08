import { NodeSelection, Plugin, PluginKey, type Selection } from "@milkdown/kit/prose/state"
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view"
import { $prose } from "@milkdown/kit/utils"
import { stopUndoCapturing } from "../collab/undo-boundary"
import { isClosed } from "../folding/fold-logic"
import { foldPluginKey } from "../folding/fold-plugin"
import { dropIntoToggle } from "./toggle-commands"

// Unit 30B (user request): a block that the user drags with the block
// handle of Crepe onto the title of a closed toggle goes to the end of its
// body, and the toggle stays closed. While the pointer is on such a title,
// the whole toggle gets `x-toggle-drop-target` (a frame and a tint,
// `folding/folding.css`), and the drop line of Crepe hides
// (`x-toggle-dropping` on the parent of the editor), so the page shows one
// clear target. A drop in
// an open body keeps the drop line of Crepe and its place.
//
// WHY `handleDOMEvents.drop` and not `handleDrop`: the drop line plugin of
// Crepe (`prosemirror-drop-indicator`) is an earlier plugin and takes every
// drop in its `handleDrop`. A DOM handler runs before every `handleDrop`.

const toggleDropKey = new PluginKey<number | null>("x-editor-toggle-drop")

const DROPPING_CLASS = "x-toggle-dropping"

// The position of the closed toggle whose title is under the pointer, or
// null. A toggle inside the dragged block is no target.
function closedToggleAt(view: EditorView, event: DragEvent): number | null {
  const target = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null
  const title = target?.closest(".x-toggle-title")
  if (!title || !view.dom.contains(title)) return null
  let pos: number
  try {
    pos = view.posAtDOM(title, 0)
  } catch {
    return null
  }
  // The title is the first child of its toggle.
  const $pos = view.state.doc.resolve(pos)
  if ($pos.depth < 2) return null
  const togglePos = $pos.before($pos.depth - 1)
  const fold = foldPluginKey.getState(view.state)
  const toggle = fold?.targets.find((candidate) => candidate.pos === togglePos && candidate.kind === "toggle")
  if (!fold || !toggle || !isClosed(toggle, fold.folded)) return null
  const moved = draggedSelection(view)
  if (moved && moved.from <= togglePos && togglePos < moved.to) return null
  return togglePos
}

// The selection that a drag of this editor takes with it: the node of the
// block handle, or else the selection of the editor (a drag of text).
// WHY the cast: the types of `prosemirror-view` leave out `node`, which
// ProseMirror and the block handle of Milkdown set and read.
function draggedSelection(view: EditorView): Selection | null {
  if (!view.dragging) return null
  const node = (view.dragging as { node?: unknown }).node
  return node instanceof NodeSelection ? node : view.state.selection
}

function show(view: EditorView, pos: number | null): void {
  view.dom.parentElement?.classList.toggle(DROPPING_CLASS, pos !== null)
  if (toggleDropKey.getState(view.state) !== pos) view.dispatch(view.state.tr.setMeta(toggleDropKey, pos))
}

export function createToggleDropPlugin(): Plugin<number | null> {
  return new Plugin<number | null>({
    key: toggleDropKey,
    state: {
      init: () => null,
      apply: (tr, value) => {
        const meta = tr.getMeta(toggleDropKey) as number | null | undefined
        if (meta !== undefined) return meta
        return value === null || !tr.docChanged ? value : null
      },
    },
    props: {
      decorations(state) {
        const pos = toggleDropKey.getState(state)
        const node = pos === null || pos === undefined ? null : state.doc.nodeAt(pos)
        return node && pos !== null && pos !== undefined ? DecorationSet.create(state.doc, [Decoration.node(pos, pos + node.nodeSize, { class: "x-toggle-drop-target" })]) : null
      },
      handleDOMEvents: {
        dragover: (view, event) => {
          // Only a drag of this editor (the block handle, or a selection).
          show(view, view.dragging ? closedToggleAt(view, event) : null)
          return false
        },
        dragleave: (view, event) => {
          if (!(event.relatedTarget instanceof Node) || !view.dom.contains(event.relatedTarget)) show(view, null)
          return false
        },
        dragend: (view) => {
          show(view, null)
          return false
        },
        drop: (view, event) => {
          // Unit 30C: every drop of a block is an undo step of its own,
          // also the drop of Crepe in an open body
          // (`collab/undo-boundary.ts`).
          stopUndoCapturing(view.state)
          const pos = view.dragging ? closedToggleAt(view, event) : null
          show(view, null)
          const dragging = view.dragging
          if (pos === null || !dragging) return false
          // The rule of ProseMirror: Alt (Ctrl on Windows and Linux) makes a
          // copy, and any other drag of a moving block moves it.
          const copy = !dragging.move || (/Mac|iPhone|iPad/.test(navigator.platform) ? event.altKey : event.ctrlKey)
          const tr = dropIntoToggle(view.state, pos, dragging.slice, copy ? null : draggedSelection(view))
          if (!tr) return false
          event.preventDefault()
          view.dragging = null
          view.focus()
          view.dispatch(tr)
          stopUndoCapturing(view.state)
          return true
        },
      },
    },
  })
}

export const toggleDropPlugin = $prose(() => createToggleDropPlugin())
