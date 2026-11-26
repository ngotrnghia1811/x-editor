import { editorViewCtx, parserCtx, serializerCtx } from "@milkdown/kit/core"
import type { Ctx } from "@milkdown/kit/ctx"
import { TextSelection } from "@milkdown/kit/prose/state"
import type { Node as PMNode } from "@milkdown/kit/prose/model"
import type { EditorView } from "@milkdown/kit/prose/view"
import type * as Y from "yjs"
import { readFrontmatterExtrasFromMeta } from "../collab/frontmatter-sync"
import { buildExportContent } from "../file-transfer/export-content"
import { FOLD_REVEAL_META } from "../folding/fold-plugin"
import type { ThemeState } from "../themes"
import { countBlocks, docPointToPos, docPointsOf, offsetInText, positionAtRatio, offsetAtRatio, textBeforePositions, type DocPoint } from "./caret-map"
import type { SourceSync } from "./source-sync"
import type { SourceView } from "./source-view"
import { showsEditor, showsSource, type ViewMode } from "./view-mode-logic"

// Unit 32B: the caret and the scroll position stay when the user changes the
// view mode, in all six directions between Editor, Source, and Side by side.
//
// The flow, in the order that the page runs it (`view-mode.ts` `set`):
// 1. `capture(from, to)` runs before the page shows the new mode. It reads
//    the caret and the line that the user looks at in the pane that the user
//    works in. It maps both to the other pane (`caret-map.ts`).
// 2. The listeners run: the source gets the document text (`source-sync.ts`)
//    and the focus moves.
// 3. `restore()` runs after both. It puts the caret and the selection into
//    the pane that shows the place now, and scrolls the line to the height
//    that it had on the screen.
// WHY this order: the source text is written in step 2, and the offset in it
// exists only after that. The page layout changes in step 2 as well, so the
// heights are read in step 3.

// The distance in pixels that the line may stay off its old height.
const SETTLE_PIXELS = 1
// The wait before each new measure of the height, in milliseconds. The first
// pass runs at once.
const SETTLE_DELAYS_MS = [0, 16, 60, 150, 300, 600, 900]
// The depth below the top of the visible text where the line to keep is
// read. WHY not 0: a line that shows only a few pixels under the toolbar is not
// the line that the user looks at.
export const TOP_PROBE_PIXELS = 12
// The lowest place on the screen where a line is still easy to read.
const BOTTOM_MARGIN = 24
// A source text longer than this many characters uses the ratio of the places
// in the text and not the parser. WHY: the parse of the text with the markers
// took a median of 308 ms for 183,892 characters (10,000 lines of headings and
// short paragraphs), which is about 1.7 ms for 1,000 characters. At 150,000
// characters the parse takes about 250 ms. See `docs/development.md` for the
// table of the measure of Unit 32B.
export const PARSE_LIMIT_CHARS = 150_000
// The same for the serializer, which costs about a third of the parse: a
// median of 97 ms for the same text, and 245 ms for 368,892 characters. The
// limit counts the positions of the document, which are a little fewer than
// the characters of the source.
export const SERIALIZE_LIMIT_SIZE = 400_000

export interface SwitchPositionOptions {
  ctx: Ctx
  themeState: ThemeState
  meta: Y.Map<unknown>
  source: SourceView
  sync: SourceSync
  // The sticky toolbar of the page, and the place of the source.
  toolbarRoot: HTMLElement
  sourceRoot: HTMLElement
  editorRoot: HTMLElement
}

export interface SwitchPosition {
  capture(from: ViewMode, to: ViewMode): void
  restore(): void
  destroy(): void
}

interface Place {
  // A position of the document (origin editor) or an offset of the source
  // (origin source).
  head: number
  anchor: number
  // The place that the scroll keeps, and its top on the screen. It is the
  // caret while the caret is on the screen, and the top line otherwise.
  scroll: number
  scrollTop: number
}

// The three places in the units of one pane.
interface Positions {
  head: number
  anchor: number
  scroll: number
}

interface Captured {
  to: ViewMode
  origin: "editor" | "source"
  place: Place
  // The text before each of the three places (origin editor), or the points
  // of the three places (origin source). The order is head, anchor, scroll.
  mappedText: Array<string | null> | null
  mappedPoints: Array<DocPoint | null> | null
}

