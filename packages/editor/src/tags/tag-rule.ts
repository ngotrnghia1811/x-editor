// Unit 28A, O3: tags. A tag is inline text, the same form as in Obsidian, so
// the Markdown stays portable: "#" and a letter, then letters, digits, "-",
// "_", or "/" (a nested tag such as `#project/x`). Unicode letters count as
// letters, so `#café` and `#ghi-chú` are tags. No DOM code here, so
// `tests/tag-rule.test.ts` runs every rule under plain Node.
//
// Text that is not a tag:
// - "#" right after a letter, a digit, "_", "-", "/", "&", "#", or "\", so
//   `C#`, `a#b`, `&#123;`, `##x`, and the end of `example.com/#part` are no
//   tags,
// - "# " with a space, the mark of a heading,
// - text inside a web address in the text (`https://x.org/a#part`),
// - text in a part that the caller skips: a code block, inline code, and
//   the text of a link.

// The longest tag, without the "#". A longer run is no tag.
export const MAX_TAG_LENGTH = 100

// One tag in a text.
export interface FoundTag {
  // The place of the "#" in the text.
  index: number
  // The length with the "#".
  length: number
  // The name as typed, without the "#", for example "Project/X".
  label: string
  // The name that the index uses: Unicode NFC and lower case, so `#Work`
  // and `#work` are one tag.
  key: string
}

// A part of the text to skip.
export interface TextRange {
  index: number
  length: number
}

// WHY a group before the "#" and not a lookbehind: an older Safari on an
// iPad has no lookbehind in a regular expression.
const TAG_PATTERN = /(^|[^\p{L}\p{M}\p{N}_&/#\\-])#(\p{L}[\p{L}\p{M}\p{N}_/-]*)/gu

// A web address in plain text. A "#" inside it is a part of the address.
const URL_PATTERN = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"]+/giu

export function tagKey(label: string): string {
  return label.normalize("NFC").toLowerCase()
}

// The ranges of the web addresses in `text`.
export function urlRanges(text: string): TextRange[] {
  const ranges: TextRange[] = []
  for (const match of text.matchAll(URL_PATTERN)) ranges.push({ index: match.index ?? 0, length: match[0].length })
  return ranges
}

function overlaps(index: number, length: number, ranges: readonly TextRange[]): boolean {
  return ranges.some((range) => index < range.index + range.length && range.index < index + length)
}

// Every tag in `text`, in the order of the text, with no tag in `skip` or in
// a web address.
export function findTags(text: string, skip: readonly TextRange[] = []): FoundTag[] {
  if (!text.includes("#")) return []
  const ranges = [...skip, ...urlRanges(text)]
  const found: FoundTag[] = []
  for (const match of text.matchAll(TAG_PATTERN)) {
    const index = (match.index ?? 0) + (match[1] ?? "").length
    // A "/" at the end belongs to the sentence, not to the tag.
    const label = (match[2] ?? "").replace(/\/+$/u, "")
    if (label.length === 0 || label.length > MAX_TAG_LENGTH) continue
    const length = label.length + 1
    if (overlaps(index, length, ranges)) continue
    found.push({ index, length, label, key: tagKey(label) })
  }
  return found
}

// The tag that the user types now: the text from a "#" to the caret, when
// that text can be the start of a tag. `before` is the text of the block
// before the caret. Returns the place of the "#" and the typed name, or
// null. The autocomplete of the editor uses it.
export function tagPrefixAt(before: string): { index: number; query: string } | null {
  const match = /(^|[^\p{L}\p{M}\p{N}_&/#\\-])#(\p{L}[\p{L}\p{M}\p{N}_/-]*)$/u.exec(before)
  if (!match) return null
  const query = match[2] ?? ""
  if (query.length > MAX_TAG_LENGTH) return null
  const index = match.index + (match[1] ?? "").length
  if (overlaps(index, query.length + 1, urlRanges(before))) return null
  return { index, query }
}

// The unique tags of a list, in the order of their first place, with the
// label of that first place.
export function uniqueTags(tags: readonly FoundTag[]): { key: string; label: string }[] {
  const seen = new Map<string, string>()
  for (const tag of tags) if (!seen.has(tag.key)) seen.set(tag.key, tag.label)
  return [...seen].map(([key, label]) => ({ key, label }))
}
