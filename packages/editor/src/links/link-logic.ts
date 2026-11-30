import type { Mark, MarkType, Node as ProseNode } from "@milkdown/kit/prose/model"
import type { EditorState, Transaction } from "@milkdown/kit/prose/state"
import { Mapping, Transform } from "@milkdown/kit/prose/transform"
import { filterByLabel } from "../palette/palette-logic"
import { documentIdFromHref, documentLinkHref } from "./document-link"

// Unit 27C, W3: the rules of the document links on a ProseMirror document.
// No DOM code here, so `tests/link-logic.test.ts` runs them under plain
// Node with the test schema.

// The two characters that open the document picker.
export const PICKER_TRIGGER = "[["

// The longest filter text after "[[". WHY a limit: a long text after "[["
// is a sentence, not the start of a title, and the picker must not stay
// open over a whole paragraph.
export const MAX_PICKER_QUERY_LENGTH = 80

// The most rows in the picker. The filter narrows the list as the user
// types.
export const MAX_PICKER_ROWS = 50

// The filter text of an open picker: the text from the end of "[[" at
// `from` to the cursor at `head`. Null when the picker must close: the
// "[[" is gone, the cursor left the block or moved before the "[[", or the
// text holds a "]" or is too long.
export function pickerQueryAt(doc: ProseNode, from: number, head: number): string | null {
  const start = from + PICKER_TRIGGER.length
  if (from < 0 || head < start || head > doc.content.size) return null
  const $from = doc.resolve(from)
  const $head = doc.resolve(head)
  if (!$from.parent.isTextblock || $from.parent !== $head.parent || $from.parent.type.spec.code) return null
  if (doc.textBetween(from, start) !== PICKER_TRIGGER) return null
  const query = doc.textBetween(start, head)
  if (query.length > MAX_PICKER_QUERY_LENGTH || /[\]\n]/.test(query)) return null
  return query
}

// True when the text just before `head` is "[[" in a block where a link can
// go: a text block that is not a code block, with no inline code mark and
// no link mark at the cursor.
export function endsWithTrigger(state: EditorState, head: number): boolean {
  if (head < PICKER_TRIGGER.length) return false
  const $head = state.doc.resolve(head)
  if (!$head.parent.isTextblock || $head.parent.type.spec.code) return false
  if ($head.parentOffset < PICKER_TRIGGER.length) return false
  if (state.doc.textBetween(head - PICKER_TRIGGER.length, head) !== PICKER_TRIGGER) return false
  return !$head.marks().some((mark) => mark.type.spec.code === true || mark.type.name === "link")
}

export interface PickerDocument {
  id: string
  title: string
}

// The rows of the picker: the documents whose title holds the filter text,
// in the order of the sidebar, with no row for the open document, at most
// `MAX_PICKER_ROWS`. WHY no row for the open document: a link from a
// document to itself opens nothing new.
export function pickerRows<T extends PickerDocument>(documents: readonly T[], query: string, openId: string | null): T[] {
  const others = documents.filter((document) => document.id !== openId)
  const withLabel = others.map((document) => ({ document, label: document.title }))
  return filterByLabel(withLabel, query)
    .slice(0, MAX_PICKER_ROWS)
    .map((row) => row.document)
}

function documentLinkMark(marks: readonly Mark[], linkType: MarkType): Mark | null {
  return marks.find((mark) => mark.type === linkType && documentIdFromHref(mark.attrs["href"]) !== null) ?? null
}

// One run of text with a document link mark.
export interface DocumentLinkRange {
  from: number
  to: number
  id: string
}

// Every document link in `doc`, in the order of the text. Text next to
// each other with the same address counts as one link.
export function documentLinkRanges(doc: ProseNode, linkType: MarkType): DocumentLinkRange[] {
  const ranges: DocumentLinkRange[] = []
  doc.descendants((node, pos) => {
    if (!node.isText) return true
    const mark = documentLinkMark(node.marks, linkType)
    if (!mark) return false
    const id = documentIdFromHref(mark.attrs["href"]) as string
    const last = ranges[ranges.length - 1]
    if (last && last.to === pos && last.id === id) last.to = pos + node.nodeSize
    else ranges.push({ from: pos, to: pos + node.nodeSize, id })
    return false
  })
  return ranges
}

// The document link at `pos`, or null. A position at either end of the
// link counts.
export function documentLinkAt(doc: ProseNode, linkType: MarkType, pos: number): DocumentLinkRange | null {
  return documentLinkRanges(doc, linkType).find((range) => range.from <= pos && pos <= range.to) ?? null
}

// The first document link to one of `ids`, or null.
export function firstLinkTo(doc: ProseNode, linkType: MarkType, ids: readonly string[]): DocumentLinkRange | null {
  const wanted = new Set(ids)
  return documentLinkRanges(doc, linkType).find((range) => wanted.has(range.id)) ?? null
}

// The links whose target is not in the list now, for the broken style.
export function brokenLinkRanges(doc: ProseNode, linkType: MarkType, resolve: (id: string) => string | null): DocumentLinkRange[] {
  return documentLinkRanges(doc, linkType).filter((range) => resolve(range.id) === null)
}

// The positions of the pictures whose `href` is a document link (unit 38I).
function documentLinkPictures(doc: ProseNode): number[] {
  const positions: number[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === "image" && documentIdFromHref(node.attrs["href"]) !== null) positions.push(pos)
    return true
  })
  return positions
}

// Unit 27C: the export form of a document. The user chose that an export
// writes a document link as its text only, because the address works only
// inside x-editor. A picture with such a link is written as the picture only
// (unit 38I). Every other link, web links and Drive file links too, stays.
export function withoutDocumentLinks(doc: ProseNode, linkType: MarkType): ProseNode {
  const ranges = documentLinkRanges(doc, linkType)
  const pictures = documentLinkPictures(doc)
  if (ranges.length === 0 && pictures.length === 0) return doc
  const transform = new Transform(doc)
  for (const range of ranges) transform.removeMark(range.from, range.to, linkType)
  for (const pos of pictures) transform.setNodeAttribute(pos, "href", null)
  return transform.doc
}

// Unit 27C: the edit form of the link tooltip of Crepe runs the address
// through the sanitizer of Milkdown, which knows no `x-editor:` address.
// A confirm in that form with the address unchanged then replaces the link
// with a link to an empty address. This puts the document link back over
// the same text. It acts only when a link mark with an empty address
// replaced a document link mark.
export function restoreReplacedDocumentLinks(transactions: readonly Transaction[], oldState: EditorState, newState: EditorState, linkType: MarkType): Transaction | null {
  if (!transactions.some((tr) => tr.docChanged)) return null
  const before = documentLinkRanges(oldState.doc, linkType)
  if (before.length === 0) return null
  const mapping = new Mapping()
  for (const tr of transactions) mapping.appendMapping(tr.mapping)
  let tr: Transaction | null = null
  for (const range of before) {
    const from = mapping.map(range.from, 1)
    const to = mapping.map(range.to, -1)
    if (to <= from) continue
    let emptied = false
    let kept = false
    newState.doc.nodesBetween(from, to, (node) => {
      if (!node.isText) return true
      const link = node.marks.find((mark) => mark.type === linkType)
      if (link && link.attrs["href"] === "") emptied = true
      if (link && documentIdFromHref(link.attrs["href"]) !== null) kept = true
      return false
    })
    if (!emptied || kept) continue
    tr ??= newState.tr
    tr.removeMark(from, to, linkType).addMark(from, to, linkType.create({ href: documentLinkHref(range.id), title: null }))
  }
  return tr
}
