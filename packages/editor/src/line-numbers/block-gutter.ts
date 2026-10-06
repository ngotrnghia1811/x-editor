import type { Node as ProseNode } from "@milkdown/kit/prose/model"
import { NodeSelection } from "@milkdown/kit/prose/state"
import type { EditorView } from "@milkdown/kit/prose/view"
import {
  cursorBlockIndex,
  firstLineOffset,
  firstLineSelectors,
  firstLineShift,
  gutterDigits,
  numberTopLevelBlocks,
  planGutter,
  type BlockKind,
  type GutterRow,
} from "./line-numbers-logic"

// The name of the User Timing measure of each gutter update. The browser
// check reads it to report the cost per keystroke.
export const BLOCK_GUTTER_MEASURE = "x-editor:block-gutter-update"

export interface BlockGutter {
  setEnabled(on: boolean): void
  // Called after each change of the document, local or remote. The update
  // runs once in the next animation frame, however many changes came in.
  scheduleUpdate(): void
  // Unit 27A: marks the number of the block that holds the cursor (or the
  // head of the selection). Cheap: it reads the selection and writes at
  // most two class names, so it runs on every selection change.
  refreshCurrent(): void
  // Unit 27A: the width in pixels of the widest number that shows, or 0.
  // The block handle uses it to stay left of the numbers.
  labelWidth(): number
  destroy(): void
}

// Unit 27A: the CSS value on `<html>` with the digit count of the widest
// number. The Minimal margin (`line-numbers.css`) makes the strip that wide.
export const GUTTER_DIGITS_PROPERTY = "--x-gutter-digits"

// Unit 28C: the class of a block that a fold hides (`folding/fold-plugin.ts`),
// and the CSS value of the paragraph spacing of Page setup.
export const FOLD_HIDDEN_CLASS = "x-fold-hidden"
export const PARAGRAPH_SPACING_PROPERTY = "--x-paragraph-spacing"

