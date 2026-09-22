import type { Node as PMNode } from "@milkdown/kit/prose/model"
import type { Transaction } from "@milkdown/kit/prose/state"

// Pure find-and-replace logic. Every function here takes a plain
// ProseMirror `Node` or `Transaction`, never an `EditorView`, so this
// module runs the same way inside a live editor and inside a Vitest test
// that only ever builds a `Schema` and a document by hand (this
// project's `vitest.config` runs the editor package under
// `environment: "node"`, with no DOM, so a live `EditorView` cannot
// exist in a test at all).

export interface FindMatch {
  from: number
  to: number
}

export interface FindOptions {
  caseSensitive: boolean
  wholeWord: boolean
}

// Escapes every regular-expression metacharacter in `value`, so a
// search box always matches its input as literal text. This is a find
// box, not a regex box; the brief does not ask for pattern search, and
// treating an unescaped `.` or `(` as literal is what every plain-text
// "Find" feature in a word processor already does.
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function buildQueryRegExp(query: string, options: FindOptions): RegExp | null {
  if (query.length === 0) return null
  const escaped = escapeRegExp(query)
  const pattern = options.wholeWord ? `\\b${escaped}\\b` : escaped
  const flags = options.caseSensitive ? "g" : "gi"
  return new RegExp(pattern, flags)
}

// Visits every textblock node in `doc` (a paragraph, a heading, a
// fenced code block, a list item's own paragraph, and so on: any node
// ProseMirror itself classifies with `isTextblock`), and hands the
// visitor the block's own text content joined from every text-node
// child, plus a position array mapping each character back to its
// absolute document position. A search never matches across a block
// boundary (for example a query cannot span a paragraph break), which
// matches how a plain-text "Find" feature in a word processor already
// behaves, and sidesteps the ambiguity of what character, if any, should
// stand in for that boundary inside the search string.
function forEachTextblock(doc: PMNode, visit: (text: string, positions: number[], blockNode: PMNode, blockPos: number) => void): void {
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let text = ""
    const positions: number[] = []
    node.descendants((child, offset) => {
      if (!child.isText || !child.text) return
      for (let i = 0; i < child.text.length; i += 1) positions.push(pos + 1 + offset + i)
      text += child.text
    })
    visit(text, positions, node, pos)
    // This textblock's own children were already walked above through
    // the nested `node.descendants` call, so returning `false` stops
    // the outer traversal from also descending into them a second time.
    return false
  })
}

// Finds every match of `query` inside `doc`, honouring case sensitivity
// and whole-word matching. Returns matches in document order. An empty
// `query` returns no matches, matching the brief's "zero matches" case.
export function findMatches(doc: PMNode, query: string, options: FindOptions): FindMatch[] {
  const regExp = buildQueryRegExp(query, options)
  if (!regExp) return []

  const matches: FindMatch[] = []
  forEachTextblock(doc, (text, positions) => {
    for (const found of text.matchAll(regExp)) {
      const start = found.index
      const end = start + found[0].length
      const from = positions[start]
      // `end` is exclusive and can equal `positions.length` for a match
      // that reaches the last character of the block, so the end
      // position is derived from the LAST matched character's own
      // position plus one, not from `positions[end]`, which would be
      // `undefined` (an out-of-range index) in exactly that case.
      const lastCharPos = positions[end - 1]
      if (from === undefined || lastCharPos === undefined) continue
      matches.push({ from, to: lastCharPos + 1 })
    }
  })
  return matches
}

// Applies `replacement` at every position in `matches`, inside `tr`, and
// returns `tr`. Matches are applied from the last one in the document to
// the first: every match still to come then sits entirely to the LEFT of
// every edit already made, so its `[from, to)` positions, read from the
// ORIGINAL document `matches` was computed against, stay correct with no
// need to re-map them through `tr.mapping` after each step.
export function applyReplacements(tr: Transaction, matches: readonly FindMatch[], replacement: string): Transaction {
  const sorted = [...matches].sort((a, b) => b.from - a.from)
  for (const match of sorted) {
    tr.insertText(replacement, match.from, match.to)
  }
  return tr
}
