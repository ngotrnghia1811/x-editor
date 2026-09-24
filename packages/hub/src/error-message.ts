// Audit Major 2 (round 18): a `googleapis` or `gaxios` error object can
// carry the request's `Authorization` header in `error.config`. Node's
// `console.error(message, error)` prints the whole object, nested fields
// included, so logging a raw error object can leak the Google access
// token. Every log line in this package passes a caught error through this
// function first, and logs only the text it returns.

// WHY the extra redaction: this function already drops every field except
// the message. A message can still quote a header, for example when a
// library copies request details into its own error text. This pattern
// replaces the token after `Bearer`, so a copied header never shows its
// secret.
const BEARER_TOKEN_PATTERN = /\b(Bearer)\s+[^\s"',;]+/gi

function redact(text: string): string {
  return text.replace(BEARER_TOKEN_PATTERN, "$1 [redacted]")
}

// Turns any thrown value into one line of text that is safe to log.
// `error.message` of an `Error`, the value itself for a string, and the
// `String()` form of any other value. A `String()` call can throw, for
// example for an object with no prototype, so that case returns a fixed
// description instead of a second error.
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return redact(error.message.length > 0 ? error.message : error.name)
  }
  if (typeof error === "string") return redact(error)
  try {
    return redact(String(error))
  } catch {
    return "a thrown value that cannot be converted to text"
  }
}