function scrollParentOf(element: HTMLElement): HTMLElement {
  for (let node: HTMLElement | null = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow === "auto" || overflow === "scroll") return node
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

export function createSwitchPosition(options: SwitchPositionOptions): SwitchPosition {
  const { ctx, themeState, meta, source, sync } = options
  let captured: Captured | null = null
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let stopListening: () => void = () => undefined
  // The time of the capture and the restore, in milliseconds, for the
  // measure of the browser check (`scripts/verify-source-browser.mjs`).
  let captureMs = 0
  let switchCount = 0

  const editorView = (): EditorView => ctx.get(editorViewCtx)
  const serialize = (doc: PMNode): string =>
    buildExportContent(themeState.get(), ctx.get(serializerCtx)(doc), readFrontmatterExtrasFromMeta(meta))
  const parse = (body: string) => ctx.get(parserCtx)(body)
  const row = (): HTMLElement | null => options.sourceRoot.closest<HTMLElement>("#document-row")

  // The part of the screen where the text of the editor shows: below the
  // sticky toolbar, and in a stacked Side by side below the source.
  function editorRegion(): { top: number; bottom: number } {
    const scroller = scrollParentOf(options.editorRoot).getBoundingClientRect()
    let top = Math.max(scroller.top, options.toolbarRoot.getBoundingClientRect().bottom)
    const layout = row()
    if (layout && layout.dataset["viewMode"] === "side" && layout.classList.contains("is-stacked")) {
      top = Math.max(top, options.sourceRoot.getBoundingClientRect().bottom)
    }
    return { top, bottom: Math.min(scroller.bottom, window.innerHeight) }
  }

  // The place in the editor that the user looks at: the caret when its line
  // is on the screen, and the line at the top of the text otherwise.
  function readEditor(): Place | null {
    const view = editorView()
    const { anchor, head } = view.state.selection
    const region = editorRegion()
    let scroll = head
    let scrollTop: number | null = null
    try {
      const coords = view.coordsAtPos(head)
      if (coords.bottom >= region.top && coords.top <= region.bottom) scrollTop = coords.top
    } catch {
      scrollTop = null
    }
    if (scrollTop === null) {
      // The first block that reaches into the visible text, and the character
      // of its first visible line at the middle of the column. WHY the block
      // first: a point in the margin between two blocks, or under the
      // toolbar, gives a place that the user does not see.
      const box = view.dom.getBoundingClientRect()
      let block: Element | null = null
      for (const child of Array.from(view.dom.children)) {
        if (child.getBoundingClientRect().bottom > region.top + TOP_PROBE_PIXELS) {
          block = child
          break
        }
      }
      const blockBox = block?.getBoundingClientRect()
      const y = blockBox ? Math.min(Math.max(region.top + TOP_PROBE_PIXELS, blockBox.top + 2), blockBox.bottom - 2) : region.top + TOP_PROBE_PIXELS
      const hit = view.posAtCoords({ left: box.left + box.width / 2, top: y })
      if (!hit) return { head, anchor, scroll: head, scrollTop: region.top }
      scroll = hit.pos
      try {
        scrollTop = view.coordsAtPos(scroll).top
      } catch {
        scrollTop = region.top
      }
    }
    return { head, anchor, scroll, scrollTop }
  }

  // The place in the source that the user looks at.
  function readSource(): Place {
    const { anchor, head } = source.selection()
    const caretTop = source.caretTop()
    if (caretTop !== null) return { head, anchor, scroll: head, scrollTop: caretTop }
    const line = source.topLine()
    return { head, anchor, scroll: line.offset, scrollTop: line.top }
  }

  // The places of `place` with no repeat: the caret is also the scroll place
  // while the caret is on the screen, and a collapsed selection has one
  // place less. `slots` tells which entry of `positions` each of the three
  // places (head, anchor, scroll) is.
  function distinct(place: Place): { positions: number[]; slots: number[] } {
    const positions: number[] = []
    const slots: number[] = []
    for (const value of [place.head, place.anchor, place.scroll]) {
      const found = positions.indexOf(value)
      if (found >= 0) slots.push(found)
      else {
        positions.push(value)
        slots.push(positions.length - 1)
      }
    }
    return { positions, slots }
  }

  function capture(from: ViewMode, to: ViewMode): void {
    const started = performance.now()
    try {
      captureNow(from, to)
    } finally {
      captureMs = performance.now() - started
    }
  }

  function captureNow(from: ViewMode, to: ViewMode): void {
    captured = null
    if (from === to) return
    // Unit 37A: the Web view has no caret and no scroll position to carry.
    // Typed text in the source still goes into the document first.
    if (from === "web" || to === "web") {
      if (from === "source" || (from === "side" && source.wasLastFocused())) sync.flush()
      return
    }
    // In Side by side, the pane that had the focus last holds the caret.
    const origin: "editor" | "source" = from === "source" ? "source" : from === "side" && source.wasLastFocused() ? "source" : "editor"
    // Editor to Side by side: the editor keeps the caret, so the focus stays there.
    if (origin === "editor" && to === "side") source.noteEditorFocus()
    const needsSource = showsSource(to) && origin === "editor"
    const needsEditor = showsEditor(to) && origin === "source"
    if (origin === "source") {
      // The typed text goes into the document first, so the blocks of the
      // source and the blocks of the editor are the same blocks.
      sync.flush()
    }
    let place: Place | null
    try {
      place = origin === "editor" ? readEditor() : readSource()
    } catch {
      place = null
    }
    if (!place) return
    const next: Captured = { to, origin, place, mappedText: null, mappedPoints: null }
    const { positions, slots } = distinct(place)
    try {
      if (needsSource && editorView().state.doc.content.size <= SERIALIZE_LIMIT_SIZE) {
        const befores = textBeforePositions(editorView().state.doc, positions, serialize)
        next.mappedText = slots.map((slot) => befores[slot] ?? null)
      } else if (needsEditor && source.readText().length <= PARSE_LIMIT_CHARS) {
        const points = docPointsOf(source.readText(), positions, parse, countBlocks(editorView().state.doc))
        next.mappedPoints = slots.map((slot) => points[slot] ?? null)
      }
    } catch {
      next.mappedText = null
      next.mappedPoints = null
    }
    captured = next
  }

  // Puts the line at its height, and measures again a few times. WHY: a
  // line that CodeMirror has not drawn has an estimated height, CodeMirror
  // measures a pane that was hidden only after it shows, and an image above
  // the line can load late. A key press, a wheel turn, or a pointer press of
  // the user ends the passes.
  function settle(fixes: ReadonlyArray<() => number>): void {
    cancelSettle()
    if (fixes.length === 0) return
    let pass = 0
    let stable = 0
    const stop = (): void => cancelSettle()
    const events = ["keydown", "wheel", "pointerdown", "touchstart"] as const
    for (const name of events) window.addEventListener(name, stop, { capture: true, once: true })
    stopListening = () => {
      for (const name of events) window.removeEventListener(name, stop, { capture: true })
    }
    const run = (): void => {
      settleTimer = undefined
      // The editor first: its scroll moves the page, and the source pane
      // sticks to the page, so the source is measured after the page moved.
      let worst = 0
      for (const fix of fixes) worst = Math.max(worst, Math.abs(fix()))
      pass += 1
      // Two passes in a row with no error end the loop, because a layout can
      // still move a moment after the first pass that finds no error.
      stable = worst < SETTLE_PIXELS ? stable + 1 : 0
      if (stable >= 2 || pass >= SETTLE_DELAYS_MS.length) {
        stopListening()
        return
      }
      settleTimer = setTimeout(run, SETTLE_DELAYS_MS[pass])
    }
    run()
  }

  function cancelSettle(): void {
    if (settleTimer !== undefined) clearTimeout(settleTimer)
    settleTimer = undefined
    stopListening()
    stopListening = () => undefined
  }

  // Puts the selection into the editor when asked, and returns the function
  // that puts its line back at the old height.
  function restoreEditor(positions: Positions, setSelection: boolean, place: Place): () => number {
    const view = editorView()
    const scroller = scrollParentOf(options.editorRoot)
    if (setSelection) {
      const doc = view.state.doc
      const size = doc.content.size
      const clamp = (value: number): number => Math.max(0, Math.min(size, value))
      // A code block is an editor of its own inside the editor. When the old
      // selection was in it, the focus is in it, and a selection that moves
      // out of it would leave the focus there, so the typed text would go
      // into the code. The focus leaves the code block first.
      const active = document.activeElement
      const nested = active instanceof HTMLElement && active !== view.dom && view.dom.contains(active)
      if (nested) active.blur()
      try {
        // The fold plugin opens the fold around a caret that a program puts
        // into a closed block, with this meta.
        view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, clamp(positions.anchor), clamp(positions.head))).setMeta(FOLD_REVEAL_META, true))
      } catch {
        // A selection that the schema refuses: the caret stays where it was.
      }
      if (nested) view.focus()
    }
    const target = positions.scroll
    return () => {
      // The part of the screen is read again in each pass, because the page
      // scroll moves the sticky source pane.
      const region = editorRegion()
      const wanted = Math.max(region.top, Math.min(region.bottom - BOTTOM_MARGIN, place.scrollTop))
      let current: number
      try {
        current = editorView().coordsAtPos(Math.max(0, Math.min(editorView().state.doc.content.size, target))).top
      } catch {
        return 0
      }
      const error = current - wanted
      if (Math.abs(error) >= SETTLE_PIXELS) scroller.scrollTop += error
      return error
    }
  }

  function restoreSource(offsets: Positions, setSelection: boolean, place: Place): () => number {
    if (setSelection) source.setSelection(offsets.anchor, offsets.head)
    return () => {
      const region = source.paneRegion()
      const wanted = Math.max(region.top, Math.min(region.bottom - BOTTOM_MARGIN, place.scrollTop))
      return source.scrollPositionTo(offsets.scroll, wanted)
    }
  }

  function restore(): void {
    const started = performance.now()
    try {
      restoreNow()
    } finally {
      switchCount += 1
      options.sourceRoot.dataset["switchMs"] = (captureMs + performance.now() - started).toFixed(1)
      options.sourceRoot.dataset["switchCount"] = String(switchCount)
    }
  }

  function restoreNow(): void {
    const state = captured
    captured = null
    if (!state) return
    const { place, origin, to } = state
    const own: Positions = { head: place.head, anchor: place.anchor, scroll: place.scroll }
    let editorFix: (() => number) | null = null
    let sourceFix: (() => number) | null = null
    if (origin === "editor") {
      // The editor pane keeps its caret. It only needs its line back at the
      // old height, because the width of the column can change.
      if (showsEditor(to)) editorFix = restoreEditor(own, false, place)
      if (showsSource(to)) {
        const text = source.readText()
        const befores = state.mappedText
        let offsets: Positions
        if (befores && befores.every((entry) => entry !== null)) {
          const [head, anchor, scroll] = befores.map((entry) => offsetInText(entry as string, text)) as [number, number, number]
          offsets = { head, anchor, scroll }
        } else {
          // The map failed or the document is long: the same ratio of the text.
          const size = Math.max(1, editorView().state.doc.content.size)
          offsets = {
            head: offsetAtRatio(text, place.head / size),
            anchor: offsetAtRatio(text, place.anchor / size),
            scroll: offsetAtRatio(text, place.scroll / size),
          }
        }
        sourceFix = restoreSource(offsets, true, place)
      }
    } else {
      if (showsSource(to)) sourceFix = restoreSource(own, false, place)
      if (showsEditor(to)) {
        const doc = editorView().state.doc
        const points = state.mappedPoints
        let positions: Positions
        if (points && points.every((point) => point !== null)) {
          const [head, anchor, scroll] = points.map((point) => docPointToPos(doc, point as DocPoint)) as [number, number, number]
          positions = { head, anchor, scroll }
        } else {
          const length = Math.max(1, source.readText().length)
          positions = { head: positionAtRatio(doc, place.head / length), anchor: positionAtRatio(doc, place.anchor / length), scroll: positionAtRatio(doc, place.scroll / length) }
        }
        editorFix = restoreEditor(positions, true, place)
      }
    }
    settle([editorFix, sourceFix].filter((fix): fix is () => number => fix !== null))
  }

  return {
    capture,
    restore,
    destroy(): void {
      cancelSettle()
      captured = null
    },
  }
}
