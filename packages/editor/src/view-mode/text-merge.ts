// Unit 28B: the text rules of the editable Markdown source, with no DOM and
// no editor, so `tests/text-merge.test.ts` runs them under plain Node.
// - `diffSequences`: the Myers diff of two lists.
// - `textChanges`: the smallest edits that turn one text into another, so
//   the caret and the scroll of the source stay where they are.
// - `mergeThreeWay`: the merge of the typed source text with a document
//   that changed while the user typed.
// - `droppedWords`: the words of the source that the document did not keep.

// One changed range: `a[aStart, aEnd)` becomes `b[bStart, bEnd)`.
export interface Hunk {
  readonly aStart: number
  readonly aEnd: number
  readonly bStart: number
  readonly bEnd: number
}

// One edit of a text, in the positions of the text before the edit. The
// shape is the change spec of CodeMirror.
export interface TextChange {
  readonly from: number
  readonly to: number
  readonly insert: string
}

// WHY a limit: the Myers trace holds about D * D numbers for D edits. Above
// the limit, the changed middle becomes one hunk. The result is still
// correct, only less fine.
export const MAX_DIFF_EDITS = 1500

// The hunks of the Myers diff of `a` and `b`, in order. The common start and
// the common end are cut first, so a small edit in a long text costs little.
export function diffSequences<T>(a: readonly T[], b: readonly T[], equal: (x: T, y: T) => boolean = Object.is, maxEdits = MAX_DIFF_EDITS): Hunk[] {
  let start = 0
  while (start < a.length && start < b.length && equal(a[start] as T, b[start] as T)) start += 1
  let aEnd = a.length
  let bEnd = b.length
  while (aEnd > start && bEnd > start && equal(a[aEnd - 1] as T, b[bEnd - 1] as T)) {
    aEnd -= 1
    bEnd -= 1
  }
  if (start === aEnd && start === bEnd) return []
  if (start === aEnd || start === bEnd) return [{ aStart: start, aEnd, bStart: start, bEnd }]

  const n = aEnd - start
  const m = bEnd - start
  const limit = Math.min(n + m, maxEdits)
  // `trace[d]` holds the furthest x on each diagonal k, from -d to d, at
  // index k + d.
  const trace: Int32Array[] = []
  let found = -1
  for (let d = 0; d <= limit && found < 0; d += 1) {
    const previous = d > 0 ? trace[d - 1] : undefined
    const current = new Int32Array(2 * d + 1)
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (!previous) x = 0
      else if (k === -d || (k !== d && (previous[k - 1 + d - 1] as number) < (previous[k + 1 + d - 1] as number))) x = previous[k + 1 + d - 1] as number
      else x = (previous[k - 1 + d - 1] as number) + 1
      let y = x - k
      while (x < n && y < m && equal(a[start + x] as T, b[start + y] as T)) {
        x += 1
        y += 1
      }
      current[k + d] = x
      if (x >= n && y >= m) found = d
    }
    trace.push(current)
  }
  if (found < 0) return [{ aStart: start, aEnd, bStart: start, bEnd }]

  // Walks back from the end. Each step is one deletion or one insertion.
  const steps: Hunk[] = []
  let x = n
  let k = n - m
  for (let d = found; d > 0; d -= 1) {
    const previous = trace[d - 1] as Int32Array
    const down = k === -d || (k !== d && (previous[k - 1 + d - 1] as number) < (previous[k + 1 + d - 1] as number))
    const previousK = down ? k + 1 : k - 1
    const previousX = previous[previousK + d - 1] as number
    const previousY = previousX - previousK
    if (down) steps.push({ aStart: start + previousX, aEnd: start + previousX, bStart: start + previousY, bEnd: start + previousY + 1 })
    else steps.push({ aStart: start + previousX, aEnd: start + previousX + 1, bStart: start + previousY, bEnd: start + previousY })
    x = previousX
    k = previousK
  }
  steps.reverse()
  const hunks: Hunk[] = []
  for (const step of steps) {
    const last = hunks[hunks.length - 1]
    if (last && last.aEnd === step.aStart && last.bEnd === step.bStart) {
      hunks[hunks.length - 1] = { aStart: last.aStart, aEnd: step.aEnd, bStart: last.bStart, bEnd: step.bEnd }
    } else {
      hunks.push(step)
    }
  }
  return hunks
}

// The lines of `text`. Each line keeps its line break, so the lines joined
// give back the exact text.
export function splitLines(text: string): string[] {
  const lines: string[] = []
  let start = 0
  while (start < text.length) {
    const end = text.indexOf("\n", start)
    const stop = end === -1 ? text.length : end + 1
    lines.push(text.slice(start, stop))
    start = stop
  }
  return lines
}

