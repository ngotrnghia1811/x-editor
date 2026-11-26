import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model"
import { COLOR_MARK_NAMES, COLOR_MDAST_TYPES } from "./color-logic"
import { SIZE_MARK_NAME, SIZE_MDAST_TYPE } from "./size-logic"

// Unit 31A: bold stays in one piece around a colour span. The user chose
// "Fix the save order" on 2026-10-08 (ADR 0001, Decision 5, amended
// 2026-10-09).
//
// The serializer of Milkdown (`@milkdown/transformer`, `SerializerState`)
// opens the marks that start on the same text in the order of their
// priority, and a colour mark (20 or 30) opens before bold (50). It does
// not look ahead. So when a colour and bold start on the same word and the
// bold goes on further, the colour span closes after the word, and the
// bold, inside it, closes with it:
//
//   before: <span style="color: red">**x**</span> **bold**
//   after:  **<span style="color: red">x</span> bold**
//
// The rule of this module, for each text with a colour mark:
// - Each mark of the text that goes on further than the colour opens
//   outside the colour span, the one that goes on furthest first. A mark
//   that ends with the colour opens inside it, as before, so the common
//   form `<span style="color: red">**bold**</span>` does not change.
// - A true overlap: the colour is open, and a mark starts inside it and
//   goes on past its end. The colour span closes, the other mark opens,
//   and the colour span opens again inside it. So the colour span splits
//   in two, and bold, italic, strikethrough, a highlight, and a link stay
//   in one piece:
//
//   <span style="color: red">a</span>**<span style="color: red">b</span> c**
//
// - Inline code holds its text as one value, so it never holds a span,
//   and it stays as before.
// - Inside a word, for example "a" then a bold and coloured "x", the order
//   of Milkdown stays. WHY: CommonMark does not open `**` after a letter
//   and before `<`, so remark would write the letter as `&#x61;`.
// - Two format marks that overlap each other (bold and italic) split as
//   before. This module moves only the colour spans.
// - Unit 37B: the size mark (`fontSize`, priority 10) counts as a colour
//   span here. It is one `<span style="font-size: 14pt">`, so the same
//   rules keep bold, a link, and the other format marks in one piece.
//
// HOW: the serializer reads the marks of one text at a time. The
// `toMarkdown` runner of the doc node calls `planColorNesting` first, which
// stores for each coloured text how far each of its marks goes on. The
// runner of each colour mark calls `openColorMark`, which opens the marks
// that go on further before the span, with their own runners. A
// `withMark` of a mark that is already open does nothing, so each of those
// runners later on the same text does nothing. No DOM here, so
// `tests/color-markdown.test.ts` runs this module with the real serializer
// of Milkdown under plain Node.

// The facts of one text (or inline node) for the rule above.
export interface NestingFacts {
  // Each mark of the node that can span more than one node, with the
  // number of the nodes after this one in the same parent that have it too.
  reach: Array<{ mark: Mark; after: number }>
  // True when the node comes right after a letter or a digit of a text.
  inWord: boolean
}

// Unit 37B: the size mark is a span mark too. It has the lowest priority (10),
// so with the same reach it opens outside the colours:
// `<span style="font-size: 14pt"><span style="color: red">x</span></span>`.
const COLOR_NAMES_SET = new Set<string>([...Object.values(COLOR_MARK_NAMES), SIZE_MARK_NAME])

export function isColorMark(mark: Mark): boolean {
  return COLOR_NAMES_SET.has(mark.type.name)
}

// Inline code (`code: true` in its spec) writes its text as one value and
// closes after each node, so it never goes outside a span.
function spans(mark: Mark): boolean {
  return (mark.type.spec as { code?: boolean }).code !== true
}

function priority(mark: Mark): number {
  return (mark.type.spec as { priority?: number }).priority ?? 50
}

// A last character that is not white space and not punctuation or a
// symbol, the characters of the "flanking" rules of CommonMark.
const WORD_END = /[^\s\p{P}\p{S}]$/u

