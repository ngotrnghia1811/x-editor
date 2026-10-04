// Unit 26B: the failures of the desktop Drive client, and the one message
// that the user sees for each. Deliberately independent of `electron`.
//
// The kinds follow the Drive error documentation:
// - 403 `storageQuotaExceeded`: the Drive of the user is full. No retry.
// - 403 `userRateLimitExceeded` or `rateLimitExceeded`, and 429: too many
//   requests. Retry with backoff.
// - 5xx: a server error. Retry with backoff.
// - 401 `authError`: the access token is not valid. The client gets a new
//   access token one time, then the login is needed again.
// - 404 `notFound`: the file is not in Drive, for example after a
//   permanent delete.
// - `invalid_grant` from the token address: the refresh token does not
//   work any more. The user must log in again.

export type DriveErrorKind =
  | "not-configured"
  | "login-needed"
  | "auth"
  | "quota"
  | "rate-limit"
  | "server"
  | "not-found"
  | "network"
  | "cancelled"
  | "too-large"
  | "bad-file"
  | "other"

export class DriveFilesError extends Error {
  readonly kind: DriveErrorKind
  readonly status: number | null
  readonly reason: string | null

  constructor(kind: DriveErrorKind, message: string, status: number | null = null, reason: string | null = null) {
    super(message)
    this.name = "DriveFilesError"
    this.kind = kind
    this.status = status
    this.reason = reason
  }
}

// The text that the user sees for each kind. Each one says what happened
// and what to do.
export const DRIVE_ERROR_MESSAGES: Record<DriveErrorKind, string> = {
  "not-configured": "This app has no Google OAuth client, so it cannot use Google Drive. Ask the person who installed the app to add the client file.",
  "login-needed": "The Google login does not work any more. Open Settings, File storage, and log in again.",
  auth: "Google did not accept the login. Open Settings, File storage, and log in again.",
  quota: "Your Google Drive is full. Make space in Google Drive, then try again.",
  "rate-limit": "Google Drive asked the app to slow down. Try again in a minute.",
  server: "Google Drive did not answer correctly. Try again later.",
  "not-found": "Google Drive does not have this file any more.",
  network: "The app could not reach Google Drive. Make sure that the network works, then try again.",
  cancelled: "The upload stopped.",
  "too-large": "The file is larger than 100 MB. The limit is 100 MB for each file.",
  "bad-file": "The app could not read this file from the disk.",
  other: "Google Drive refused the request.",
}

export function userMessage(error: unknown): string {
  if (error instanceof DriveFilesError) return error.message
  return DRIVE_ERROR_MESSAGES.other
}

// The kind of a Drive answer with an error status. `reason` comes from the
// `error.errors[0].reason` field of the JSON body.
export function kindForStatus(status: number, reason: string | null): DriveErrorKind {
  if (status === 401) return "auth"
  if (status === 404) return "not-found"
  if (status === 429) return "rate-limit"
  if (status >= 500 && status < 600) return "server"
  if (status === 403) {
    if (reason === "storageQuotaExceeded" || reason === "quotaExceeded") return "quota"
    if (reason === "userRateLimitExceeded" || reason === "rateLimitExceeded" || reason === "sharingRateLimitExceeded") return "rate-limit"
  }
  return "other"
}

interface GoogleErrorBody {
  error?: { code?: unknown; message?: unknown; errors?: Array<{ reason?: unknown }> } | string
  error_description?: unknown
}

// Reads the reason of a Drive error body, or the `error` text of a token
// answer, for example `invalid_grant`. Never throws.
export function readErrorReason(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null
  const value = (body as GoogleErrorBody).error
  if (typeof value === "string") return value
  const reason = value?.errors?.[0]?.reason
  return typeof reason === "string" ? reason : null
}

// Builds the error for an answer that is not `ok`. Reads the body as JSON
// when it can. The message never holds the body, because a body can quote
// a request.
export async function errorFromResponse(response: Response, what: string): Promise<DriveFilesError> {
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // A body that is not JSON has no reason. The status still gives the kind.
  }
  const reason = readErrorReason(body)
  const kind = kindForStatus(response.status, reason)
  const base = kind === "other" ? `${DRIVE_ERROR_MESSAGES.other} (${what}: HTTP ${response.status}${reason ? `, ${reason}` : ""})` : DRIVE_ERROR_MESSAGES[kind]
  return new DriveFilesError(kind, base, response.status, reason)
}

// A failure of `fetch` itself, with no answer: a network error, or a stop
// through an `AbortSignal`.
export function errorFromFetchFailure(error: unknown, signal?: AbortSignal): DriveFilesError {
  if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
    return new DriveFilesError("cancelled", DRIVE_ERROR_MESSAGES.cancelled)
  }
  if (error instanceof DriveFilesError) return error
  return new DriveFilesError("network", DRIVE_ERROR_MESSAGES.network)
}

export function isRetryable(error: unknown): boolean {
  if (!(error instanceof DriveFilesError)) return false
  return error.kind === "rate-limit" || error.kind === "server" || error.kind === "network"
}

export const DEFAULT_MAX_ATTEMPTS = 5
export const MAX_BACKOFF_MS = 32_000

// Truncated exponential backoff, the pattern of the Drive documentation:
// `min(2^n seconds + a random part of one second, 32 seconds)`.
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  return Math.min(2 ** attempt * 1000 + Math.floor(random() * 1000), MAX_BACKOFF_MS)
}

export interface RetryOptions {
  maxAttempts?: number
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  signal?: AbortSignal
  // Runs before each wait, for example to log the retry.
  onRetry?: (error: DriveFilesError, attempt: number, delayMs: number) => void
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DriveFilesError("cancelled", DRIVE_ERROR_MESSAGES.cancelled))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new DriveFilesError("cancelled", DRIVE_ERROR_MESSAGES.cancelled))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

// Runs `task` again after a retryable failure, at most `maxAttempts`
// times in total. Any other failure goes to the caller at once.
export async function withRetry<T>(task: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const sleep = options.sleep ?? ((ms: number) => defaultSleep(ms, options.signal))
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      if (!isRetryable(error) || attempt + 1 >= maxAttempts || options.signal?.aborted) throw error
      const delay = backoffDelayMs(attempt, options.random)
      options.onRetry?.(error as DriveFilesError, attempt + 1, delay)
      await sleep(delay)
    }
  }
}
