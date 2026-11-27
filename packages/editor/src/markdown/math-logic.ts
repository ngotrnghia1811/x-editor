// Unit 37C: the rules that keep a dollar amount plain text when Crepe's
// LaTeX feature is on. Pure code with no DOM and no Milkdown, so
// `tests/math-markdown.test.ts` runs it under plain Node.
//
// WHY: `remark-math` (the parser of Crepe's Latex feature) reads
// `costs $5 and $10` as the math `5 and ` between two dollar signs. It also
// writes each `$` of a plain text as `\$`, so `costs $5.` changed on save.
// The rules of Pandoc fix both, and they are the rules here for a single
// `$`:
// - The opening `$` has no space or line end after it.
// - The closing `$` has no space or line end before it.
// - The closing `$` has no digit after it.
// A run of two or more `$` is not a dollar amount, so it keeps the rules of
// `remark-math`.

export const MATH_BLOCK_LANGUAGE = "LaTeX"
export const MATH_INLINE_NODE = "math_inline"

// The form of a block that `remark-math` reads: Crepe turns it into a code
// block of this language (`$$`, the slash item, and the `$$ ` input rule).
// WHY an exact match: Crepe also turns a fenced block of the language
// `latex` (any case) into `$$` on save. A fence like that is a code sample,
// and it keeps its fence here. Only a fence of the exact language `LaTeX`
// cannot be told from a math block.
export function isMathBlockLanguage(language: unknown): boolean {
  return language === MATH_BLOCK_LANGUAGE
}

const DOLLAR_CODE = 36
const isSpaceChar = (char: string | undefined): boolean => char === undefined || /\s/u.test(char)
const isDigitChar = (char: string | undefined): boolean => char !== undefined && char >= "0" && char <= "9"

// A code of `micromark`: a character code, a negative number for a tab, a
// virtual space, or a line ending, and `null` for the end of the input.
export type MicromarkCode = number | null

const isSpaceCode = (code: MicromarkCode | undefined): boolean => code === undefined || code === null || code < 0 || code === 32 || code === 160
const isDigitCode = (code: MicromarkCode | undefined): boolean => code !== undefined && code !== null && code >= 48 && code <= 57

// The tokenizer of `remark-math` found one inline math between dollar
// signs. `consumed` holds its codes, with the opening and the closing
// sequence, and `next` is the code after it. True keeps the math.
export function inlineMathAllowed(consumed: readonly MicromarkCode[], next: MicromarkCode): boolean {
  let open = 0
  while (consumed[open] === DOLLAR_CODE) open += 1
  if (open !== 1) return true
  const first = consumed[1]
  const last = consumed[consumed.length - 2]
  return !isSpaceCode(first) && !isSpaceCode(last) && !isDigitCode(next)
}

// The positions of the `$` of a text that must keep a backslash in the file.
// Without it, the text would read as math, or as an escaped sign. The scan
// follows the tokenizer of `remark-math`: from a run of `$`, the next run of
// the same size closes it, a run of another size is plain text, and a
// closing run that breaks the rules above means no math, so the scan goes
// on after the opening run.
export function mathDollarPositions(value: string): number[] {
  const pairs = findMathPairs(value)
  const positions = new Set<number>()
  for (const pair of pairs) {
    for (let offset = 0; offset < pair.size; offset += 1) {
      positions.add(pair.open + offset)
      positions.add(pair.close + offset)
    }
  }
  // `\$` still ends a math that an earlier bare `$` opened, and it ends it
  // under looser rules than a bare `$` of this text. So when one pair is
  // found, each `$` of the text gets its backslash and none stays an opener.
  // The same holds for `$$` at the start of a line: the base writer gives
  // its first `$` a backslash, and the rest would read as an opener.
  if (positions.size > 0 || /(^|\n)\$\$/.test(value)) {
    for (let at = 0; at < value.length; at += 1) {
      if (value[at] === "$") positions.add(at)
    }
  }
  return [...positions].sort((a, b) => a - b)
}

// One math that the scan found: `open` and `close` are the positions of the
// first `$` of the opening and the closing run, and `size` is the length of
// both runs. Unit 38E reads the same pairs to repair escaped math.
export interface MathPair {
  readonly open: number
  readonly close: number
  readonly size: number
}

// The pairs of a text that `remark-math` reads as math, with the rules of
// Pandoc for a single `$`. The scan follows the tokenizer of `remark-math`:
// from a run of `$`, the next run of the same size closes it, a run of
// another size is plain text, and a closing run that breaks the rules above
// means no math, so the scan goes on after the opening run.
export function findMathPairs(value: string): MathPair[] {
  const pairs: MathPair[] = []
  let index = 0
  while (index < value.length) {
    if (value[index] !== "$") {
      index += 1
      continue
    }
    let openEnd = index
    while (value[openEnd] === "$") openEnd += 1
    const size = openEnd - index
    let close = -1
    let scan = openEnd
    while (scan < value.length) {
      if (value[scan] !== "$") {
        scan += 1
        continue
      }
      let runEnd = scan
      while (value[runEnd] === "$") runEnd += 1
      if (runEnd - scan === size) {
        close = scan
        break
      }
      scan = runEnd
    }
    const content = close < 0 ? "" : value.slice(openEnd, close)
    const makesMath = close >= 0 && (size > 1 || (content.length > 0 && !isSpaceChar(content[0]) && !isSpaceChar(content[content.length - 1]) && !isDigitChar(value[close + 1])))
    if (makesMath) {
      pairs.push({ open: index, close, size })
      index = close + size
    } else {
      index = openEnd
    }
  }
  return pairs
}

// The pieces of a text between the `$` that need a backslash. The writer
// writes `\$` between the pieces.
export function splitAtMathDollars(value: string): string[] | null {
  const positions = mathDollarPositions(value)
  if (positions.length === 0) return null
  const pieces: string[] = []
  let from = 0
  for (const position of positions) {
    pieces.push(value.slice(from, position))
    from = position + 1
  }
  pieces.push(value.slice(from))
  return pieces
}

// The text of an inline math node as the file holds it. A value with a
// space at an end is trimmed, because the closing sign must follow a
// character of the math. A value with no text writes nothing, because `$$`
// is not an empty math. A math before a digit uses the form `$$x$$`,
// because a single `$` before a digit does not close a math.
export function inlineMathMarkdown(value: string, followedByDigit: boolean): string {
  const content = value.trim()
  if (content === "") return ""
  // The sign is longer than each run of `$` in the math. A math that starts
  // or ends with `$` gets a space at each end, which the reader removes.
  let longest = 0
  for (const run of content.match(/\$+/g) ?? []) longest = Math.max(longest, run.length)
  const fence = "$".repeat(Math.max(followedByDigit ? 2 : 1, longest + 1))
  const pad = content.startsWith("$") || content.endsWith("$") ? " " : ""
  return `${fence}${pad}${content}${pad}${fence}`
}

// Crepe turns `$text$` into a math node as soon as the closing `$` is
// typed. This answers "keep this `$` as a plain character": `before` is the
// text of the line up to the caret, and the typed `$` is the next
// character. It matches the rule of Crepe (`input-rule.ts`) and adds the
// rules of Pandoc, so "costs $5 and $" stays text.
const CREPE_INLINE_RULE = /\$([^$]+)$/
export function typedDollarStaysText(before: string): boolean {
  const match = CREPE_INLINE_RULE.exec(before)
  if (!match) return false
  const content = match[1] ?? ""
  return isSpaceChar(content[0]) || isSpaceChar(content[content.length - 1])
}
