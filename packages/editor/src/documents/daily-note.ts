import type { DocumentSummary } from "./document-index"

// Unit 27D, W2: the rules of the daily note and of the template text. No
// DOM code and no clock read inside, so `tests/daily-note.test.ts` checks
// each rule under plain Node with a fixed date.

// English names, in the order of `Date.getDay()` (0 is Sunday).
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const

function twoDigits(value: number): string {
  return String(value).padStart(2, "0")
}

// "2026-10-05", the local date of the machine.
export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`
}

// "14:05", the local time of the machine, 24 hours.
export function localTimeText(date: Date): string {
  return `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
}

// "2026-10-05 Monday", the title of the daily note that the user chose.
export function dailyNoteTitle(date: Date): string {
  return `${localDateKey(date)} ${WEEKDAYS[date.getDay()] ?? ""}`.trim()
}

// The title of the template that gives the start text of a new daily note.
export const DAILY_TEMPLATE_TITLE = "Daily"

export interface PlaceholderValues {
  date: string
  time: string
  title: string
}

export function placeholderValues(date: Date, title: string): PlaceholderValues {
  return { date: localDateKey(date), time: localTimeText(date), title }
}

// The three placeholders, written with no space inside the braces.
const PLACEHOLDER_PATTERN = /\{\{(date|time|title)\}\}/g

export function hasPlaceholder(text: string): boolean {
  PLACEHOLDER_PATTERN.lastIndex = 0
  return PLACEHOLDER_PATTERN.test(text)
}

// Each match of a placeholder in `text`, with its place and its value,
// from the start of the text.
export interface PlaceholderMatch {
  index: number
  length: number
  value: string
}

export function placeholderMatches(text: string, values: PlaceholderValues): PlaceholderMatch[] {
  const matches: PlaceholderMatch[] = []
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const name = match[1] as keyof PlaceholderValues
    matches.push({ index: match.index ?? 0, length: match[0].length, value: values[name] })
  }
  return matches
}

export function fillPlaceholders(text: string, values: PlaceholderValues): string {
  return text.replace(PLACEHOLDER_PATTERN, (_whole, name: keyof PlaceholderValues) => values[name])
}

// The templates, in the order of the list that the caller gives (the
// sidebar order: the pinned first, then the newest first).
export function listTemplates(list: readonly DocumentSummary[]): DocumentSummary[] {
  return list.filter((summary) => summary.template === true)
}

// The template with the title "Daily" (no case, outer spaces ignored).
// When more than one has it, the oldest one, the same rule as the daily
// note itself, so every machine picks the same one.
export function findDailyTemplate(list: readonly DocumentSummary[]): DocumentSummary | null {
  const matches = listTemplates(list).filter((summary) => summary.title.trim().toLowerCase() === DAILY_TEMPLATE_TITLE.toLowerCase())
  matches.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  return matches[0] ?? null
}

// The title of a document that "New from template" makes. A template title
// with a placeholder gets the placeholder filled, for example "Meeting
// {{date}}" gives "Meeting 2026-10-05". A template title with none gets the
// date after it: "Meeting notes" gives "Meeting notes 2026-10-05". A
// `{{title}}` in a title has no value yet, so it goes away.
export function titleFromTemplate(templateTitle: string, date: Date): string {
  const base = templateTitle.trim()
  if (hasPlaceholder(base)) {
    const filled = fillPlaceholders(base, { ...placeholderValues(date, ""), title: "" }).replace(/\s+/g, " ").trim()
    return filled.length > 0 ? filled : localDateKey(date)
  }
  return `${base} ${localDateKey(date)}`.trim()
}
