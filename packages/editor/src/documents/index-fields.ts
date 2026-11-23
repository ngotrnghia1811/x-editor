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
