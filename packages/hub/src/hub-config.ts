// The hub's default WebSocket port. Port 1234 collided constantly with
// other local tools, most recently a stale hub from 2026-09-14 that a
// user found still bound five days later, on 2026-09-19, blocking a new
// Drive-enabled hub from starting (Part 1 of the brief). 17017 carries no
// entry in `/etc/services` and sits below both the Linux (32768) and
// macOS (49152) ephemeral port ranges, so it is unlikely to collide with
// a registered service or a short-lived outbound socket either.
export const DEFAULT_HUB_PORT = 17017

// `env` defaults to `process.env` but accepts an explicit object too, so
// a test can assert the override behavior with no global state to reset
// afterward.
export function readHubPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env["X_EDITOR_HUB_PORT"]
  if (!raw) return DEFAULT_HUB_PORT
  const parsed = Number.parseInt(raw, 10)
  if (Number.isNaN(parsed)) {
    throw new Error(`X_EDITOR_HUB_PORT must be a number. Got: ${raw}`)
  }
  return parsed
}

// Unit 27B: `X_EDITOR_VERSION_GAP_MS` sets the time from the first change
// after a version to the next version (`versions.ts`). WHY a variable: a
// check of the packaged app (`scripts/verify-desktop.mjs`) cannot wait 10
// real minutes. A value that is not a whole number of at least 1 gives the
// default.
export function readVersionGapMs(defaultMs: number, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env["X_EDITOR_VERSION_GAP_MS"]
  if (!raw || !/^\d+$/.test(raw.trim())) return defaultMs
  const parsed = Number.parseInt(raw, 10)
  return parsed >= 1 ? parsed : defaultMs
}

// `X_EDITOR_ALLOWED_ORIGINS` is a comma-separated list of extra origins the
// hub serves, for example `http://192.0.2.20:5173`. `origin-policy.ts`
// compares each entry as an exact string. Empty entries are dropped, so a
// trailing comma or an unset variable adds nothing.
export function readAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env["X_EDITOR_ALLOWED_ORIGINS"]
  if (!raw) return []
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}
