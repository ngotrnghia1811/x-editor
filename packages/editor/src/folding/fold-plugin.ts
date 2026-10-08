import type { Node as ProseNode } from "@milkdown/kit/prose/model"
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state"
import { ReplaceStep } from "@milkdown/kit/prose/transform"
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view"
import { $prose, $useKeymap } from "@milkdown/kit/utils"
import { ownUndoStep } from "../collab/undo-boundary"
import { FOLD_TOGGLE_SHORTCUT, TOGGLE_BLOCK_SHORTCUT } from "../editor/shortcuts"
import {
  foldsHiding,
  foldTargets,
  hasContent,
  headingKeys,
  hiddenRangeAt,
  hiddenRanges,
  isClosed,
  legacyOpenToggles,
  openTarget,
  outermostFoldHiding,
  remapFolded,
  targetAt,
  type FoldTarget,
  type Range,
  type StoredFolds,
} from "./fold-logic"

// Unit 28C: the folds of the rich editor (`fold-logic.ts` holds the rules).
// The plugin draws a fold with decorations only, so the Yjs document, the
// Markdown, the export, the copy, and the other machines never see it:
// - `x-foldable` on each block that can fold, `x-folded` on a folded one.
//   The arrow is a `::before` of the block (`folding.css`), so no widget
//   sits in the text and the caret never meets one.
// - `x-fold-hidden` on each block that a fold hides (`display: none` on the
//   screen, shown again in print).
// - `data-x-fold-marker` on the first line of a folded heading or item,
//   for example "3 blocks", drawn as an `::after`.
// - `x-fold-caret` on the block of the caret, which shows its arrow with no
//   pointer over it.

export const foldPluginKey = new PluginKey<FoldState>("x-editor-folds")

// A transaction with this meta asks the plugin to unfold every fold that
// hides its selection. The search, the find panel, Go to heading, and the
// link reveal need no meta: a selection that a transaction scrolls into
// view unfolds its folds too (see `appendTransaction`).
export const FOLD_REVEAL_META = "x-editor-fold-reveal"

// Unit 30B: `workspace/document-session.ts` sends a transaction with this
// meta right after the stored document binds. A store from Unit 28C that
// still waits for content (`migrate`) moves to the new format then, with
// the document as it is. WHY: before, a document that was empty at the
// load kept the old list, and the first toggle that the user made later
// counted as an old open toggle, so it showed open one time.
export const FOLD_LOADED_META = "x-editor-fold-loaded"

export type FoldAction =
  | { type: "toggle"; key: string }
  | { type: "fold"; keys: readonly string[] }
  | { type: "unfold-all" }
  | { type: "reveal"; pos: number }

export interface FoldState {
  // The set of keys of the document: the folded headings and items, and
  // the open toggles (`fold-logic.ts`).
  readonly folded: ReadonlySet<string>
  readonly targets: readonly FoldTarget[]
  readonly hidden: readonly Range[]
  readonly decorations: DecorationSet
  // Unit 29A: the closed toggles of a store from Unit 28C, until the
  // document has content and the migration runs. Null after that.
  readonly legacy: ReadonlySet<string> | null
  // True from the state of the migration on, so the view saves the store in
  // the new format once, even when the set of keys stays the same.
  readonly migrated: boolean
}

// The fold store of the open document on this machine. With no host, the
// folds live only until the editor closes.
export interface FoldHost {
  load(): StoredFolds
  save(keys: readonly string[]): void
  // Runs after each change of the folds, for example for the line numbers.
  onChange?(): void
}

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false
  for (const key of left) if (!right.has(key)) return false
  return true
}

function buildDecorations(doc: ProseNode, targets: readonly FoldTarget[], folded: ReadonlySet<string>): DecorationSet {
  const decorations: Decoration[] = []
  for (const target of targets) {
    const isFolded = isClosed(target, folded)
    decorations.push(Decoration.node(target.pos, target.end, { class: isFolded ? "x-foldable x-folded" : "x-foldable", "data-x-fold": isFolded ? "closed" : "open" }))
    if (!isFolded) continue
    if (target.markerText.length > 0) {
      decorations.push(Decoration.node(target.marker.from, target.marker.to, { class: "x-fold-marker", "data-x-fold-marker": target.markerText }))
    }
    for (const range of target.hidden) decorations.push(Decoration.node(range.from, range.to, { class: "x-fold-hidden" }))
  }
  return DecorationSet.create(doc, decorations)
}

