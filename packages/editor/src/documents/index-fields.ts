// Unit 27D, W2: the shapes that the document index accepts for its new
// fields. WHY a check: an entry comes from the network, from any build on
// any machine. A separate module, so `document-index.ts` and
// `document-groups.ts` share it with no import cycle.
const GROUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isGroupId(value: unknown): value is string {
  return typeof value === "string" && GROUP_ID_PATTERN.test(value)
}

export function isDailyDate(value: unknown): value is string {
  return typeof value === "string" && DAILY_DATE_PATTERN.test(value)
}