function offsetsOf(parts: readonly string[]): number[] {
  const offsets = [0]
  let total = 0
  for (const part of parts) {
    total += part.length
    offsets.push(total)
  }
  return offsets
}

// WHY a limit for the character diff inside a changed range of lines: it
// keeps the cost small for a pasted block. Above it, the range only loses
// its common start and end.
const MAX_CHARACTER_DIFF_LENGTH = 4000

function characterChanges(before: string, after: string, base: number): TextChange[] {
  if (before.length + after.length <= MAX_CHARACTER_DIFF_LENGTH) {
    // `Array.from` keeps a surrogate pair together, so no edit splits an
    // emoji.
    const a = Array.from(before)
    const b = Array.from(after)
    const aOffsets = offsetsOf(a)
    const bOffsets = offsetsOf(b)
    return diffSequences(a, b).map((hunk) => ({
      from: base + (aOffsets[hunk.aStart] as number),
      to: base + (aOffsets[hunk.aEnd] as number),
      insert: after.slice(bOffsets[hunk.bStart] as number, bOffsets[hunk.bEnd] as number),
    }))
  }
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let beforeEnd = before.length
  let afterEnd = after.length
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1
    afterEnd -= 1
  }
  return [{ from: base + start, to: base + beforeEnd, insert: after.slice(start, afterEnd) }]
}

// The edits that turn `before` into `after`: a line diff first, then a
// character diff inside each changed range of lines. The edits are in
// order and do not overlap, in the positions of `before`.
export function textChanges(before: string, after: string): TextChange[] {
  if (before === after) return []
  const a = splitLines(before)
  const b = splitLines(after)
  const aOffsets = offsetsOf(a)
  const bOffsets = offsetsOf(b)
  return diffSequences(a, b).flatMap((hunk) => {
    const from = aOffsets[hunk.aStart] as number
    const to = aOffsets[hunk.aEnd] as number
    return characterChanges(before.slice(from, to), after.slice(bOffsets[hunk.bStart] as number, bOffsets[hunk.bEnd] as number), from)
  })
}

// Applies `changes` (from `textChanges`) to `text`.
export function applyTextChanges(text: string, changes: readonly TextChange[]): string {
  let result = ""
  let cursor = 0
  for (const change of changes) {
    result += text.slice(cursor, change.from) + change.insert
    cursor = change.to
  }
  return result + text.slice(cursor)
}

interface SideHunk extends Hunk {
  readonly side: "ours" | "theirs"
}

export interface MergeResult<T> {
  readonly merged: T[]
  // The number of places where both sides changed the same part. Each one
  // keeps both versions.
  readonly conflicts: number
}

// Two hunks of the two sides overlap when they share a part of the base,
// or when both start at the same place. Hunks that only touch stay apart.
function overlaps(groupStart: number, groupEnd: number, hunk: Hunk): boolean {
  if (hunk.aStart < groupEnd) return true
  return hunk.aStart === groupStart
}

function sideRange<T>(side: readonly T[], hunks: readonly Hunk[], lo: number, hi: number, offset: number): T[] {
  const delta = hunks.reduce((sum, hunk) => sum + (hunk.bEnd - hunk.bStart) - (hunk.aEnd - hunk.aStart), 0)
  return side.slice(lo + offset, hi + offset + delta)
}