function stateFor(
  doc: ProseNode,
  targets: readonly FoldTarget[],
  folded: ReadonlySet<string>,
  legacy: ReadonlySet<string> | null,
  migrated: boolean,
): FoldState {
  return { folded, targets, hidden: hiddenRanges(targets, folded), decorations: buildDecorations(doc, targets, folded), legacy, migrated }
}

// Unit 29A: the migration of a store from Unit 28C, when the document has
// content. Null when nothing is to do.
function migrate(doc: ProseNode, targets: readonly FoldTarget[], folded: ReadonlySet<string>, legacy: ReadonlySet<string> | null): Set<string> | null {
  if (legacy === null || !hasContent(doc)) return null
  return new Set([...folded, ...legacyOpenToggles(targets, legacy)])
}

function applyAction(state: FoldState, action: FoldAction): Set<string> {
  const next = new Set(state.folded)
  if (action.type === "toggle") {
    // A heading or an item folds or unfolds, and a toggle opens or closes.
    if (next.has(action.key)) next.delete(action.key)
    else next.add(action.key)
  } else if (action.type === "fold") {
    for (const key of action.keys) next.add(key)
  } else if (action.type === "unfold-all") {
    for (const target of state.targets) openTarget(next, target.key)
  } else {
    // A reveal opens the blocks that hide the position, the outer ones
    // too, one round at a time, until nothing hides it.
    for (let round = 0; round < 32; round += 1) {
      const hiding = foldsHiding(state.targets, next, action.pos)
      if (hiding.length === 0) break
      for (const key of hiding) openTarget(next, key)
    }
  }
  return next
}

function selectionPos(state: EditorState): number {
  return state.selection instanceof NodeSelection ? state.selection.from : state.selection.head
}

function isHidden(state: FoldState, editorState: EditorState): Range | null {
  if (state.hidden.length === 0) return null
  const { from, to, head } = editorState.selection
  return hiddenRangeAt(state.hidden, from, to, editorState.selection instanceof NodeSelection ? from + 1 : head)
}

// True for a paste, a drop, or a transaction that replaces the whole
// document. `y-prosemirror` and the `replaceAll` of Milkdown replace the
// whole document in one step.
function isArrival(tr: Transaction): boolean {
  if (!tr.docChanged) return false
  const event = tr.getMeta("uiEvent") as unknown
  if (tr.getMeta("paste") === true || event === "paste" || event === "drop") return true
  return tr.steps.some((step, index) => step instanceof ReplaceStep && step.from === 0 && step.to === (tr.docs[index]?.content.size ?? -1))
}

