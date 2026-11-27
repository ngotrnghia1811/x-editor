// Unit 27D, W2: the shapes that the document index accepts for its new
// fields. WHY a check: an entry comes from the network, from any build on
// any machine. A separate module, so `document-index.ts` and
// `document-groups.ts` share it with no import cycle.
import { COLOR_NAMES, type ColorName } from "../markdown/color-logic"

const GROUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isGroupId(value: unknown): value is string {
  return typeof value === "string" && GROUP_ID_PATTERN.test(value)
}

export function isDailyDate(value: unknown): value is string {
  return typeof value === "string" && DAILY_DATE_PATTERN.test(value)
}

// Unit 34B: the color tag of a document or a group. One of the 9 names of
// the text colors (`markdown/color-logic.ts`), nothing else. The field is
// `colorTag`, so it never clashes with the color of a text.
export function isColorTag(value: unknown): value is ColorName {
  return typeof value === "string" && (COLOR_NAMES as readonly string[]).includes(value)
}

// Unit 38F: the icon of a document, one emoji. The field is `icon` in the
// synced index entry, never in the .md file. The rule: exactly one grapheme
// (so a flag or a skin tone counts as one), at most 16 UTF-8 bytes, no
// space and no control character. WHY the byte limit: the value comes from the
// network, and a long text must not reach the index or the sidebar.
export const MAX_ICON_BYTES = 16

// WHY the fallback: a build with no `Intl.Segmenter` must not make every icon
// invalid. The fallback joins the parts of one emoji (a joiner and the next
// picture, a variation mark, a skin tone, a keycap, a flag pair), then counts
// the code points that remain.
const SEGMENTER = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null
const EMOJI_PART = /\u200d\p{Extended_Pictographic}|[\ufe0e\ufe0f\u20e3\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]|(?<=[\u{1f1e6}-\u{1f1ff}])[\u{1f1e6}-\u{1f1ff}]/gu

export function graphemeCount(value: string): number {
  if (SEGMENTER !== null) return Array.from(SEGMENTER.segment(value)).length
  return Array.from(value.replace(EMOJI_PART, "")).length
}

export function isDocumentIcon(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false
  if (new TextEncoder().encode(value).length > MAX_ICON_BYTES) return false
  // A space or a control character fails. The joiner (U+200D) is a format
  // character and the variation selectors (U+FE00 to U+FE0F) are marks. Both
  // stay allowed, because they join or style the parts of one emoji. A value
  // of these characters only fails, because nothing shows.
  if (/[\p{Cc}\p{Z}]/u.test(value)) return false
  if (value.replace(/[\p{Cf}\u{fe00}-\u{fe0f}]/gu, "").length === 0) return false
  return graphemeCount(value) === 1
}
