// Shared JSON-line shape between `remote-sync-client.mjs` (the producer,
// run locally or over SSH on a remote machine) and `verify-remote.mjs`
// (the parser, run on this Mac). One definition in one file, so the
// orchestrator's parser can never drift from the exact shape the client
// actually prints.
//
// Part 1.5 of the brief: "It prints one JSON line to stdout, so the
// orchestrator parses one value and not a log stream." This file is
// plain JavaScript with no TypeScript syntax and no bare-specifier
// imports, because both callers load it by a plain relative path:
// `remote-sync-client.mjs` runs under `tsx` on whichever machine it
// targets, and `verify-remote.mjs` runs under plain `node` on this Mac.

/**
 * @typedef {object} RemoteSyncSuccess
 * @property {true} ok
 * @property {string} room
 * @property {string} hubUrl
 * @property {string} insertedText
 * @property {string} textBeforeInsert
 * @property {string} finalConnectionState
 * @property {number} tookMs
 * @property {string} [finalText] The document text when the client exits.
 * @property {string[]} [waitedFor] The texts that `--wait-for` named.
 * @property {number} [syncMs] The time from start to the "synced" state.
 * @property {number} [waitMs] The time `--wait-for` waited after "synced".
 */

/**
 * @typedef {object} RemoteSyncFailure
 * @property {false} ok
 * @property {string} error
 * @property {string | null} finalConnectionState
 */

/**
 * @param {Omit<RemoteSyncSuccess, "ok">} result
 * @returns {string}
 */
export function formatSuccessLine(result) {
  const line = {
    ok: true,
    room: result.room,
    hubUrl: result.hubUrl,
    insertedText: result.insertedText,
    textBeforeInsert: result.textBeforeInsert,
    finalConnectionState: result.finalConnectionState,
    tookMs: result.tookMs,
  }
  // Round 20 (`verify-fleet.mjs`): optional fields. A field that the caller
  // did not set stays out of the line, so the original shape is unchanged.
  for (const key of ["finalText", "waitedFor", "syncMs", "waitMs"]) {
    if (result[key] !== undefined) line[key] = result[key]
  }
  return JSON.stringify(line)
}

/**
 * @param {{ error: string, finalConnectionState?: string | null }} result
 * @returns {string}
 */
export function formatFailureLine(result) {
  return JSON.stringify({
    ok: false,
    error: result.error,
    finalConnectionState: result.finalConnectionState ?? null,
  })
}

// Throws with a message naming the exact field that is missing, instead
// of returning a half-valid value the caller must re-check, so a
// malformed line fails loudly at the parse site and not somewhere later.
/**
 * @param {string} line
 * @returns {RemoteSyncSuccess | RemoteSyncFailure}
 */
export function parseResultLine(line) {
  let parsed
  try {
    parsed = JSON.parse(line)
  } catch {
    throw new Error(`remote-sync-client printed a line that is not valid JSON: ${line}`)
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`remote-sync-client printed a JSON value that is not an object: ${line}`)
  }
  if (parsed.ok === true) {
    for (const field of ["room", "hubUrl", "insertedText", "textBeforeInsert", "finalConnectionState", "tookMs"]) {
      if (!(field in parsed)) {
        throw new Error(`remote-sync-client success line is missing "${field}": ${line}`)
      }
    }
    return parsed
  }
  if (parsed.ok === false) {
    if (!("error" in parsed)) {
      throw new Error(`remote-sync-client failure line is missing "error": ${line}`)
    }
    return parsed
  }
  throw new Error(`remote-sync-client line has no boolean "ok" field: ${line}`)
}

// Scans mixed stdout for the one JSON line this module's own format
// produces, so a caller can tolerate a stray log line before or after it
// (for example a Node experimental-feature warning that lands on
// stdout on some Node builds) without the parse itself trying every line.
/**
 * @param {string} stdout
 * @returns {RemoteSyncSuccess | RemoteSyncFailure}
 */
export function findAndParseResultLine(stdout) {
  const lines = stdout.split("\n")
  const errors = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    try {
      return parseResultLine(trimmed)
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  throw new Error(
    `No valid remote-sync-client JSON line found in output.\nFull output:\n${stdout}\nParse attempts: ${errors.join(" | ") || "(no line started with \"{\")"}`,
  )
}