export function createFoldPlugin(host: FoldHost | null): Plugin<FoldState> {
  return new Plugin<FoldState>({
    key: foldPluginKey,
    state: {
      init: (_config, editorState) => {
        const targets = foldTargets(editorState.doc)
        const stored = host?.load() ?? { keys: [], legacyClosedToggles: null }
        const keys = new Set(stored.keys)
        const legacy = stored.legacyClosedToggles === null ? null : new Set(stored.legacyClosedToggles)
        const migrated = migrate(editorState.doc, targets, keys, legacy)
        return migrated ? stateFor(editorState.doc, targets, migrated, null, true) : stateFor(editorState.doc, targets, keys, legacy, false)
      },
      apply: (tr, value, _old, editorState) => {
        const action = tr.getMeta(foldPluginKey) as FoldAction | undefined
        let targets = value.targets
        let folded: ReadonlySet<string> = value.folded
        let legacy = value.legacy
        let migrated = value.migrated
        if (legacy !== null && tr.getMeta(FOLD_LOADED_META) === true && !tr.docChanged) {
          const next = new Set([...folded, ...legacyOpenToggles(targets, legacy)])
          return stateFor(editorState.doc, targets, next, null, true)
        }
        if (!tr.docChanged && !action) return value
        if (tr.docChanged) {
          targets = foldTargets(editorState.doc)
          folded = remapFolded(value.folded, value.targets, targets, (pos) => {
            const result = tr.mapping.mapResult(pos, 1)
            return result.deleted ? null : result.pos
          })
          const next = migrate(editorState.doc, targets, folded, legacy)
          if (next) {
            folded = next
            legacy = null
            migrated = true
          }
        }
        if (action) folded = applyAction({ ...value, targets, folded }, action)
        if (!tr.docChanged && sameSet(folded, value.folded)) return value
        return stateFor(editorState.doc, targets, sameSet(folded, value.folded) ? value.folded : folded, legacy, migrated)
      },
    },
    // The caret never stays in a hidden block:
    // - A selection that a program put there (the search, the find panel,
    //   Go to heading, a link or tag reveal, an edit such as Enter at the
    //   end of a folded heading) unfolds the folds that hide it. Such a
    //   transaction scrolls its selection into view, changes the document,
    //   or carries `FOLD_REVEAL_META`.
    // - Any other selection (an arrow key, a click) skips the hidden blocks
    //   in the direction of the move.
    appendTransaction: (transactions, oldState, newState) => {
      const value = foldPluginKey.getState(newState)
      if (!value) return null
      const hidden = isHidden(value, newState)
      if (!hidden) return null
      // Unit 29A: a paste, a drop, and a replace of the whole document (the
      // Yjs binding, a remote edit, an import) never open a block. WHY: the
      // caret lands at the end of the new content, which is often the body
      // of a new toggle, and a new toggle starts closed.
      const arrived = transactions.some((tr) => isArrival(tr))
      const reveal = !arrived && transactions.some((tr) => tr.docChanged || tr.scrolledIntoView || tr.getMeta(FOLD_REVEAL_META) === true)
      if (reveal) return newState.tr.setMeta(foldPluginKey, { type: "reveal", pos: selectionPos(newState) } satisfies FoldAction).scrollIntoView()
      const forward = newState.selection.head >= oldState.selection.head
      const doc = newState.doc
      const ahead = forward ? Selection.findFrom(doc.resolve(hidden.to), 1, true) : Selection.findFrom(doc.resolve(hidden.from), -1, true)
      const back = forward ? Selection.findFrom(doc.resolve(hidden.from), -1, true) : Selection.findFrom(doc.resolve(hidden.to), 1, true)
      const target = ahead ?? back
      return target ? newState.tr.setSelection(target) : null
    },
    props: {
      decorations(state) {
        const value = foldPluginKey.getState(state)
        if (!value) return null
        const target = targetAt(value.targets, state.selection.head)
        // The arrow of the block of the caret shows with no pointer: the
        // heading or the first line of the item or the toggle.
        const owner = target && state.selection.head >= target.marker.from && state.selection.head <= target.marker.to ? target : null
        return owner ? value.decorations.add(state.doc, [Decoration.node(owner.pos, owner.end, { class: "x-fold-caret" })]) : value.decorations
      },
      handleDOMEvents: {
        mousedown: (view, event) => handleArrowPress(view, event),
      },
    },
    view: () => {
      let last: ReadonlySet<string> | null = null
      let savedMigration = false
      return {
        update(view) {
          const value = foldPluginKey.getState(view.state)
          if (!value) return
          // Unit 29A: the first state after the migration saves the store
          // in the new format, so the next load reads no old list.
          const migratedNow = value.migrated && !savedMigration
          if (value.folded === last && !migratedNow) return
          const first = last === null
          last = value.folded
          if (migratedNow) savedMigration = true
          if (first && !migratedNow) return
          host?.save([...value.folded])
          host?.onChange?.()
        },
      }
    },
  })
}

// The element that draws the arrow of a block: the heading, the list item,
// or the title of a toggle block.
function arrowOwner(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const title = target.closest(".x-toggle-title")
  if (title instanceof HTMLElement && title.parentElement?.classList.contains("x-foldable")) return title
  const block = target.closest(".x-foldable")
  return block instanceof HTMLElement ? block : null
}

