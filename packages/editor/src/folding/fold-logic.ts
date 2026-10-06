import type { Node as ProseNode } from "@milkdown/kit/prose/model"

// Unit 28C: the folds of the rich editor, the parts with no DOM and no
// editor, so `tests/fold-logic.test.ts` runs them under plain Node with the
// test schema.
//
// A fold is a view state only. It hides blocks on this machine, and it
// never changes the Yjs document, the Markdown, or the other machines.
// Three kinds of block fold:
// - A heading hides the blocks after it, up to the next heading of the
//   same or a higher level (a smaller level number), in the same parent.
//   It folds only when that section holds at least one block.
// - A list item with a block after its first one (a sub-list, for
//   example) hides every block after its first one.
// - A toggle block (`toggle_block`, Unit 28C) hides its body, that is,
//   every block after its title.

export type FoldKind = "heading" | "item" | "toggle"

export interface Range {
  readonly from: number
  readonly to: number
}

export interface FoldTarget {
  // The identity of the block in the fold store of this machine
  // (`foldKey`).
  readonly key: string
  readonly kind: FoldKind
  // The position right before the block, and right after it.
  readonly pos: number
  readonly end: number
  // The blocks that the fold hides, in document order.
  readonly hidden: readonly Range[]
  // The part of the page that the fold owns, for the command "Fold or
  // unfold the block at the cursor": the heading and its section, or the
  // whole item or toggle.
  readonly range: Range
  // The block that shows the marker of a folded block: the heading, the
  // first block of the item, or the title of the toggle.
  readonly marker: Range
  // The end of the text of the first line, where the caret goes when the
  // block folds.
  readonly caretPos: number
  // The text of the marker of a folded heading or item, for example
  // "3 blocks" or "5 items". Empty for a toggle.
  readonly markerText: string
}

// The node names of `@milkdown/preset-commonmark` and of the toggle block.
export const HEADING_NAME = "heading"
export const LIST_ITEM_NAME = "list_item"
export const TOGGLE_BLOCK_NAME = "toggle_block"
export const TOGGLE_TITLE_NAME = "toggle_title"

// The longest part of the text that goes into a key. WHY a limit: a long
// heading keeps a short key in `localStorage`, and the first 120
// characters name a block well enough.
const KEY_TEXT_LIMIT = 120

export function keyText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, KEY_TEXT_LIMIT)
}

const KIND_PREFIX: Record<FoldKind, string> = { heading: "h", item: "l", toggle: "t" }

// The key of a block: its kind, its text, and its place among the blocks
// of the same kind with the same text, counted from 0 from the start of
// the document. For example "h:Plan#0" for the first heading "Plan", and
// "h:Plan#1" for the second one. The key stays the same after an edit above
// the block and after a reload. A change of the text of the block, or a new
// block with the same text above it, gives another key (the store then
// loses the fold). `fold-plugin.ts` keeps the fold of a block whose text the
// user edits in this window, through the position map of the edit.
export function foldKey(kind: FoldKind, text: string, occurrence: number): string {
  return `${KIND_PREFIX[kind]}:${keyText(text)}#${occurrence}`
}

function headingLevel(node: ProseNode): number {
  const level = Number(node.attrs["level"])
  return Number.isInteger(level) && level >= 1 && level <= 6 ? level : 6
}