function sameFacts(a: NestingFacts, b: NestingFacts): boolean {
  return a.inWord === b.inWord && a.reach.length === b.reach.length && a.reach.every((entry, index) => entry.after === b.reach[index]?.after && entry.mark.eq(b.reach[index]?.mark as Mark))
}

// The facts of each inline child with a colour mark, in each textblock of
// the document. WHY null for a node seen twice with other facts: the
// runners get the node, not its place, and ProseMirror can share one node
// object between two places (a copy of a block). Such a node keeps the
// order of Milkdown.
export function planColorNesting(doc: PMNode): Map<PMNode, NestingFacts | null> {
  const plan = new Map<PMNode, NestingFacts | null>()
  doc.descendants((node) => {
    if (!node.inlineContent) return true
    let hasColor = false
    node.forEach((child) => {
      if (!hasColor && child.marks.some(isColorMark)) hasColor = true
    })
    if (!hasColor) return false
    // From the last child back: a mark reaches one node further than in
    // the next child when the next child has it too.
    const reachAfter: Array<Map<Mark, number>> = []
    for (let index = node.childCount - 1; index >= 0; index -= 1) {
      const child = node.child(index)
      const nextReach = reachAfter[index + 1]
      const nextMarks = index + 1 < node.childCount ? node.child(index + 1).marks : []
      const own = new Map<Mark, number>()
      for (const mark of child.marks) {
        if (!spans(mark)) continue
        const nextMark = nextMarks.find((candidate) => candidate.eq(mark))
        own.set(mark, nextMark && nextReach ? (nextReach.get(nextMark) ?? 0) + 1 : 0)
      }
      reachAfter[index] = own
    }
    node.forEach((child, _offset, index) => {
      if (!child.marks.some(isColorMark)) return
      const before = index > 0 ? node.child(index - 1) : null
      const facts: NestingFacts = {
        reach: [...(reachAfter[index] ?? new Map<Mark, number>())].map(([mark, after]) => ({ mark, after })),
        inWord: before !== null && before.isText && WORD_END.test(before.text ?? ""),
      }
      const known = plan.get(child)
      if (known === undefined) plan.set(child, facts)
      else if (known !== null && !sameFacts(known, facts)) plan.set(child, null)
    })
    return false
  })
  return plan
}

// The marks that must open outside the colour mark `color` of a node with
// these facts: each mark that reaches further, the furthest first, and for
// the same reach the lower priority first, as Milkdown orders them.
export function marksOutside(facts: NestingFacts, color: Mark): Mark[] {
  const own = facts.reach.find((entry) => entry.mark.eq(color))
  if (!own) return []
  return facts.reach
    .filter((entry) => entry.after > own.after)
    .sort((a, b) => b.after - a.after || priority(a.mark) - priority(b.mark))
    .map((entry) => entry.mark)
}

// The parts of `SerializerState` that the runner uses. `elements` is the
// stack of the open Markdown nodes (protected in `Stack`, a plain field at
// run time). WHY read it: only the stack tells which marks are open now,
// after the serializer closed the marks that ended on the text before.
interface StackElementLike {
  type: string
  props?: Record<string, unknown>
}

export interface NestingState {
  withMark(mark: Mark, type: string, value?: string, props?: Record<string, unknown>): unknown
  closeMark(mark: Mark): unknown
  openNode(type: string, value?: string, props?: Record<string, unknown>): unknown
  top(): StackElementLike | undefined
}

type MarkRunner = (state: NestingState, mark: Mark, node: PMNode) => unknown

function runnerOf(mark: Mark): MarkRunner | null {
  const runner = (mark.type.spec as { toMarkdown?: { runner?: MarkRunner } }).toMarkdown?.runner
  return typeof runner === "function" ? runner : null
}

// The plan of each serializer run, set by the doc runner.
const plans = new WeakMap<object, Map<PMNode, NestingFacts | null>>()

export function setNestingPlan(state: object, plan: Map<PMNode, NestingFacts | null>): void {
  plans.set(state, plan)
}

