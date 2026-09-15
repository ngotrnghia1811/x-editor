// The fidelity contract locks the frontmatter shape to one flat key, so a
// full YAML parser is not a named dependency the pipeline needs. This module
// reads and writes exactly the `theme` line at the string level, before the
// body ever reaches remark. A bare `---` at the top of a document is
// ambiguous with a thematic break in CommonMark. Slicing the frontmatter
// block off before remark parses the body removes that ambiguity entirely.
const FRONTMATTER_BLOCK = /^---\r?\n([\s\S]*?)\r?\n---\r?\n\r?\n?/

export interface ParsedFrontmatter {
  theme: string | null
  body: string
}

export function extractFrontmatter(source: string): ParsedFrontmatter {
  const match = FRONTMATTER_BLOCK.exec(source)
  if (!match) {
    return { theme: null, body: source }
  }

  const block = match[1] ?? ""
  const themeLine = /^theme:\s*(.+?)\s*$/m.exec(block)
  const theme = themeLine?.[1] ?? null
  const body = source.slice(match[0].length)
  return { theme, body }
}

export function applyFrontmatter(theme: string | null, body: string): string {
  if (!theme) return body
  return `---\ntheme: ${theme}\n---\n\n${body}`
}