// True for a parent whose child headings make sections: the document and
// the body of a toggle block.
function holdsSections(node: ProseNode): boolean {
  return node.type.name === "doc" || node.type.name === TOGGLE_BLOCK_NAME
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

// Every block of `doc` that can fold, in document order.
export function foldTargets(doc: ProseNode): FoldTarget[] {
  const targets: FoldTarget[] = []
  const seen = new Map<string, number>()
  const nextKey = (kind: FoldKind, text: string): string => {
    const base = `${kind}:${keyText(text)}`
    const occurrence = seen.get(base) ?? 0
    seen.set(base, occurrence + 1)
    return foldKey(kind, text, occurrence)
  }

  // `start` is the position of the first child of `parent`.
  const visit = (parent: ProseNode, start: number): void => {
    const children: Array<{ node: ProseNode; pos: number }> = []
    parent.forEach((node, offset) => children.push({ node, pos: start + offset }))
    children.forEach(({ node, pos }, index) => {
      const end = pos + node.nodeSize
      if (node.type.name === HEADING_NAME && holdsSections(parent)) {
        const level = headingLevel(node)
        const hidden: Range[] = []
        for (let next = index + 1; next < children.length; next += 1) {
          const sibling = children[next] as { node: ProseNode; pos: number }
          if (sibling.node.type.name === HEADING_NAME && headingLevel(sibling.node) <= level) break
          hidden.push({ from: sibling.pos, to: sibling.pos + sibling.node.nodeSize })
        }
        const key = nextKey("heading", node.textContent)
        if (hidden.length > 0) {
          const last = hidden[hidden.length - 1] as Range
          targets.push({
            key,
            kind: "heading",
            pos,
            end,
            hidden,
            range: { from: pos, to: last.to },
            marker: { from: pos, to: end },
            caretPos: end - 1,
            markerText: plural(hidden.length, "block"),
          })
        }
      } else if (node.type.name === LIST_ITEM_NAME) {
        const first = node.firstChild
        const key = nextKey("item", first?.textContent ?? "")
        if (first && node.childCount > 1) {
          const hidden: Range[] = []
          let items = 0
          node.forEach((child, offset, childIndex) => {
            if (childIndex === 0) return
            const from = pos + 1 + offset
            hidden.push({ from, to: from + child.nodeSize })
            child.descendants((inner) => {
              if (inner.type.name === LIST_ITEM_NAME) items += 1
              return !inner.isTextblock
            })
          })
          const firstEnd = pos + 1 + first.nodeSize
          targets.push({
            key,
            kind: "item",
            pos,
            end,
            hidden,
            range: { from: pos, to: end },
            marker: { from: pos + 1, to: firstEnd },
            caretPos: first.isTextblock ? firstEnd - 1 : pos + 1,
            markerText: items > 0 ? plural(items, "item") : plural(hidden.length, "block"),
          })
        }
      } else if (node.type.name === TOGGLE_BLOCK_NAME) {
        const title = node.firstChild
        const key = nextKey("toggle", title?.type.name === TOGGLE_TITLE_NAME ? title.textContent : "")
        const hidden: Range[] = []
        node.forEach((child, offset, childIndex) => {
          if (childIndex === 0) return
          const from = pos + 1 + offset
          hidden.push({ from, to: from + child.nodeSize })
        })
        const titleEnd = pos + 1 + (title?.nodeSize ?? 0)
        targets.push({
          key,
          kind: "toggle",
          pos,
          end,
          hidden,
          range: { from: pos, to: end },
          marker: { from: pos + 1, to: titleEnd },
          caretPos: titleEnd - 1,
          markerText: "",
        })
      }
      if (!node.isTextblock && !node.isLeaf && node.type.name !== "table") visit(node, pos + 1)
    })
  }
  visit(doc, 0)
  return targets
}

// The ranges that the folds in `folded` hide, sorted and merged.
export function hiddenRanges(targets: readonly FoldTarget[], folded: ReadonlySet<string>): Range[] {
  const ranges: Range[] = []
  for (const target of targets) {
    if (folded.has(target.key)) ranges.push(...target.hidden)
  }
  ranges.sort((left, right) => left.from - right.from || right.to - left.to)
  const merged: Range[] = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range.from <= last.to) {
      if (range.to > last.to) merged[merged.length - 1] = { from: last.from, to: range.to }
    } else {
      merged.push(range)
    }
  }
  return merged
}

// The hidden range that holds the selection, or null. `head` is the moving
// end of the selection. A selection is hidden when its head is inside a
// hidden block, or when the whole selection lies in one hidden range (for
// example a node selection of a hidden block).
export function hiddenRangeAt(ranges: readonly Range[], from: number, to: number, head: number): Range | null {
  for (const range of ranges) {
    if (head > range.from && head < range.to) return range
    if (from < to && from >= range.from && to <= range.to) return range
  }
  return null
}