// The three-way merge of two edits of one base: `ours` and `theirs` both
// started from `base`. A part that one side changed takes that change. A
// part that both sides changed in the same way takes it once. A part that
// both sides changed in two ways keeps both: `resolve` gives the text.
export function mergeSequences<T>(
  base: readonly T[],
  ours: readonly T[],
  theirs: readonly T[],
  equal: (x: T, y: T) => boolean,
  resolve: (baseRange: T[], oursRange: T[], theirsRange: T[]) => { items: T[]; conflict: boolean },
): MergeResult<T> {
  const hunks: SideHunk[] = [
    ...diffSequences(base, ours, equal).map((hunk) => ({ ...hunk, side: "ours" as const })),
    ...diffSequences(base, theirs, equal).map((hunk) => ({ ...hunk, side: "theirs" as const })),
  ].sort((x, y) => x.aStart - y.aStart || x.aEnd - y.aEnd)

  const merged: T[] = []
  let conflicts = 0
  let cursor = 0
  let oursOffset = 0
  let theirsOffset = 0
  let index = 0
  while (index < hunks.length) {
    const first = hunks[index] as SideHunk
    const group: SideHunk[] = [first]
    let lo = first.aStart
    let hi = first.aEnd
    index += 1
    while (index < hunks.length && overlaps(lo, hi, hunks[index] as SideHunk)) {
      const next = hunks[index] as SideHunk
      group.push(next)
      lo = Math.min(lo, next.aStart)
      hi = Math.max(hi, next.aEnd)
      index += 1
    }
    merged.push(...base.slice(cursor, lo))
    const oursHunks = group.filter((hunk) => hunk.side === "ours")
    const theirsHunks = group.filter((hunk) => hunk.side === "theirs")
    const oursRange = sideRange(ours, oursHunks, lo, hi, oursOffset)
    const theirsRange = sideRange(theirs, theirsHunks, lo, hi, theirsOffset)
    if (oursHunks.length === 0) merged.push(...theirsRange)
    else if (theirsHunks.length === 0) merged.push(...oursRange)
    else if (oursRange.length === theirsRange.length && oursRange.every((item, at) => equal(item, theirsRange[at] as T))) merged.push(...oursRange)
    else {
      const resolved = resolve(base.slice(lo, hi), oursRange, theirsRange)
      merged.push(...resolved.items)
      if (resolved.conflict) conflicts += 1
    }
    oursOffset += oursHunks.reduce((sum, hunk) => sum + (hunk.bEnd - hunk.bStart) - (hunk.aEnd - hunk.aStart), 0)
    theirsOffset += theirsHunks.reduce((sum, hunk) => sum + (hunk.bEnd - hunk.bStart) - (hunk.aEnd - hunk.aStart), 0)
    cursor = hi
  }
  merged.push(...base.slice(cursor))
  return { merged, conflicts }
}

const sameString = (x: string, y: string): boolean => x === y

// WHY a limit for the character merge: the same reason as
// `MAX_CHARACTER_DIFF_LENGTH`.
const MAX_CHARACTER_MERGE_LENGTH = 20000

// The three-way merge of Markdown text, line by line. Two edits in one line,
// for example a word typed at the start of a paragraph here and a word
// typed at its end on another machine, merge character by character. Two
// edits of the same characters keep both lines: the document version
// first, then the typed version. No typed text and no remote text is lost.
export function mergeThreeWay(base: string, ours: string, theirs: string): { text: string; conflicts: number } {
  if (ours === base) return { text: theirs, conflicts: 0 }
  if (theirs === base || theirs === ours) return { text: ours, conflicts: 0 }
  const result = mergeSequences(splitLines(base), splitLines(ours), splitLines(theirs), sameString, (baseLines, oursLines, theirsLines) => {
    const baseText = baseLines.join("")
    const oursText = oursLines.join("")
    const theirsText = theirsLines.join("")
    if (baseText.length + oursText.length + theirsText.length <= MAX_CHARACTER_MERGE_LENGTH) {
      const characters = mergeSequences(Array.from(baseText), Array.from(oursText), Array.from(theirsText), sameString, (_b, o, t) => ({ items: [...t, ...o], conflict: true }))
      if (characters.conflicts === 0) return { items: [characters.merged.join("")], conflict: false }
    }
    const separator = theirsText.length > 0 && !theirsText.endsWith("\n") && oursText.length > 0 ? "\n" : ""
    return { items: [theirsText + separator + oursText], conflict: true }
  })
  return { text: result.merged.join(""), conflicts: result.conflicts }
}

// An HTML entity, for example "&amp;", is a spelling of one character. The
// document keeps the character, so the letters of the entity do not count.
const ENTITY = /&#?[A-Za-z0-9]+;/g
const WORD = /[\p{L}\p{N}]+/gu

// The words of `text`, with no HTML entity.
export function wordsOf(text: string): string[] {
  return text.replace(ENTITY, " ").match(WORD) ?? []
}

function countWords(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const word of wordsOf(text)) counts.set(word, (counts.get(word) ?? 0) + 1)
  return counts
}

// The words of `source` that `kept` holds fewer times, for example the
// words of a construct that the document has no place for. At most `limit`
// words, each once, in the order of `source`.
export function droppedWords(source: string, kept: string, limit = 5): string[] {
  const keptCounts = countWords(kept)
  const sourceCounts = countWords(source)
  const dropped: string[] = []
  for (const [word, count] of sourceCounts) {
    if (count > (keptCounts.get(word) ?? 0)) dropped.push(word)
    if (dropped.length >= limit) break
  }
  return dropped
}
