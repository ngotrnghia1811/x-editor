import { RangeSetBuilder, StateEffect } from "@codemirror/state"
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view"
import {
  DEFAULT_INDENT_GUIDES,
  guideColumns,
  INDENT_GUIDES_STORAGE_KEY,
  isDefaultIndentGuides,
  parseStoredIndentGuides,
  serializeIndentGuides,
  type IndentGuides,
} from "./indent-guides-logic"

// Unit 28C: the indent guides of this machine (`indent-guides-logic.ts`
// holds the rules), stored in `localStorage` (`x-editor.indent-guides`).
// `main.ts` creates the setting once. It puts two classes on `<html>` for
// the guides of the rich editor (`indent-guides.css`), and
// `indentGuidesExtension` draws the guides of the Markdown source and of
// each code block (CodeMirror).
export interface IndentGuidesSetting {
  get(): IndentGuides
  set(value: IndentGuides): void
  reset(): void
  isDefault(): boolean
  subscribe(listener: (value: IndentGuides) => void): () => void
}

// The class of `<html>` while the guides are on, and while the guides of
// the nested lists are on too.
export const GUIDES_ON_CLASS = "x-indent-guides"
export const GUIDES_LISTS_CLASS = "x-indent-guides-lists"

export interface IndentGuidesOptions {
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">
  root: { classList: { toggle(name: string, force: boolean): unknown } }
}

export function createIndentGuidesSetting(
  options: IndentGuidesOptions = { storage: () => window.localStorage, root: document.documentElement },
): IndentGuidesSetting {
  const listeners = new Set<(value: IndentGuides) => void>()
  let value = DEFAULT_INDENT_GUIDES
  try {
    value = parseStoredIndentGuides(options.storage().getItem(INDENT_GUIDES_STORAGE_KEY))
  } catch {
    // Blocked storage only means the defaults.
  }
  const apply = (): void => {
    options.root.classList.toggle(GUIDES_ON_CLASS, value.on)
    options.root.classList.toggle(GUIDES_LISTS_CLASS, value.on && value.lists)
  }
  apply()

  function change(next: IndentGuides): void {
    if (next.on === value.on && next.step === value.step && next.lists === value.lists) return
    value = { on: next.on, step: next.step, lists: next.lists }
    apply()
    try {
      const text = serializeIndentGuides(value)
      if (text === null) options.storage().removeItem(INDENT_GUIDES_STORAGE_KEY)
      else options.storage().setItem(INDENT_GUIDES_STORAGE_KEY, text)
    } catch {
      // See above.
    }
    for (const listener of listeners) listener(value)
  }

  return {
    get: () => value,
    set: change,
    reset: () => change(DEFAULT_INDENT_GUIDES),
    isDefault: () => isDefaultIndentGuides(value),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// The setting of the page, for the code blocks of Crepe, whose CodeMirror
// options (`code-block/code-mirror-config.ts`) exist before `main.ts` runs.
let shared: IndentGuidesSetting | null = null

export function setSharedIndentGuides(setting: IndentGuidesSetting | null): void {
  shared = setting
}

const refreshGuides = StateEffect.define<null>()

const guideMark = Decoration.mark({ class: "cm-x-indent-guide" })

function buildGuides(view: EditorView, value: IndentGuides | null): DecorationSet {
  if (!value || !value.on) return Decoration.none
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    let pos = from
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos)
      for (const offset of guideColumns(line.text, value.step)) builder.add(line.from + offset, line.from + offset + 1, guideMark)
      pos = line.to + 1
    }
  }
  return builder.finish()
}

// The guides of a CodeMirror editor: a thin line at the left edge of each
// character that starts an indent step. `setting` gives the setting of the
// page, or null for none. Only the lines in view get guides, so a long
// source costs no more than a short one.
export function indentGuidesExtension(setting: () => IndentGuidesSetting | null = () => shared) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      private readonly unsubscribe: () => void
      constructor(view: EditorView) {
        const current = setting()
        this.decorations = buildGuides(view, current?.get() ?? null)
        this.unsubscribe = current?.subscribe(() => view.dispatch({ effects: refreshGuides.of(null) })) ?? (() => undefined)
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshGuides)))) {
          this.decorations = buildGuides(update.view, setting()?.get() ?? null)
        }
      }
      destroy(): void {
        this.unsubscribe()
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
}
