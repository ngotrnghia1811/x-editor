#!/usr/bin/env node
// Part 1.5 of the brief: a small Node client that proves the two-machine
// sync claim from the OTHER side of the wire. `scripts/verify-remote.mjs`
// runs this file twice: once as a local child process (the "local" side
// of the local proof, Part 1.6), and once over SSH on the real remote
// machine (the actual claim under test). Both runs share this one file,
// so the local proof and the remote run can never silently drift apart.
//
// It imports `createSyncClient` and the hub's own test helpers by a
// plain relative path, not by package name, because this file lives in
// `scripts/`, outside every package's own `node_modules` ancestry. A
// bare `import "@x-editor/sync"` from here cannot resolve (Node walks up
// from this file's own directory, and `scripts/` has none of the
// workspace packages installed under it). A relative path sidesteps
// that lookup entirely: it names the real file directly, the same way
// `packages/sync/src/index.ts` already reaches its own sibling modules.
// This script must run under `tsx` (never plain `node`), because that
// sibling-module chain includes extension-less relative imports
// (`export { createSyncClient } from "./create-sync-client"`) that only
// `tsx`'s loader resolves; plain Node's own native TypeScript support
// requires an explicit file extension on every relative specifier.
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createRequire } from "node:module"
import { createSyncClient } from "../packages/sync/src/index.ts"
import { waitFor, waitForState, wsPolyfill } from "../packages/hub/tests/test-helpers.ts"
import { formatFailureLine, formatSuccessLine } from "./remote-sync-result.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const DEFAULT_TIMEOUT_MS = 15000
const TEXT_KEY = "body"

function printUsage() {
  console.error(
    [
      "Usage: tsx scripts/remote-sync-client.mjs --hub <ws://host:port> --room <name> [--text <text>]",
      "         [--wait-for <text>]... [--hold-ms <ms>] [--timeout-ms <ms>]",
      "",
      "Connects one headless Yjs client to a running x-editor hub, waits for the",
      'connection to reach "synced", optionally inserts --text into the shared',
      "document, then prints one JSON line describing the result and exits.",
      "",
      "--text defaults to the empty string, meaning: connect, observe, print",
      "the text already in the document, and insert nothing.",
      "--wait-for waits, after synced and before the insert, until the document",
      "holds that text. Give it more than once to wait for several texts.",
      "--hold-ms keeps the connection open that long after the insert.",
    ].join("\n"),
  )
}

function parseArgs(argv) {
  const args = { hub: null, room: null, text: "", timeoutMs: DEFAULT_TIMEOUT_MS, waitFor: [], holdMs: 0 }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === "--hub") {
      args.hub = argv[index + 1] ?? null
      index += 1
    } else if (flag === "--room") {
      args.room = argv[index + 1] ?? null
      index += 1
    } else if (flag === "--text") {
      args.text = argv[index + 1] ?? ""
      index += 1
    } else if (flag === "--wait-for") {
      const value = argv[index + 1] ?? ""
      if (value.length > 0) args.waitFor.push(value)
      index += 1
    } else if (flag === "--hold-ms") {
      const raw = argv[index + 1] ?? ""
      const parsed = Number.parseInt(raw, 10)
      if (Number.isNaN(parsed) || parsed < 0) {
        throw new Error(`--hold-ms must be a number of 0 or more. Got: ${raw}`)
      }
      args.holdMs = parsed
      index += 1
    } else if (flag === "--timeout-ms") {
      const raw = argv[index + 1] ?? ""
      const parsed = Number.parseInt(raw, 10)
      if (Number.isNaN(parsed)) {
        throw new Error(`--timeout-ms must be a number. Got: ${raw}`)
      }
      args.timeoutMs = parsed
      index += 1
    } else if (flag === "--help") {
      printUsage()
      process.exit(0)
    }
  }
  if (!args.hub) throw new Error("Missing required --hub <ws://host:port>")
  if (!args.room) throw new Error("Missing required --room <name>")
  return args
}

