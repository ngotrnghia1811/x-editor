// Unit 27B, S4: the changes between a version and the document now, for
// the preview of the History dialog. Pure functions, so
// `tests/version-diff.test.ts` runs them under plain Node.
//
// WHY two levels, blocks first and words second:
// - A block (a paragraph, a heading, a list item, a line of a code block)
//   is one line of the plain text (`search/plain-text.ts`). A diff of the
//   blocks first keeps a long document fast: the blocks that did not change
//   leave the diff as one piece each.
// - Inside a block that changed, a word diff shows the words that changed,
//   and not the whole block. A character diff shows noise inside a word
//   that was retyped.
// WHY no dependency (for example jsdiff): the Myers diff below is about 60
// lines, and the editor bundle stays as it is.

export type DiffKind = "same" | "added" | "removed"

export interface DiffPart {
  kind: DiffKind
  text: string
}

interface Run<T> {
  kind: DiffKind
  items: T[]
}

// Above this number of edits, a region counts as removed and added as a
// whole. WHY: the Myers diff keeps memory in the square of the edits (about
// 4 MB for 1,000 edits), and a wholly new text gains nothing from a finer
// diff.
const MAX_EDITS = 1000

function pushRun<T>(runs: Run<T>[], kind: DiffKind, items: readonly T[]): void {
  if (items.length === 0) return
  const last = runs[runs.length - 1]
  if (last && last.kind === kind) last.items.push(...items)
  else runs.push({ kind, items: [...items] })
}

// The Myers diff of `a` (old) and `b` (new): runs of items that both hold,
// that only `b` holds ("added"), and that only `a` holds ("removed"), in
// order. In a replaced region, the removed run comes before the added run.
export function diffSequences<T>(a: readonly T[], b: readonly T[], maxEdits: number = MAX_EDITS): Run<T>[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }
  const runs: Run<T>[] = []
  pushRun(runs, "same", a.slice(0, start))
  for (const run of middleDiff(a.slice(start, endA), b.slice(start, endB), maxEdits)) pushRun(runs, run.kind, run.items)
  pushRun(runs, "same", a.slice(endA))
  return runs
}

function middleDiff<T>(a: readonly T[], b: readonly T[], maxEdits: number): Run<T>[] {
  const n = a.length
  const m = b.length
  if (n === 0 || m === 0) {
    const runs: Run<T>[] = []
    pushRun(runs, "removed", a)
    pushRun(runs, "added", b)
    return runs
  }
  const max = Math.min(n + m, maxEdits)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  // The furthest x of each diagonal before each number of edits, kept for
  // the walk back. Entry `d` holds the diagonals -d-1 to d+1 only.
  const trace: Int32Array[] = []
  let found = -1
  for (let d = 0; d <= max && found < 0; d += 1) {
    trace.push(v.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0)) ? (v[offset + k + 1] ?? 0) : (v[offset + k - 1] ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        found = d
        break
      }
    }
  }
  if (found < 0) {
    const runs: Run<T>[] = []
    pushRun(runs, "removed", a)
    pushRun(runs, "added", b)
    return runs
  }
  // Walk back from the end, one edit at a time.
  const backwards: Array<{ kind: DiffKind; item: T }> = []
  let x = n
  let y = m
  for (let d = found; d > 0; d -= 1) {
    const previous = trace[d] ?? new Int32Array(0)
    const at = (diagonal: number): number => previous[diagonal + d + 1] ?? 0
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const prevK = down ? k + 1 : k - 1
    const prevX = at(prevK)
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x -= 1
      y -= 1
      backwards.push({ kind: "same", item: a[x] as T })
    }
    if (down) {
      y -= 1
      backwards.push({ kind: "added", item: b[y] as T })
    } else {
      x -= 1
      backwards.push({ kind: "removed", item: a[x] as T })
    }
  }
  while (x > 0 && y > 0) {
    x -= 1
    y -= 1
    backwards.push({ kind: "same", item: a[x] as T })
  }
  const runs: Run<T>[] = []
  for (let index = backwards.length - 1; index >= 0; index -= 1) {
    const step = backwards[index]
    if (step) pushRun(runs, step.kind, [step.item])
  }
  return orderReplacements(runs)
}

// Puts a removed run before the added run next to it, so a replaced region
// reads "old, then new".
function orderReplacements<T>(runs: Run<T>[]): Run<T>[] {
  const ordered: Run<T>[] = []
  let index = 0
  while (index < runs.length) {
    const run = runs[index] as Run<T>
    if (run.kind === "same") {
      ordered.push(run)
      index += 1
      continue
    }
    const removed: T[] = []
    const added: T[] = []
    while (index < runs.length && (runs[index] as Run<T>).kind !== "same") {
      const change = runs[index] as Run<T>
      if (change.kind === "removed") removed.push(...change.items)
      else added.push(...change.items)
      index += 1
    }
    if (removed.length > 0) ordered.push({ kind: "removed", items: removed })
    if (added.length > 0) ordered.push({ kind: "added", items: added })
  }
  return ordered
}

// Words, runs of white space, and single other signs. A word holds letters,
// digits, and "_" of any language.
export function splitWords(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []
}

function pushPart(parts: DiffPart[], kind: DiffKind, text: string): void {
  if (text.length === 0) return
  const last = parts[parts.length - 1]
  if (last && last.kind === kind) last.text += text
  else parts.push({ kind, text })
}

// The changes from `oldText` (the version) to `newText` (the document now).
// Each block ends with "\n" in both texts. "added" is text that the document
// holds now and the version does not. "removed" is text that the version
// holds and the document does not hold now.
export function diffText(oldText: string, newText: string): DiffPart[] {
  const oldBlocks = splitBlocks(oldText)
  const newBlocks = splitBlocks(newText)
  const parts: DiffPart[] = []
  const runs = diffSequences(oldBlocks, newBlocks)
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index] as Run<string>
    const next = runs[index + 1]
    if (run.kind === "removed" && next?.kind === "added") {
      // Changed blocks: the words that changed inside them.
      for (const word of joinChanges(diffSequences(splitWords(run.items.join("")), splitWords(next.items.join(""))))) pushPart(parts, word.kind, word.items.join(""))
      index += 1
      continue
    }
    pushPart(parts, run.kind, run.items.join(""))
  }
  return parts
}

// Joins two changes that only white space keeps apart into one change. WHY:
// a sentence that changed as a whole otherwise reads "old new old new" one
// word at a time. With the join, the old words come first, then the new.
function joinChanges(runs: Run<string>[]): Run<string>[] {
  const joined: Run<string>[] = []
  runs.forEach((run, index) => {
    const before = joined[joined.length - 1]
    const after = runs[index + 1]
    if (run.kind === "same" && run.items.join("").trim().length === 0 && before && before.kind !== "same" && after && after.kind !== "same") {
      pushRun(joined, "removed", run.items)
      pushRun(joined, "added", run.items)
      return
    }
    pushRun(joined, run.kind, run.items)
  })
  return orderReplacements(joined)
}

// The blocks of a plain text, each with its line break.
function splitBlocks(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

export interface DiffSummary {
  addedChars: number
  removedChars: number
}

export function summarizeDiff(parts: readonly DiffPart[]): DiffSummary {
  let addedChars = 0
  let removedChars = 0
  for (const part of parts) {
    if (part.kind === "added") addedChars += part.text.length
    else if (part.kind === "removed") removedChars += part.text.length
  }
  return { addedChars, removedChars }
}