// A press on the arrow, which sits left of the box of its block, folds or
// unfolds the block. WHY the place and not a button element: the arrow is
// a `::before`, and a press on a `::before` reaches its element. A press in
// the box of the block places the caret as before. The touch screen of the
// iPad sends a `mousedown` after a tap too.
function handleArrowPress(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  const owner = arrowOwner(event.target)
  if (!owner) return false
  const box = owner.getBoundingClientRect()
  // The arrow is left of the box, on the first line. Unit 30B: the place
  // comes from the style of the arrow, because the arrow of a nested list
  // item sits further left (`folding.css`). A press 2 px around it counts.
  const arrow = getComputedStyle(owner, "::before")
  const arrowLeft = box.left + (Number.parseFloat(arrow.left) || -24)
  const arrowRight = arrowLeft + (Number.parseFloat(arrow.width) || 22)
  const firstLine = Math.min(box.height, 40)
  if (event.clientX >= Math.max(box.left, arrowRight + 2) || event.clientX < arrowLeft - 2 || event.clientY < box.top || event.clientY > box.top + firstLine) return false
  const block = owner.classList.contains("x-toggle-title") ? (owner.parentElement as HTMLElement) : owner
  const value = foldPluginKey.getState(view.state)
  if (!value) return false
  const target = value.targets.find((candidate) => view.nodeDOM(candidate.pos) === block) ?? null
  if (!target) return false
  event.preventDefault()
  toggleFold(view, target)
  return true
}

// Folds or unfolds one block. A fold that hides the caret puts the
// caret at the end of the first line of the block.
function toggleFold(view: EditorView, target: FoldTarget): void {
  const value = foldPluginKey.getState(view.state)
  if (!value) return
  const folding = !isClosed(target, value.folded)
  const tr = view.state.tr.setMeta(foldPluginKey, { type: "toggle", key: target.key } satisfies FoldAction)
  const head = view.state.selection.head
  if (folding && target.hidden.some((range) => head > range.from && head < range.to)) tr.setSelection(TextSelection.create(tr.doc, target.caretPos))
  view.dispatch(tr)
}

// The command "Fold or unfold the block at the cursor". False when the
// cursor is in no block that can fold.
export function toggleFoldAtCursor(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const value = foldPluginKey.getState(state)
  if (!value) return false
  const target = targetAt(value.targets, state.selection.head)
  if (!target) return false
  if (!dispatch) return true
  const folding = !isClosed(target, value.folded)
  const tr = state.tr.setMeta(foldPluginKey, { type: "toggle", key: target.key } satisfies FoldAction)
  if (folding) tr.setSelection(TextSelection.create(tr.doc, target.caretPos)).scrollIntoView()
  dispatch(tr)
  return true
}

// Unit 30B: Cmd+Enter (Ctrl+Enter on Ubuntu), like Notion. From the block
// of the caret outward, the first block that can act does:
// - a task item (the innermost list item only) ticks or unticks its
//   checkbox. A task item with sub-items ticks too, as in Notion.
// - a list item with sub-items folds or unfolds.
// - a heading with a section folds or unfolds, when the caret is in the
//   heading itself.
// - a toggle block opens or closes. A close that hides the caret puts it
//   at the end of the title.
// False in a table and in a code block, so their own Mod-Enter (ExitTable
// of Milkdown, `exitCode`) runs, and false when no block acts.
export function toggleBlockAtCursor(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const value = foldPluginKey.getState(state)
  const { $head } = state.selection
  for (let depth = $head.depth; depth >= 0; depth -= 1) {
    const node = $head.node(depth)
    if (node.type.name === "table" || node.type.spec.code) return false
  }
  let innermostItem = true
  for (let depth = $head.depth; depth > 0; depth -= 1) {
    const node = $head.node(depth)
    const pos = $head.before(depth)
    const name = node.type.name
    if (name === "list_item" && innermostItem && typeof node.attrs["checked"] === "boolean") {
      if (dispatch) dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs["checked"] }))
      return true
    }
    if (name === "list_item") innermostItem = false
    if (name !== "list_item" && name !== "toggle_block" && !(name === "heading" && depth === $head.depth)) continue
    const target = value?.targets.find((candidate) => candidate.pos === pos) ?? null
    if (!target || !value) continue
    if (!dispatch) return true
    const tr = state.tr.setMeta(foldPluginKey, { type: "toggle", key: target.key } satisfies FoldAction)
    const head = state.selection.head
    if (!isClosed(target, value.folded) && target.hidden.some((range) => head > range.from && head < range.to)) tr.setSelection(TextSelection.create(tr.doc, target.caretPos))
    dispatch(tr.scrollIntoView())
    return true
  }
  return false
}