// The block to fold or unfold for the command at the cursor: the
// innermost target whose range holds `pos`. A caret in the section of a
// heading picks the heading, and a caret in a list item inside that
// section picks the item.
export function targetAt(targets: readonly FoldTarget[], pos: number): FoldTarget | null {
  let best: FoldTarget | null = null
  for (const target of targets) {
    if (pos <= target.range.from || pos >= target.range.to) continue
    if (best === null || target.pos >= best.pos) best = target
  }
  return best
}

// The folds to take away so that `pos` shows: every folded target that
// hides it, the outer ones too.
export function foldsHiding(targets: readonly FoldTarget[], folded: ReadonlySet<string>, pos: number): string[] {
  const keys: string[] = []
  for (const target of targets) {
    if (!folded.has(target.key)) continue
    if (target.hidden.some((range) => pos >= range.from && pos < range.to)) keys.push(target.key)
  }
  return keys
}

// The outermost folded target that hides `pos`, for the place of the caret
// after a fold.
export function outermostFoldHiding(targets: readonly FoldTarget[], folded: ReadonlySet<string>, pos: number): FoldTarget | null {
  let best: FoldTarget | null = null
  for (const target of targets) {
    if (!folded.has(target.key)) continue
    if (!target.hidden.some((range) => pos > range.from && pos < range.to)) continue
    if (best === null || target.pos < best.pos) best = target
  }
  return best
}

// The folded keys after an edit. `mapPos` maps a position of the old
// document to the new one, or gives null when the edit deleted the block.
// A folded block that the edit kept takes its new key (the user edited its
// text, or added a block with the same text above it), when the block at
// its new place has the same kind. A key whose block the edit replaced
// stays in the set: a document that loads after the editor starts
// (IndexedDB, the hub) and a remote edit replace the whole document, and
// the key then finds its block again by its text.
export function remapFolded(
  folded: ReadonlySet<string>,
  before: readonly FoldTarget[],
  after: readonly FoldTarget[],
  mapPos: (pos: number) => number | null,
): Set<string> {
  const afterByPos = new Map(after.map((target) => [target.pos, target]))
  const removed: string[] = []
  const added: string[] = []
  for (const target of before) {
    if (!folded.has(target.key)) continue
    const mapped = mapPos(target.pos)
    if (mapped === null) continue
    const moved = afterByPos.get(mapped)
    if (!moved || moved.kind !== target.kind || moved.key === target.key) continue
    removed.push(target.key)
    added.push(moved.key)
  }
  // Two steps, so two folds that trade keys both stay.
  const next = new Set(folded)
  for (const key of removed) next.delete(key)
  for (const key of added) next.add(key)
  return next
}

// The keys of the headings that hold a section, for "Fold all headings".
export function headingKeys(targets: readonly FoldTarget[]): string[] {
  return targets.filter((target) => target.kind === "heading").map((target) => target.key)
}

// The fold store of one document on this machine: the keys of the folded
// blocks, in `localStorage` under `x-editor.folds.<document id>`.
export const FOLD_STORAGE_PREFIX = "x-editor.folds."

// The most keys that one document keeps. WHY a limit: a key of a block that
// the user deleted stays (see `remapFolded`), so the list can only grow.
// The oldest keys go first.
export const MAX_STORED_FOLDS = 500

export function parseStoredFolds(raw: string | null): string[] {
  if (raw === null) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0 && entry.length <= 400).slice(-MAX_STORED_FOLDS)
  } catch {
    return []
  }
}

// The stored text, or null when no block is folded (the key goes away).
export function serializeFolds(keys: Iterable<string>): string | null {
  const list = [...keys].slice(-MAX_STORED_FOLDS)
  return list.length === 0 ? null : JSON.stringify(list)
}