// `IndexeddbPersistence`, inside `createSyncClient`, constructs
// unconditionally (`packages/sync/src/create-sync-client.ts`). Plain
// Node has no `indexedDB` global, so this polyfill must be installed
// before this script calls `createSyncClient`. `fake-indexeddb` has no
// source file in this repository to reach by a relative path, unlike
// the two imports above, so this resolves it through `packages/hub`'s
// own `node_modules` instead, the same package this script's own `tsx`
// interpreter already lives in. This adds no new dependency anywhere:
// `packages/hub/package.json` already declares `fake-indexeddb` as a
// devDependency for exactly this purpose (`packages/hub/tests/*.test.ts`
// import it the same way, by bare specifier, from inside that package).
async function installFakeIndexedDb() {
  const hubRequire = createRequire(path.resolve(__dirname, "../packages/hub/package.json"))
  const entry = hubRequire.resolve("fake-indexeddb/auto")
  await import(pathToFileURL(entry).href)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  await installFakeIndexedDb()

  const startedAt = Date.now()
  // `storage: null` skips `defaultStorage()`'s `window.localStorage`
  // lookup, so this throwaway client never persists a local-user name or
  // color under a real user's storage, and never depends on a browser
  // global that does not exist under plain Node.
  const client = createSyncClient({
    room: args.room,
    initialHubUrl: args.hub,
    webSocketPolyfill: wsPolyfill,
    storage: null,
  })

  try {
    await waitForState(client.connectionState, "synced", args.timeoutMs)
    const syncMs = Date.now() - startedAt

    const text = client.doc.getText(TEXT_KEY)
    // Round 20 (`verify-fleet.mjs`): each machine in the three-machine
    // chain waits until the texts of the machines before it arrive. The
    // wait shares the one `--timeout-ms` budget with the connection.
    const waitStartedAt = Date.now()
    if (args.waitFor.length > 0) {
      const remainingMs = Math.max(1000, args.timeoutMs - syncMs)
      await waitFor(() => args.waitFor.every((expected) => text.toString().includes(expected)), remainingMs).catch(() => {
        const missing = args.waitFor.filter((expected) => !text.toString().includes(expected))
        throw new Error(`Timed out after ${remainingMs}ms waiting for ${JSON.stringify(missing)}. Text so far: ${JSON.stringify(text.toString())}`)
      })
    }
    const waitMs = Date.now() - waitStartedAt
    const textBeforeInsert = text.toString()

    if (args.text.length > 0) {
      text.insert(text.length, args.text)
      // Gives the local insert one tick to round-trip through this same
      // client's own `WebsocketProvider` before the process exits, so a
      // caller that immediately reconnects a fresh client to the same
      // room reads a hub that has already received the update, not one
      // still mid-flight. `waitFor` polls; it does not assume a fixed
      // network delay.
      await waitFor(() => text.toString().includes(args.text), Math.max(2000, args.timeoutMs / 4))
    }

    // WHY a hold: a writer that exits at once can close its socket before
    // the hub has the update. Concurrent writers also overlap in time only
    // while each one stays connected.
    if (args.holdMs > 0) await new Promise((resolve) => setTimeout(resolve, args.holdMs))

    const finalConnectionState = client.connectionState.getState()
    const tookMs = Date.now() - startedAt
    const extended = args.waitFor.length > 0 || args.holdMs > 0

    console.log(
      formatSuccessLine({
        room: args.room,
        hubUrl: args.hub,
        insertedText: args.text,
        textBeforeInsert,
        finalConnectionState,
        tookMs,
        // Only the round 20 options add the new fields, so a plain run
        // prints the original line shape.
        ...(extended ? { finalText: text.toString(), waitedFor: args.waitFor, syncMs, waitMs } : {}),
      }),
    )
    process.exitCode = 0
  } catch (error) {
    console.log(
      formatFailureLine({
        error: error instanceof Error ? error.message : String(error),
        finalConnectionState: client.connectionState.getState(),
      }),
    )
    process.exitCode = 1
  } finally {
    await client.destroy()
  }
}

main()
  .catch((error) => {
    // A failure here means `parseArgs` or `createSyncClient` threw, before
    // any client exists. Part 1.5 requires one JSON line on every exit path,
    // so this still prints one instead of letting a bare stack trace reach
    // stdout.
    console.log(formatFailureLine({ error: error instanceof Error ? error.message : String(error), finalConnectionState: null }))
    process.exitCode = 1
  })
  .finally(() => {
    // Round 20 (`verify-fleet.mjs`): a client that failed early, for
    // example on an invalid hub URL, left a timer behind, and the process
    // never exited until the caller killed it. The JSON line is already
    // printed, so a forced exit after 2 seconds loses nothing. `unref`
    // keeps this timer from holding a healthy process open.
    setTimeout(() => process.exit(), 2000).unref()
  })
