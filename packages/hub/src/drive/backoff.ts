// Truncated exponential backoff, following Google's documented Drive retry
// pattern (ADR Decision 4's Consequences, and Part 4.3 of the brief): wait
// `min((2^n) + random_milliseconds, maximum_backoff)`, give up after a
// fixed number of attempts, and retry only a rate limit or a server error.
//
// Not verified against a real rate-limited Drive account, because this
// round has none. Every test runs this against `InMemoryDriveApi` fault
// injection instead (Part 5, tests 9 and 10).

const DEFAULT_MAX_ATTEMPTS = 5
const DEFAULT_MAX_BACKOFF_MS = 32000

export interface BackoffOptions {
  maxAttempts?: number
  maxBackoffMs?: number
  random?: () => number
  sleep?: (ms: number) => Promise<void>
}

export class BackoffExhaustedError extends Error {
  readonly attempts: number
  readonly lastError: unknown

  constructor(attempts: number, lastError: unknown) {
    super(`Gave up after ${attempts} attempts. Last error: ${describeError(lastError)}`)
    this.name = "BackoffExhaustedError"
    this.attempts = attempts
    this.lastError = lastError
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Reads an HTTP status off an error shape that either this project's own
// `SimulatedDriveError`, or a real `gaxios` `GaxiosError`, can produce.
// `gaxios@7.3.1`'s `GaxiosError.status` is a plain `number` (read from its
// installed `.d.ts` during this round), so the first branch covers both.
export function extractHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined
  const withStatus = error as { status?: unknown; response?: { status?: unknown } }
  if (typeof withStatus.status === "number") return withStatus.status
  if (typeof withStatus.response === "object" && withStatus.response !== null) {
    const responseStatus = (withStatus.response as { status?: unknown }).status
    if (typeof responseStatus === "number") return responseStatus
  }
  return undefined
}

export function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) return false
  if (status === 403) return true
  if (status === 429) return true
  return status >= 500 && status < 600
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function withBackoff<T>(fn: () => Promise<T>, options: BackoffOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
  const random = options.random ?? Math.random
  const sleep = options.sleep ?? defaultSleep

  let attempt = 0
  let lastError: unknown

  while (attempt < maxAttempts) {
    attempt += 1
    try {
      return await fn()
    } catch (error) {
      lastError = error
      const status = extractHttpStatus(error)
      // Never retry a 400 or a 401 (Part 4.3 of the brief). Throwing the
      // original error here, not `BackoffExhaustedError`, is deliberate:
      // this class of failure was never a backoff decision.
      if (!isRetryableStatus(status)) throw error
      if (attempt >= maxAttempts) break
      const n = attempt - 1
      const backoffMs = Math.min(2 ** n * 1000 + random() * 1000, maxBackoffMs)
      await sleep(backoffMs)
    }
  }

  throw new BackoffExhaustedError(attempt, lastError)
}
