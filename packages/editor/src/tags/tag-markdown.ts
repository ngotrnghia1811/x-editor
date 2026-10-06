// Unit 28A, O3: a tag stays plain `#tag` text in the Markdown. The
// serializer of remark puts a backslash before a "#" at the start of a
// line (`mdast-util-to-markdown`, the "unsafe" rule for "#" at a break),
// because "# " there starts a heading. "#" and a letter is no heading in
// CommonMark (a heading needs a space after its "#" marks), so the backslash
// before a tag at the start of a line goes away. Export, the Markdown source,
// and its Copy button then write `#tag` the same as Obsidian reads it. No
// DOM code here, so `tests/tag-markdown.test.ts` runs it under plain Node.

// A "\#" at the start of the text or of a line, before a letter.
const ESCAPED_TAG_START = /(^|\n)\\#(?=\p{L})/gu

export function unescapeTagStarts(markdown: string): string {
  return markdown.includes("\\#") ? markdown.replace(ESCAPED_TAG_START, "$1#") : markdown
}

// The `text` handler of the remark serializer, in the form of
// `mdast-util-to-markdown` (`Handle`). The types stay loose, so this module
// needs no type package of mdast.
export type TextHandler = (node: unknown, parent: unknown, state: unknown, info: unknown) => string

// Wraps a `text` handler: the tag at the start of a line keeps no
// backslash.
export function keepTagStarts(handler: TextHandler): TextHandler {
  return (node, parent, state, info) => unescapeTagStarts(handler(node, parent, state, info))
}