// The Markdown node that the runner of `mark` opens: its type and its
// properties, from a run on a new state of the same class. WHY: the stack
// holds Markdown nodes, and this ties each of them to its mark.
const signatures = new WeakMap<Mark, string | null>()

function signatureOf(element: StackElementLike): string {
  return JSON.stringify([element.type, element.props ?? {}])
}

function markSignature(state: NestingState, mark: Mark, node: PMNode): string | null {
  const known = signatures.get(mark)
  if (known !== undefined) return known
  let signature: string | null = null
  const runner = runnerOf(mark)
  const Scratch = (state as unknown as { constructor?: new (schema: unknown) => NestingState }).constructor
  const schema = (state as { schema?: unknown }).schema
  if (runner && Scratch && schema) {
    try {
      const scratch = new Scratch(schema)
      scratch.openNode("x-scratch")
      runner(scratch, mark, node)
      const top = scratch.top()
      signature = top && top.type !== "x-scratch" ? signatureOf(top) : null
    } catch {
      signature = null
    }
  }
  signatures.set(mark, signature)
  return signature
}

// The open marks of the current textblock, from the outermost, or null
// when a Markdown node of the stack matches no mark of the node.
function openMarks(state: NestingState, node: PMNode): Mark[] | null {
  const elements = (state as { elements?: unknown }).elements
  if (!Array.isArray(elements)) return null
  let first = elements.length
  while (first > 0 && (elements[first - 1] as StackElementLike).props?.["isMark"] === true) first -= 1
  const result: Mark[] = []
  for (const element of elements.slice(first) as StackElementLike[]) {
    const signature = signatureOf(element)
    const mark = node.marks.find((candidate) => spans(candidate) && markSignature(state, candidate, node) === signature)
    if (!mark) return null
    result.push(mark)
  }
  return result
}

function openWithRunner(state: NestingState, mark: Mark, node: PMNode): void {
  runnerOf(mark)?.(state, mark, node)
}

// The runner of a colour mark: the rule above, then the span itself.
export function openColorMark(state: NestingState, mark: Mark, node: PMNode, color: string): void {
  const type = mark.type.name === COLOR_MARK_NAMES.background ? COLOR_MDAST_TYPES.background : COLOR_MDAST_TYPES.text
  openSpanMark(state, mark, node, type, { color })
}

// Unit 37B: the runner of the size mark, the same rule.
export function openSizeMark(state: NestingState, mark: Mark, node: PMNode, size: number): void {
  openSpanMark(state, mark, node, SIZE_MDAST_TYPE, { size })
}

function openSpanMark(state: NestingState, mark: Mark, node: PMNode, type: string, props: Record<string, unknown>): void {
  const openSelf = () => state.withMark(mark, type, undefined, props)
  const facts = plans.get(state)?.get(node)
  const outside = facts ? marksOutside(facts, mark) : []
  if (facts && outside.length > 0) arrangeOutside(state, mark, node, facts, outside, openSelf)
  openSelf()
}

function arrangeOutside(state: NestingState, mark: Mark, node: PMNode, facts: NestingFacts, outside: Mark[], openSelf: () => void): void {
  const open = openMarks(state, node)
  if (open === null) return
  const at = open.findIndex((candidate) => candidate.eq(mark))
  if (at < 0) {
    if (!facts.inWord) for (const entry of outside) openWithRunner(state, entry, node)
    return
  }
  // The span is open. A mark that must go outside it and is not open yet
  // starts inside the span and goes on past it: the true overlap.
  if (outside.every((candidate) => open.some((entry) => entry.eq(candidate)))) return
  const above = open.slice(at + 1)
  for (const entry of [...above].reverse()) state.closeMark(entry)
  state.closeMark(mark)
  for (const entry of outside) openWithRunner(state, entry, node)
  openSelf()
  // The marks that were inside the span open again inside it, in their
  // order. Their own runners on this text then do nothing.
  for (const entry of above) openWithRunner(state, entry, node)
}
