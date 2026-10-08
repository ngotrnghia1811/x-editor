import { RangeSetBuilder, StateEffect } from "@codemirror/state"
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view"
import {
  DEFAULT_INDENT_GUIDES,
  guideColumns,
  guideStyleSheet,
  guideUnit,
  INDENT_GUIDES_CLASSES,
  INDENT_GUIDES_PROPERTIES,
  INDENT_GUIDES_STORAGE_KEY,
  indentGuidesStyle,
  isDefaultIndentGuides,
  needsGuideUnit,
  normalizeIndentGuides,
  parseStoredIndentGuides,
  sameIndentGuides,
  serializeIndentGuides,
  type IndentGuides,
} from "./indent-guides-logic"

// Unit 28C: the indent guides of this machine (`indent-guides-logic.ts`
// holds the rules), stored in `localStorage` (`x-editor.indent-guides`).
// `main.ts` creates the setting once. It puts classes on `<html>` for
// the guides of the rich editor (`indent-guides.css`), and
// `indentGuidesExtension` draws the guides of the Markdown source and of
// each code block (CodeMirror). Unit 30A: the options of the guides also
// set custom properties on `<html>`, a style sheet for the page rulers and
// the most lines, and, in the two grid modes, the width of one step.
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
  root: {
    classList: { toggle(name: string, force: boolean): unknown }
    style: { setProperty(name: string, value: string): void; removeProperty(name: string): unknown }
  }
  // Puts the text of the style sheet on the page, or takes the sheet away
  // for an empty text.
  styleSheet: (text: string) => void
  // Starts to measure one space of the text font, and calls `report` with
  // its width in px at the start and after each change. Returns the stop.
  measureSpace: (report: (width: number) => void) => () => void
}

// The style element of the page for `guideStyleSheet`.
function pageStyleSheet(text: string): void {
  const id = "x-indent-guides-sheet"
  let element = document.getElementById(id)
  if (text === "") {
    element?.remove()
    return
  }
  if (!element) {
    element = document.createElement("style")
    element.id = id
    document.head.append(element)
  }
  if (element.textContent !== text) element.textContent = text
}

// WHY a hidden element and a `ResizeObserver`: a space of the text font
// changes with the theme, the font size, the letter spacing, and a late
// font load, and the observer sees each of them with no other code.
function pageMeasureSpace(report: (width: number) => void): () => void {
  const count = 8
  const probe = document.createElement("span")
  probe.className = "x-guide-probe"
  probe.setAttribute("aria-hidden", "true")
  probe.textContent = " ".repeat(count)
  document.body.append(probe)
  const read = (): void => report(probe.getBoundingClientRect().width / count)
  const observer = new ResizeObserver(read)
  observer.observe(probe)
  read()
  return () => {
    observer.disconnect()
    probe.remove()
  }
}

export function createIndentGuidesSetting(
  options: IndentGuidesOptions = { storage: () => window.localStorage, root: document.documentElement, styleSheet: pageStyleSheet, measureSpace: pageMeasureSpace },
): IndentGuidesSetting {
  const listeners = new Set<(value: IndentGuides) => void>()
  let value = DEFAULT_INDENT_GUIDES
  try {
    value = parseStoredIndentGuides(options.storage().getItem(INDENT_GUIDES_STORAGE_KEY))
  } catch {
    // Blocked storage only means the defaults.
  }
  let space: number | null = null
  let stopMeasure: (() => void) | null = null

  const apply = (): void => {
    if (needsGuideUnit(value) && !stopMeasure) {
      stopMeasure = options.measureSpace((width) => {
        if (width === space) return
        space = width
        paint()
      })
    } else if (!needsGuideUnit(value) && stopMeasure) {
      stopMeasure()
      stopMeasure = null
      space = null
    }
    paint()
  }

  function paint(): void {
    const style = indentGuidesStyle(value, space === null ? null : guideUnit(value.step, space))
    for (const name of INDENT_GUIDES_PROPERTIES) {
      const entry = style.properties[name]
      if (entry === undefined) options.root.style.removeProperty(name)
      else options.root.style.setProperty(name, entry)
    }
    for (const name of INDENT_GUIDES_CLASSES) options.root.classList.toggle(name, style.classes.includes(name))
    options.styleSheet(guideStyleSheet(value))
  }
  apply()

  function change(next: IndentGuides): void {
    const normal = normalizeIndentGuides(next)
    if (sameIndentGuides(normal, value)) return
    value = normal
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

// The guides of the visible lines. "Page rulers" draws its lines with CSS
// on each line (`guideStyleSheet`), so it needs no marks.
function buildGuides(view: EditorView, value: IndentGuides | null): DecorationSet {
  if (!value || !value.on || value.mode === "rulers") return Decoration.none
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    let pos = from
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos)
      for (const offset of guideColumns(line.text, value.step, undefined, value.max)) builder.add(line.from + offset, line.from + offset + 1, guideMark)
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
