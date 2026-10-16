import { Compartment, type Extension } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { isStyleAttribute, STYLE_ATTRIBUTES } from "./code-mirror-remeasure-logic"

// Unit 32C: CodeMirror measures the height of its lines when it draws, when
// its text changes, and when the box of its text changes size. A change of
// the theme, the Text font, the Code font, the font size, or the line height
// changes the height of each line through CSS only. The code block (Crepe)
// and the Markdown source then keep the old heights of their lines, so the
// line numbers (the gutter) stay at the old heights, up to 8.41 px apart per
// line in a code block, and 184 px in all in the source of 17 lines at 24 px.
//
// Two facts about CodeMirror 6.43 explain why `view.requestMeasure()` alone
// was not enough:
// - The code block grows with its lines, so a new line height changes the
//   height of its box, and a measure did read the new heights there, but
//   only when one was asked for.
// - The source has a fixed height (`height: 100%`), so the height of its
//   content box does not change with the line height. CodeMirror then does
//   not measure the size of a line again (`measureTextSize`), and keeps the
//   old line height in its height map, also after a resize, a key, and a
//   scroll. CodeMirror measures the content again only after a change of its
//   theme, after a draw, and when the fonts of the page finish loading.
//
// WHY a change of the theme of each view: a view that holds an extension with
// `EditorView.theme` marks its content for a new measure when that extension
// changes (`update.startState.facet(theme) != update.state.facet(theme)`),
// the same step that CodeMirror takes when the fonts finish loading. It needs
// no internal property. `remeasureExtension()` goes into every CodeMirror
// editor of the app: the code blocks (`code-mirror-config.ts`) and the
// Markdown source (`view-mode/source-view.ts`). The two empty themes below
// take turns, so each call changes the theme.
//
// WHY one watcher on `<html>` and not a call in each setting: every one of
// these settings ends in a change of the `style`, the `class`, or a `data-x-*`
// attribute of `<html>` (`themes.ts`, `page-setup/page-setup.ts`,
// `page-setup/theme-choice.ts`), and a new setting of this kind needs no
// extra call.

const slot = new Compartment()
const tickA: Extension = EditorView.theme({})
const tickB: Extension = EditorView.theme({})

// Goes into the extensions of a CodeMirror editor that `remeasure` can reach.
export function remeasureExtension(): Extension {
  return slot.of(tickA)
}

// Makes one editor measure its lines again. Returns false for an editor that
// has no `remeasureExtension()`. That editor only gets `requestMeasure()`,
// which does not measure a line again in every case.
export function remeasure(view: EditorView): boolean {
  const current = slot.get(view.state)
  if (current === undefined) {
    view.requestMeasure()
    return false
  }
  view.dispatch({ effects: slot.reconfigure(current === tickA ? tickB : tickA) })
  return true
}

// Makes every CodeMirror editor on the page measure again. Returns the number
// of editors that it reached.
export function remeasureCodeMirrors(root: ParentNode = document): number {
  let count = 0
  for (const element of root.querySelectorAll<HTMLElement>(".cm-editor")) {
    const view = EditorView.findFromDOM(element)
    if (!view) continue
    remeasure(view)
    count += 1
  }
  return count
}

// Starts the watcher. One frame after the last change, the editors measure
// again. Returns the function that stops it.
export function watchCodeMirrorMeasure(target: HTMLElement = document.documentElement): () => void {
  let frame = 0
  const schedule = (): void => {
    if (frame !== 0) return
    frame = requestAnimationFrame(() => {
      frame = 0
      remeasureCodeMirrors()
    })
  }
  const observer = new MutationObserver((mutations) => {
    if (mutations.some((mutation) => isStyleAttribute(mutation.attributeName))) schedule()
  })
  observer.observe(target, { attributes: true, attributeFilter: [...STYLE_ATTRIBUTES] })
  // A web font that finishes loading changes the width and the height of
  // the text with no change of an attribute.
  document.fonts?.addEventListener("loadingdone", schedule)
  return () => {
    observer.disconnect()
    document.fonts?.removeEventListener("loadingdone", schedule)
    if (frame !== 0) cancelAnimationFrame(frame)
    frame = 0
  }
}
