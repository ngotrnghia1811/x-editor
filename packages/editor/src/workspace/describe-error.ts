// Turns any caught value into one line of text for a log line or a
// visible message. Audit Major 2 (round 18) requires that a log line never
// carries a raw error object. `packages/hub/src/error-message.ts` holds the
// same rule for the Node packages. WHY a second copy here: the editor runs
// in a browser and has no dependency on `@x-editor/hub`, a Node package.
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message.length > 0 ? error.message : error.name
  }
  if (typeof error === "string") return error
  try {
    return String(error)
  } catch {
    return "a thrown value that cannot be converted to text"
  }
}
