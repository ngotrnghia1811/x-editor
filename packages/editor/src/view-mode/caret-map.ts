import type { Node as PMNode } from "@milkdown/kit/prose/model"
import { EditorState, Selection } from "@milkdown/kit/prose/state"
import { markerOf } from "../columns/columns-markdown"
import { extractFrontmatter } from "../markdown/frontmatter"
import { isEmptyParagraph } from "./block-apply"

// Unit 32B: the map between a place in the editor and a place in the
// Markdown source, for the change of the view mode. No DOM and no editor
// here, so `tests/caret-map.test.ts` runs it under plain Node with the real
// parser and serializer of Milkdown.
//
// The rule, in two directions:
// - Editor to source: the document is serialized with a private marker
//   character at each place. The text before the marker is the place in the
//   source. WHY the serializer and not a count of characters: a heading
//   mark, a list bullet, a link address, and a table pipe are in the source
//   and not in the editor, so only the serializer knows where the text is.
//   The copy of the document is never dispatched.
// - Source to editor: the source gets the same marker characters, and the
//   parser reads it. The place is the number of the top-level block (empty
//   paragraphs do not count, the rule of `block-apply.ts`) and the offset
//   in that block. The offset becomes a position in the real document in
//   `docPointToPos`, so an empty paragraph that only the editor has does
//   not move the place.
// A marker that the parser loses (for example inside an HTML tag or in the
// delimiter row of a table) moves to the nearest text edge, then to the end
// of its line, then to the block that has the same ratio in the text.

// The private use characters for the places. WHY three: the caret (head), the
// other end of the selection, and the line that the scroll keeps.
export const PLACE_MARKERS = ["\uE000", "\uE001", "\uE002"] as const
const MARKER_PATTERN = /[\uE000-\uE002]/g

export type Serialize = (doc: PMNode) => string
export type Parse = (body: string) => PMNode

