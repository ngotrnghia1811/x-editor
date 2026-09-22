import type { Node as PMNode } from "@milkdown/kit/prose/model"

export interface WordCountRange {
  from: number
  to: number
}

export interface WordCountResult {
  words: number
  characters: number
  readingTimeMinutes: number
}

// Section 2.2 of the brief: "Use 200 words per minute for reading time."
export const WORDS_PER_MINUTE = 200

// Collects the prose text of every textblock in `doc` (a paragraph, a
// heading, a list item's own paragraph, and so on), skipping a
// `code_block` node's own content entirely, per the brief's requirement
// that a fenced code block's contents are not prose words. When `range`
// is given, only the part of each textblock that overlaps `range` is
// collected, so a selection-scoped count only ever reflects what the
// user actually selected. Returns one string per textblock rather than
// one joined string, so the character count below never includes an
// artificial separator character that does not exist in the real
// document.
function collectProseParts(doc: PMNode, range?: WordCountRange): string[] {
  const parts: string[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === "code_block") return false
    if (!node.isTextblock) return true

    const blockFrom = pos + 1
    const blockTo = pos + node.content.size + 1
    if (range && (blockTo <= range.from || blockFrom >= range.to)) return false

    const sliceFrom = range ? Math.max(0, range.from - blockFrom) : 0
    const sliceTo = range ? Math.min(node.content.size, range.to - blockFrom) : node.content.size
    parts.push(node.textBetween(sliceFrom, sliceTo, " "))
    // This textblock's own inline content was already read above through
    // `textBetween`, so returning `false` stops `descendants` from also
    // visiting its text children a second time.
    return false
  })
  return parts
}

// Counts words, characters, and an estimated reading time across `doc`,
// or across only `range` when one is given (the selection-scoped count
// section 2.2 requires). A "word" is a run of non-whitespace characters,
// the same definition most plain-text word counters use.
export function countWords(doc: PMNode, range?: WordCountRange): WordCountResult {
  const parts = collectProseParts(doc, range)
  const words = parts.reduce((total, part) => total + (part.match(/\S+/g)?.length ?? 0), 0)
  const characters = parts.reduce((total, part) => total + part.length, 0)
  const readingTimeMinutes = calculateReadingTimeMinutes(words)
  return { words, characters, readingTimeMinutes }
}

// Rounds UP to the next whole minute, the same convention most reading
// time estimates use (a reader who has not finished a full minute of
// text yet still sees "1 min read", never "0 min read", for any
// non-empty text). 199 words is under one minute at 200 words per
// minute and rounds up to 1. 201 words crosses into the second minute
// and rounds up to 2. Zero words is the one exception: an empty
// document reads in 0 minutes, not 1.
export function calculateReadingTimeMinutes(words: number): number {
  if (words === 0) return 0
  return Math.ceil(words / WORDS_PER_MINUTE)
}
