const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const RECENT_THRESHOLD_MS = MINUTE_MS

// A small, dependency-free relative-time string for the sidebar row
// (section 2.3, for example "2 minutes ago"). `Intl.RelativeTimeFormat`
// covers pluralisation and the "ago" wording for the current locale, so
// this module only has to pick the right unit and round the difference.
const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })

export function formatRelativeTime(timestampMs: number, now: number = Date.now()): string {
  const diffMs = timestampMs - now
  const absMs = Math.abs(diffMs)

  if (absMs < RECENT_THRESHOLD_MS) return "just now"
  if (absMs < HOUR_MS) return formatter.format(Math.round(diffMs / MINUTE_MS), "minute")
  if (absMs < DAY_MS) return formatter.format(Math.round(diffMs / HOUR_MS), "hour")
  return formatter.format(Math.round(diffMs / DAY_MS), "day")
}