// "Fold all headings". The caret goes to the end of the outermost heading
// that hides it.
export function foldAllHeadings(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const value = foldPluginKey.getState(state)
  if (!value) return false
  const keys = headingKeys(value.targets)
  if (keys.length === 0) return false
  if (!dispatch) return true
  const tr = state.tr.setMeta(foldPluginKey, { type: "fold", keys } satisfies FoldAction)
  const next = new Set([...value.folded, ...keys])
  const owner = outermostFoldHiding(value.targets, next, state.selection.head)
  if (owner) tr.setSelection(TextSelection.create(tr.doc, owner.caretPos))
  dispatch(tr)
  return true
}

// "Unfold all": the headings, the items, and the toggle blocks.
export function unfoldAll(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const value = foldPluginKey.getState(state)
  if (!value || !hasFolds(state)) return false
  if (dispatch) dispatch(state.tr.setMeta(foldPluginKey, { type: "unfold-all" } satisfies FoldAction))
  return true
}

// Enter at the end of the first line of a folded list item makes a new
// item after it, and the fold stays. WHY: the default Enter splits the item
// and moves its hidden sub-items into the new item. Enter at the end of a
// folded heading keeps the default: the new paragraph belongs to the
// section of the heading, so the fold opens (`appendTransaction`).
export function enterAfterFold(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const value = foldPluginKey.getState(state)
  if (!value || !state.selection.empty) return false
  const head = state.selection.head
  const target = value.targets.find((candidate) => candidate.kind === "item" && value.folded.has(candidate.key) && candidate.caretPos === head)
  if (!target) return false
  const paragraph = state.schema.nodes["paragraph"]
  const item = state.schema.nodes["list_item"]
  const block = paragraph && item ? item.createAndFill(null, paragraph.create()) : null
  if (!block) return false
  if (!dispatch) return true
  const tr = state.tr.insert(target.end, block)
  tr.setSelection(TextSelection.near(tr.doc.resolve(target.end + 1), 1)).scrollIntoView()
  dispatch(tr)
  return true
}

// True when one block of the document can fold.
export function hasFoldTargets(state: EditorState): boolean {
  return (foldPluginKey.getState(state)?.targets.length ?? 0) > 0
}

// True when one block is folded or closed now.
export function hasFolds(state: EditorState): boolean {
  const value = foldPluginKey.getState(state)
  return value ? value.targets.some((target) => isClosed(target, value.folded)) : false
}

export const foldPlugin = (host: FoldHost | null) => $prose(() => createFoldPlugin(host))

// `editor/shortcuts.ts` holds the keys and the reason each was chosen.
export const foldKeymap = $useKeymap("xEditorFoldKeymap", {
  ToggleFold: {
    shortcuts: FOLD_TOGGLE_SHORTCUT,
    command: () => toggleFoldAtCursor,
  },
  // WHY priority 60: Mod-Enter of Milkdown (ExitTable) and of ProseMirror
  // (`exitCode`) have the default priority 50. This command runs first and
  // returns false in a table and in a code block, so theirs run there.
  // Unit 30C: a tick of a task is an undo step of its own
  // (`collab/undo-boundary.ts`).
  ToggleBlock: {
    shortcuts: TOGGLE_BLOCK_SHORTCUT,
    priority: 60,
    command: () => ownUndoStep(toggleBlockAtCursor),
  },
  // WHY priority 60: the Enter of Milkdown has the default priority 50.
  EnterAfterFold: {
    shortcuts: "Enter",
    priority: 60,
    command: () => enterAfterFold,
  },
})

export const foldPlugins = (host: FoldHost | null) => [foldPlugin(host), foldKeymap].flat()