// A place in the document: the number of a top-level block (empty
// paragraphs do not count) and the offset from the start of that block. An
// offset of 0 means the start of the block.
export interface DocPoint {
  readonly block: number
  readonly inner: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

// A position inside a block of text for any position of the document, or
// null when the document has no text place.
function textPosition(doc: PMNode, position: number): number | null {
  const at = clamp(position, 0, doc.content.size)
  const $pos = doc.resolve(at)
  if ($pos.parent.inlineContent) return at
  const near = Selection.near($pos, 1)
  return near.$from.parent.inlineContent ? near.from : null
}

function hasMarker(text: string): boolean {
  return /[\uE000-\uE002]/.test(text)
}

// ---------------------------------------------------------------------------
// Editor to source.

// The text before each of `positions` in the serialized document. The result
// has one entry for each position, or null when the place cannot be marked
// (the document has no text place, the serializer failed, or the text had a
// marker character already). `serialize` returns the whole source text,
// front matter included, so the place counts the front matter too.
export function textBeforePositions(doc: PMNode, positions: readonly number[], serialize: Serialize): Array<string | null> {
  const result: Array<string | null> = positions.map(() => null)
  if (positions.length === 0 || positions.length > PLACE_MARKERS.length) return result
  const places = positions.map((position, index) => ({ index, at: textPosition(doc, position) }))
  const valid = places.filter((place): place is { index: number; at: number } => place.at !== null)
  if (valid.length === 0) return result
  // A document with a marker character of its own would give a wrong place.
  if (hasMarker(doc.textContent)) return result
  try {
    const tr = EditorState.create({ doc }).tr
    // From the end to the start, so each insert leaves the places before it
    // where they were.
    for (const place of [...valid].sort((a, b) => b.at - a.at || b.index - a.index)) {
      tr.insertText(PLACE_MARKERS[place.index] as string, place.at)
    }
    const text = serialize(tr.doc)
    for (const place of valid) {
      const marker = PLACE_MARKERS[place.index] as string
      const at = text.indexOf(marker)
      if (at < 0) continue
      result[place.index] = text.slice(0, at).replace(MARKER_PATTERN, "")
    }
  } catch {
    return result
  }
  return result
}

const isSpace = (character: string | undefined): boolean => character === " " || character === "\t"

// The offset in `text` for a text before a marker. The text is the source
// that the editor shows now. It equals the serialized document in most
// cases, and then the offset is the length of `before`. The two texts can
// differ in white space: the standard form leaves out a trailing space, and a
// table pads its cells to the width of its widest cell, and the marker makes
// one cell wider. Then the line of the place has the same number in both
// texts, and the offset is behind the same count of characters that are not
// spaces, plus the spaces that `before` ends with, as far as the line has
// them.
export function offsetInText(before: string, text: string): number {
  if (text.startsWith(before)) return before.length
  const lineBreaks = before.split("\n").length - 1
  let lineStart = 0
  for (let line = 0; line < lineBreaks; line += 1) {
    const next = text.indexOf("\n", lineStart)
    if (next < 0) return text.length
    lineStart = next + 1
  }
  const lineEnd = lineEndOf(text, lineStart)
  const lineBefore = before.slice(before.lastIndexOf("\n") + 1)
  let characters = 0
  let trailing = 0
  for (const character of lineBefore) {
    if (isSpace(character)) trailing += 1
    else {
      characters += 1
      trailing = 0
    }
  }
  let at = lineStart
  let seen = 0
  while (at < lineEnd && seen < characters) {
    if (!isSpace(text[at])) seen += 1
    at += 1
  }
  while (trailing > 0 && at < lineEnd && isSpace(text[at])) {
    trailing -= 1
    at += 1
  }
  return at
}

// ---------------------------------------------------------------------------
// Source to editor.

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
// The marks at the start of a line that the parser reads as syntax: quote
// marks, a list bullet or number, a task box, and a heading mark.
const LINE_PREFIX = /^(?:[ \t]*(?:>[ \t]?)*)(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?(?:#{1,6}[ \t]+)?/

function lineStartOf(text: string, offset: number): number {
  return offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1
}

function lineEndOf(text: string, offset: number): number {
  const end = text.indexOf("\n", offset)
  return end < 0 ? text.length : end
}

// The part of a fenced code block that the line of `offset` is: the opening
// line, the closing line, a code line, or none. The scan runs from the start,
// because only the lines before tell which fence is open.
function fenceRole(body: string, offset: number): "open" | "close" | "inside" | null {
  const target = lineStartOf(body, offset)
  let open: { char: string; size: number } | null = null
  let start = 0
  while (start <= body.length) {
    const end = lineEndOf(body, start)
    const match = FENCE.exec(body.slice(start, end))
    if (match) {
      const run = match[1] as string
      const info = match[2] as string
      if (!open) {
        // A backtick fence cannot have a backtick in its info string.
        if (!(run.startsWith("`") && info.includes("`"))) {
          if (start === target) return "open"
          open = { char: run[0] as string, size: run.length }
        }
      } else if (run[0] === open.char && run.length >= open.size && info.trim() === "") {
        if (start === target) return "close"
        open = null
      }
    }
    if (start >= target) break
    start = end + 1
  }
  return open ? "inside" : null
}

const DELIMITER_ROW = /^[ \t]*\|[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/

// A table row has a pipe at both ends. A marker before the first pipe, behind
// the last pipe, or in the delimiter row would add a cell or break the table,
// so the offset moves to the text of the nearest cell. Returns null for a line
// that is no table row.
function snapInTableRow(body: string, lineStart: number, line: string, at: number): number | null {
  const trimmed = line.trim()
  if (!(trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 1)) return null
  if (DELIMITER_ROW.test(line)) {
    // The end of the text of the row above, before its last pipe.
    if (lineStart === 0) return lineStart
    const above = body.slice(lineStartOf(body, lineStart - 1), lineStart - 1)
    const aboveStart = lineStartOf(body, lineStart - 1)
    const text = above.replace(/[ \t]*\|?[ \t]*$/, "")
    return aboveStart + text.length
  }
  const firstPipe = line.indexOf("|")
  const lastPipe = line.lastIndexOf("|")
  if (at - lineStart <= firstPipe) {
    let edge = firstPipe + 1
    while (isSpace(line[edge])) edge += 1
    return lineStart + Math.min(edge, lastPipe)
  }
  if (at - lineStart > lastPipe) {
    let edge = lastPipe
    while (edge > firstPipe + 1 && isSpace(line[edge - 1])) edge -= 1
    return lineStart + edge
  }
  return null
}

// The lines of a toggle that hold only tags: `<details>` and `</details>`. A
// marker next to them would break the toggle for the parser, so the offset
// moves into the text of the toggle: the start of the title for `<details>`,
// and the end of the last text before `</details>`. Returns null for any other
// line.
function snapInToggleLine(body: string, lineStart: number, line: string): number | null {
  if (/^[ \t]*<details\b[^>]*>[ \t]*$/.test(line)) {
    const after = body.slice(lineStart + line.length)
    // Unit 38J: a title with a heading level starts with `<h2>` inside the
    // summary, so the offset goes behind that tag, into the text of the title.
    const summary = /<summary(?:\s[^>]*)?>(?:<h[1-6]>)?/.exec(after)
    // The title is on the next lines. A toggle with no summary keeps the offset.
    if (summary && summary.index < 40) return lineStart + line.length + summary.index + summary[0].length
    return null
  }
  if (/^[ \t]*<\/details>[ \t]*$/.test(line)) {
    // The end of the text above, behind the blank lines.
    let end = lineStart
    while (end > 0 && /\s/.test(body[end - 1] ?? "")) end -= 1
    return end
  }
  return null
}

// Unit 36A: the marker lines of a column layout (`<!-- columns -->`,
// `<!-- column 40% -->`, `<!-- /columns -->`). A caret marker on such a line
// would turn the comment into other HTML, so the layout would break for the
// parser. The offset moves into the text, as for a toggle: to the start of
// the next text line for an opening or a next-column marker, and to the end
// of the text above for the closing marker. Returns null for any other line,
// and for an opening marker with no text behind it.
function snapInColumnsLine(body: string, lineStart: number, line: string): number | null {
  const mark = markerOf(line.trim())
  if (!mark) return null
  if (mark.kind === "close") {
    let end = lineStart
    while (end > 0 && /\s/.test(body[end - 1] ?? "")) end -= 1
    return end
  }
  let start = lineStart + line.length
  while (start < body.length && /\s/.test(body[start] ?? "")) start += 1
  if (start >= body.length) return null
  const nextLine = body.slice(start, lineEndOf(body, start))
  return start + (LINE_PREFIX.exec(nextLine)?.[0] ?? "").length
}

// The text that goes into the body for a marker at `at`. A marker on an empty
// line stands alone between two blocks, so it gets its own lines. The parser
// then reads a paragraph that holds only the marker.
function markerInsert(body: string, at: number, marker: string): string {
  const lineStart = lineStartOf(body, at)
  const line = body.slice(lineStart, lineEndOf(body, at))
  return line.trim() === "" ? `\n${marker}\n` : marker
}

// The nearest text edge for an offset of the body. An offset in the marks at
// the start of a line moves behind them. An offset inside an HTML tag moves
// behind an opening tag and before a closing tag. An offset on a line of a code fence moves
// into the code.
export function snapToTextEdge(body: string, offset: number): number {
  const at = clamp(offset, 0, body.length)
  const role = fenceRole(body, at)
  // The text of a code line is text as it stands: "# x" is a comment there.
  if (role === "inside") return at
  if (role === "open") {
    const end = lineEndOf(body, at)
    return end >= body.length ? body.length : end + 1
  }
  if (role === "close") {
    const start = lineStartOf(body, at)
    return start === 0 ? 0 : start - 1
  }
  const lineStart = lineStartOf(body, at)
  const line = body.slice(lineStart, lineEndOf(body, at))
  const row = snapInTableRow(body, lineStart, line, at)
  if (row !== null) return row
  const toggle = snapInToggleLine(body, lineStart, line)
  if (toggle !== null) return toggle
  const columnsLine = snapInColumnsLine(body, lineStart, line)
  if (columnsLine !== null) return columnsLine
  const prefix = (LINE_PREFIX.exec(line)?.[0] ?? "").length
  if (at - lineStart < prefix) return lineStart + prefix
  const tagStart = body.lastIndexOf("<", at - 1)
  if (tagStart >= lineStart && tagStart < at && /^<\/?[A-Za-z!]/.test(body.slice(tagStart, tagStart + 3)) && !body.slice(tagStart, at).includes(">")) {
    const tagEnd = body.indexOf(">", at)
    if (tagEnd >= 0 && tagEnd < lineEndOf(body, at)) {
      // The text of an element starts behind its opening tag and ends before
      // its closing tag.
      const closing = body[tagStart + 1] === "/"
      return closing ? tagStart : tagEnd + 1
    }
  }
  return at
}

// The places of the markers in a parsed document, as points. A paragraph that
// holds only markers is the empty line of the source: the real document has
// no such block, so the point is the start of the next block.
function pointsOfMarkers(doc: PMNode): { points: Map<number, DocPoint>; blocks: number } {
  const points = new Map<number, DocPoint>()
  let blocks = 0
  doc.forEach((block, blockStart) => {
    if (isEmptyParagraph(block)) return
    let seen = 0
    const found: Array<{ index: number; at: number }> = []
    block.descendants((node, offset) => {
      if (!node.isText || !node.text) return true
      const text = node.text
      for (let i = 0; i < text.length; i += 1) {
        const index = PLACE_MARKERS.indexOf(text[i] as (typeof PLACE_MARKERS)[number])
        if (index >= 0) found.push({ index, at: blockStart + 1 + offset + i })
      }
      return true
    })
    if (found.length === 0) {
      blocks += 1
      return
    }
    const onlyMarkers = block.type.name === "paragraph" && block.textContent.replace(MARKER_PATTERN, "") === ""
    for (const place of found.sort((a, b) => a.at - b.at)) {
      if (onlyMarkers) points.set(place.index, { block: blocks, inner: 0 })
      else points.set(place.index, { block: blocks, inner: place.at - blockStart - seen })
      seen += 1
    }
    if (!onlyMarkers) blocks += 1
  })
  return { points, blocks }
}

// The points of `offsets` in the source `text`. The result has one entry for
// each offset. An offset in the front matter is the start of the document.
// `parse` reads the body of the source (the text after the front matter) and
// may throw. `expectedBlocks` is the number of blocks of the document that
// the text came from (`countBlocks`), when the caller has it: a try that gives
// another number is not used. An entry is null only when the parser fails on
// the text.
export function docPointsOf(text: string, offsets: readonly number[], parse: Parse, expectedBlocks?: number): Array<DocPoint | null> {
  const result: Array<DocPoint | null> = offsets.map(() => null)
  if (offsets.length === 0 || offsets.length > PLACE_MARKERS.length || hasMarker(text)) return result
  const { body } = extractFrontmatter(text)
  const bodyStart = text.length - body.length
  const pending: number[] = []
  offsets.forEach((offset, index) => {
    if (offset < bodyStart) result[index] = { block: 0, inner: 0 }
    else pending.push(index)
  })
  let lastBlocks = 0
  // The first try puts each marker at the nearest text edge of its offset.
  // A try for the lost markers follows, at the end of their lines.
  const candidates: Array<(offset: number) => number> = [(offset) => snapToTextEdge(body, offset), (offset) => lineEndOf(body, clamp(offset, 0, body.length))]
  for (const candidate of candidates) {
    const open = pending.filter((index) => result[index] === null)
    if (open.length === 0) break
    const places = open.map((index) => ({ index, at: candidate((offsets[index] as number) - bodyStart) }))
    let marked = body
    for (const place of [...places].sort((a, b) => b.at - a.at || b.index - a.index)) {
      marked = `${marked.slice(0, place.at)}${markerInsert(body, place.at, PLACE_MARKERS[place.index] as string)}${marked.slice(place.at)}`
    }
    let doc: PMNode
    try {
      doc = parse(marked)
    } catch {
      continue
    }
    const found = pointsOfMarkers(doc)
    lastBlocks = found.blocks
    // A marker that changed the structure (for example it broke a toggle or a
    // table) gives block numbers that are wrong for all the blocks behind it.
    if (expectedBlocks !== undefined && found.blocks !== expectedBlocks) continue
    for (const index of open) {
      const point = found.points.get(index)
      if (point) result[index] = point
    }
  }
  // The last try: the block with the same ratio in the text.
  for (const index of pending) {
    if (result[index] !== null || lastBlocks === 0) continue
    const ratio = body.length === 0 ? 0 : clamp(((offsets[index] as number) - bodyStart) / body.length, 0, 1)
    result[index] = { block: Math.min(lastBlocks - 1, Math.floor(ratio * lastBlocks)), inner: 0 }
  }
  return result
}

// The number of top-level blocks that count for a point: all but the empty
// paragraphs.
export function countBlocks(doc: PMNode): number {
  let count = 0
  doc.forEach((block) => {
    if (!isEmptyParagraph(block)) count += 1
  })
  return count
}

// The position in `doc` for a point. Empty paragraphs do not count, the same
// rule as `docPointsOf`. The position is always inside a block of text.
export function docPointToPos(doc: PMNode, point: DocPoint): number {
  let counted = 0
  let start = -1
  let size = 0
  doc.forEach((block, offset) => {
    if (start >= 0 || isEmptyParagraph(block)) return
    if (counted === point.block) {
      start = offset
      size = block.nodeSize
    }
    counted += 1
  })
  if (start < 0) return Selection.atEnd(doc).from
  const wanted = point.inner <= 0 ? start : start + Math.min(point.inner, size - 1)
  return textPosition(doc, wanted) ?? Selection.atEnd(doc).from
}

// The position in `doc` at the ratio (0 to 1) of its size, moved to the
// nearest text place. The change of the mode uses it for a very long
// document, where the map with the parser costs too much.
export function positionAtRatio(doc: PMNode, ratio: number): number {
  const wanted = Math.round(clamp(ratio, 0, 1) * doc.content.size)
  return textPosition(doc, wanted) ?? Selection.atEnd(doc).from
}

// The offset in `text` at the ratio (0 to 1) of its length, moved to the
// start of its line.
export function offsetAtRatio(text: string, ratio: number): number {
  return lineStartOf(text, Math.round(clamp(ratio, 0, 1) * text.length))
}