// Round 22 (Unit 22C), the document gutter: one number for each top-level
// block of the document, beside the first line of the block.
//
// Position, unit 27A: inside the left padding of `.ProseMirror`, with the
// right edge of each number 8px left of the first letter of its block
// (`line-numbers.css`). Round 22 put the strip left of `.milkdown`, about
// 98px from the text, and the user found the numbers too far away to read
// across. The block handle of Crepe moves left of the numbers
// (`blockHandleOffset` in `line-numbers-logic.ts`), so the text keeps its
// place when the numbers turn on.
//
// The strip is outside the editable element, `aria-hidden`, and not
// selectable, so a copy, the Markdown export, and a screen reader never
// see the numbers. The numbers are plain DOM, not CSS counters, because
// Crepe already draws its own `::before` on a paragraph (the placeholder),
// on a quote (the bar), and on a selected divider.
export function createBlockGutter(view: EditorView): BlockGutter {
  const host = view.dom.parentElement
  if (!host) throw new Error("The editor element has no parent for the line number gutter.")

  const element = document.createElement("div")
  element.className = "x-block-gutter"
  element.setAttribute("aria-hidden", "true")
  element.hidden = true
  host.appendChild(element)

  let enabled = false
  let destroyed = false
  let frame = 0
  let rows: HTMLElement[] = []
  let painted: GutterRow[] = []
  let currentIndex = -1
  let digits = 0
  // WHY a cache: `view.nodeDOM` walks the children of the document from the
  // start for each call, so a lookup of all 2000 blocks costs 2000 walks.
  // ProseMirror keeps the element of a block that did not change, and it
  // keeps the node object too, so after a keystroke only the edited block
  // misses the cache.
  let elementOf = new WeakMap<ProseNode, HTMLElement>()

  function lookup(node: ProseNode, pos: number, used: Set<HTMLElement>, fresh: boolean): HTMLElement | null {
    const cached = fresh ? undefined : elementOf.get(node)
    if (cached && cached.parentNode === view.dom && !used.has(cached)) return cached
    const found = view.nodeDOM(pos)
    if (!(found instanceof HTMLElement)) return null
    elementOf.set(node, found)
    return found
  }

  // Round 22 (Unit 22D): the row of one block. `top` is the top edge of
  // the block, relative to `host`. Only a code block, a table, and a
  // divider need an extra read. WHY: a paragraph costs no extra read, so a
  // keystroke in a document of 2000 paragraphs costs the same as before.
  // Round 22 (Unit 22E): a paragraph, a list, and a quote move down by the
  // constant `firstLineShift`, with no read.
  function rowFor(kind: BlockKind, blockElement: HTMLElement, top: number, paragraphPadding: number): GutterRow {
    if (kind === "divider") return { top, kind, height: blockElement.offsetHeight }
    for (const selector of firstLineSelectors(kind)) {
      const line = blockElement.querySelector(selector)
      if (!(line instanceof HTMLElement)) continue
      const style = getComputedStyle(line)
      const offset = firstLineOffset(
        blockElement.getBoundingClientRect().top,
        line.getBoundingClientRect().top,
        Number.parseFloat(style.paddingTop) || 0,
        Number.parseFloat(style.borderTopWidth) || 0
      )
      // No font weight: a bold table header must not make the number bold.
      // The weight does not move the baseline.
      return { top: top + offset, kind, font: `${style.fontSize}/${style.lineHeight} ${style.fontFamily}` }
    }
    return { top: top + firstLineShift(kind, paragraphPadding), kind }
  }

  // The row of each block, relative to `host`: the top edge of the block,
  // or its first text line. `fresh` skips the cache.
  function readRows(fresh: boolean): GutterRow[] | null {
    const doc = view.state.doc
    const blocks = numberTopLevelBlocks(doc)
    const used = new Set<HTMLElement>()
    const base = view.dom.offsetTop
    const next: GutterRow[] = []
    let previousTop = Number.NEGATIVE_INFINITY
    // Unit 28C: one read of the paragraph spacing of Page setup for the
    // whole update.
    const spacing = Number.parseFloat(getComputedStyle(view.dom).getPropertyValue(PARAGRAPH_SPACING_PROPERTY))
    const paragraphPadding = Number.isFinite(spacing) ? spacing : undefined
    for (const block of blocks) {
      const blockElement = lookup(block.node, block.pos, used, fresh)
      if (!blockElement) return null
      used.add(blockElement)
      // Unit 28C: a block that a fold hides has no box. Its row hides, at
      // the top of the row before it, and the order check skips it.
      if (blockElement.classList.contains(FOLD_HIDDEN_CLASS)) {
        next.push({ top: Number.isFinite(previousTop) ? previousTop : base, kind: block.kind, hidden: true })
        continue
      }
      const top = base + blockElement.offsetTop
      // Blocks follow each other down the page. A top above the one before
      // means that the cache gave the element of another block, for
      // example after ProseMirror reused the element of an equal block.
      if (top < previousTop) return null
      previousTop = top
      next.push(rowFor(block.kind, blockElement, top, paragraphPadding ?? 4))
    }
    return next
  }

  function paint(next: readonly GutterRow[]): void {
    const plan = planGutter(painted, next)
    if (plan.countChange > 0) {
      const added: HTMLElement[] = []
      for (let index = rows.length; index < next.length; index += 1) {
        const row = document.createElement("div")
        row.className = "x-block-number"
        const label = document.createElement("span")
        label.textContent = String(index + 1)
        row.appendChild(label)
        added.push(row)
      }
      element.append(...added)
      rows = rows.concat(added)
    } else if (plan.countChange < 0) {
      for (const row of rows.splice(next.length)) row.remove()
    }
    for (const index of plan.changed) {
      const row = rows[index]
      const target = next[index]
      if (!row || !target) continue
      row.style.top = `${target.top}px`
      row.dataset.kind = target.kind
      row.style.font = target.font ?? ""
      row.style.height = target.height === undefined ? "" : `${target.height}px`
      row.hidden = target.hidden === true
    }
    painted = [...next]
    const nextDigits = gutterDigits(next.length)
    if (nextDigits !== digits) {
      digits = nextDigits
      document.documentElement.style.setProperty(GUTTER_DIGITS_PROPERTY, String(digits))
    }
  }

  function refreshCurrent(): void {
    if (!enabled || destroyed) return
    const selection = view.state.selection
    // A selected block (for example a divider or an image) has its head
    // after the block, so its start names it.
    const head = selection instanceof NodeSelection ? selection.$from : selection.$head
    const next = cursorBlockIndex(head, rows.length)
    if (next === currentIndex && rows[next]?.classList.contains("is-current")) return
    rows[currentIndex]?.classList.remove("is-current")
    currentIndex = next
    rows[currentIndex]?.classList.add("is-current")
  }

  function update(): void {
    frame = 0
    if (!enabled || destroyed) return
    const start = performance.now()
    let next = readRows(false)
    if (!next) {
      elementOf = new WeakMap()
      next = readRows(true)
    }
    if (next) paint(next)
    refreshCurrent()
    performance.clearMeasures(BLOCK_GUTTER_MEASURE)
    performance.measure(BLOCK_GUTTER_MEASURE, { start, end: performance.now() })
  }

  function scheduleUpdate(): void {
    if (!enabled || destroyed || frame !== 0) return
    frame = requestAnimationFrame(update)
  }

  // A change of size moves the blocks below it with no change to the
  // document: a wider or narrower window, a theme with another font, an
  // image that finished loading. The observer runs after layout, so the
  // update reads the new positions at once.
  const resizeObserver = new ResizeObserver(() => {
    if (!enabled) return
    if (frame !== 0) cancelAnimationFrame(frame)
    update()
  })
  resizeObserver.observe(view.dom)

  return {
    setEnabled(on: boolean): void {
      if (destroyed || on === enabled) return
      enabled = on
      element.hidden = !on
      if (on) {
        scheduleUpdate()
        return
      }
      if (frame !== 0) cancelAnimationFrame(frame)
      frame = 0
      // A hidden gutter keeps no rows, so an off toggle costs nothing.
      element.replaceChildren()
      rows = []
      painted = []
      currentIndex = -1
    },

    scheduleUpdate,

    refreshCurrent,

    labelWidth(): number {
      if (!enabled) return 0
      const last = rows[rows.length - 1]?.firstElementChild
      return last instanceof HTMLElement ? last.getBoundingClientRect().width : 0
    },

    destroy(): void {
      destroyed = true
      if (frame !== 0) cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      element.remove()
    },
  }
}
