// The fidelity contract locks the frontmatter shape to no fixed key set: an
// imported file can carry `title`, `date`, `tags`, `author`, or any other
// flat key, and every one of them must survive an import/export round
// trip. A full YAML parser is still not a named dependency this pipeline
// needs, because every case observed in real Obsidian and Hugo notes is
// either a flat `key: value` line or a line this module keeps as raw,
// untouched text, for example a list item nested under a key. A bare
// `---` at the top of a document is ambiguous with a thematic break in
// CommonMark, so this module also validates the block content before it
// treats the block as frontmatter, instead of trusting the closing fence
// alone the way the old regex-only check did.
const FRONTMATTER_BLOCK = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\r?\n?/

// A `pair` is a line this module read as `key: value`. A `raw` line is
// anything else inside a genuine frontmatter block, for example a list
// item under a `tags:` key. Keeping both kinds in one ordered array is
// what lets `applyFrontmatter` write the block back in the same key
// order it read, with no shape this module does not model dropped.
export type FrontmatterEntry =
  | { readonly type: "pair"; readonly key: string; readonly value: string }
  | { readonly type: "raw"; readonly text: string }

// `themeIndex` records where the `theme` key sat among the OTHER entries,
// so `applyFrontmatter` can splice a live theme value back into its
// original position instead of always appending it at the end. `null`
// means the source carried no `theme` key at all.
export interface FrontmatterExtras {
  readonly entries: readonly FrontmatterEntry[]
  readonly themeIndex: number | null
}

export const EMPTY_FRONTMATTER_EXTRAS: FrontmatterExtras = { entries: [], themeIndex: null }

export interface ParsedFrontmatter {
  theme: string | null
  body: string
  extras: FrontmatterExtras
}

// A line with no leading whitespace and a colon reads as `key: value`.
// Splitting on the FIRST colon only, not the last, is what lets a value
// that itself contains a colon, for example `title: A: B`, survive
// intact as the value `A: B`. An indented line, for example a list item
// continuing a multi-line value, keeps its own leading whitespace, so it
// never matches here and instead falls through to the `raw` branch,
// verbatim.
function parseFrontmatterLine(line: string): FrontmatterEntry {
  const isIndented = line.startsWith(" ") || line.startsWith("\t")
  const colonIndex = line.indexOf(":")
  if (!isIndented && colonIndex > 0) {
    const key = line.slice(0, colonIndex).trim()
    const value = line.slice(colonIndex + 1).trim()
    if (key.length > 0) return { type: "pair", key, value }
  }
  return { type: "raw", text: line }
}

// A key with an empty value must round-trip as `key:`, with no trailing
// space, not `key: `. Obsidian and Hugo both write an empty list-holder
// key this way, for example `tags:` immediately followed by indented `-`
// lines, so a trailing space here would fail the round trip on that real
// case, not only on a synthetic one.
function formatFrontmatterEntry(entry: FrontmatterEntry): string {
  if (entry.type === "raw") return entry.text
  return entry.value.length > 0 ? `${entry.key}: ${entry.value}` : `${entry.key}:`
}

// A candidate block only counts as frontmatter when it holds at least one
// `key: value` line. This is what tells a real frontmatter fence apart
// from a thematic break followed by a blank line and a paragraph, for
// example `"---\n\nSome text\n\n---\n\nMore text"`: the old regex alone
// matched through both `---` lines and threw "Some text" away as if it
// were frontmatter content, because it never checked what the text
// between the fences actually was.
function isGenuineFrontmatterBlock(lines: readonly FrontmatterEntry[]): boolean {
  return lines.some((entry) => entry.type === "pair")
}

export function extractFrontmatter(source: string): ParsedFrontmatter {
  const match = FRONTMATTER_BLOCK.exec(source)
  if (!match) {
    return { theme: null, body: source, extras: EMPTY_FRONTMATTER_EXTRAS }
  }

  const rawBlock = match[1] ?? ""
  const lines = rawBlock.length > 0 ? rawBlock.split(/\r?\n/).map(parseFrontmatterLine) : []

  if (!isGenuineFrontmatterBlock(lines)) {
    return { theme: null, body: source, extras: EMPTY_FRONTMATTER_EXTRAS }
  }

  let theme: string | null = null
  let themeIndex: number | null = null
  const entries: FrontmatterEntry[] = []

  for (const entry of lines) {
    if (entry.type === "pair" && entry.key === "theme") {
      theme = entry.value.length > 0 ? entry.value : null
      themeIndex = entries.length
      continue
    }
    entries.push(entry)
  }

  const body = source.slice(match[0].length)
  return { theme, body, extras: { entries, themeIndex } }
}

// Rebuilds the frontmatter block in the exact key order `extractFrontmatter`
// read, with the live `theme` value spliced back into the position it
// originally held. A `theme` this call receives but the source never had
// lands at the end, matching the block this function always wrote before
// this module tracked any other key.
export function applyFrontmatter(
  theme: string | null,
  body: string,
  extras: FrontmatterExtras = EMPTY_FRONTMATTER_EXTRAS,
): string {
  const ordered = [...extras.entries]
  if (theme) {
    const themeEntry: FrontmatterEntry = { type: "pair", key: "theme", value: theme }
    const insertAt =
      extras.themeIndex !== null && extras.themeIndex <= ordered.length ? extras.themeIndex : ordered.length
    ordered.splice(insertAt, 0, themeEntry)
  }
  if (ordered.length === 0) return body

  const lines = ordered.map(formatFrontmatterEntry)
  return `---\n${lines.join("\n")}\n---\n\n${body}`
}
