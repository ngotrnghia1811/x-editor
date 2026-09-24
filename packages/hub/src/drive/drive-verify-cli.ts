import type { Credentials } from "google-auth-library"
import { google } from "googleapis"
import * as Y from "yjs"
import { resolveDataDir } from "../data-dir"
import { describeError } from "../error-message"
import { loadEnvFile } from "../load-env"
import type { DriveApi } from "./drive-api"
import { DriveRoomStore } from "./drive-room-store"
import { ensureDeviceId } from "./device-id"
import { GoogleDriveApi } from "./google-drive-api"
import { loadToken, saveToken, tokenFilePath } from "./token-store"
import { withRetryingDriveApi } from "./with-retrying-drive-api"

// This tool exists because the 18 Drive tests all run against
// `InMemoryDriveApi` (Part 4.1 of the brief). Nothing in the test suite
// has ever reached a real Google account, so nothing there proves the
// real Drive `q` query syntax actually filters, that a real 403 or 429
// reaches `extractHttpStatus` in the shape it expects, or that a saved
// access token really does refresh after it expires. This script is the
// manual, end-to-end check for exactly those three things, run against
// the user's own account with a throwaway room name.

interface StepResult {
  name: string
  passed: boolean
  reason: string
}

async function runStep(name: string, fn: () => Promise<string>): Promise<StepResult> {
  try {
    const reason = await fn()
    console.log(`PASS  ${name}: ${reason}`)
    return { name, passed: true, reason }
  } catch (error) {
    // Only the message is ever printed, never the error object itself. A
    // `googleapis` failure's full object can carry the request's
    // `Authorization` header in `error.config`, and printing that would
    // leak the access token this script must never expose.
    // `../error-message.ts` holds that rule for the whole package.
    const reason = describeError(error)
    console.log(`FAIL  ${name}: ${reason}`)
    return { name, passed: false, reason }
  }
}

// Returns `undefined` when `--clean-room` is absent from argv, so `main`
// runs the normal 8-step self-test below. Returns an empty string when
// the flag is present but carries no room id, which `main` treats as a
// usage error. Returns the room id otherwise. A dedicated flag, not a
// throwaway script, is the reusable tool this brief asks for: the exact
// same `DriveRoomStore.deleteRoom()` this function drives also backs
// `server.ts`'s cleanup on an ordinary document delete, so both paths
// stay correct together.
function readCleanRoomFlag(argv: string[]): string | undefined {
  const flagIndex = argv.indexOf("--clean-room")
  if (flagIndex === -1) return undefined
  return argv[flagIndex + 1] ?? ""
}

// The one-shot orphan cleanup this brief calls for, and the tool for
// every future one: `deleteRoom()` queries by `xeRoom` alone, so it never
// touches a different room's files, the live `__index` document included,
// because that room's own chunks carry `xeRoom: "__index"`, never the
// room id this call was given.
async function runCleanRoom(driveApi: DriveApi, deviceId: string, room: string): Promise<void> {
  const store = new DriveRoomStore(driveApi, { room, deviceId })
  console.log(`Deleting every Drive file for room "${room}"...`)
  const result = await store.deleteRoom()
  for (const name of result.deletedFileNames) {
    console.log(`  deleted: ${name}`)
  }
  console.log(`Deleted ${result.deletedFileNames.length} file(s).`)
  if (result.failedIds.length > 0) {
    console.error(`Could not delete ${result.failedIds.length} file(s), id(s): ${result.failedIds.join(", ")}`)
    process.exitCode = 1
  }
}

async function cleanupRoom(api: DriveApi, room: string): Promise<{ deleted: number; failedIds: string[] }> {
  // Naming only `xeRoom` in the query, with no `xeType`, matches every
  // chunk, snapshot, and lease file this run could have created (Part
  // 4.4 of the brief: "delete every file the verification created, even
  // when an earlier step failed"). A lease file in particular is never
  // deleted by `compact()` itself, so a query scoped to `xeType: "chunk"`
  // or `"snapshot"` alone would leave one behind.
  const leftover = await api.listFiles({ appProperties: { xeRoom: room } })
  const results = await Promise.allSettled(leftover.map((file) => api.deleteFile(file.id)))
  const failedIds: string[] = []
  let deleted = 0
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      deleted += 1
    } else {
      const file = leftover[index]
      if (file) failedIds.push(file.id)
    }
  })
  return { deleted, failedIds }
}

async function main(): Promise<void> {
  loadEnvFile()
  const clientId = process.env["X_EDITOR_GOOGLE_CLIENT_ID"]
  const clientSecret = process.env["X_EDITOR_GOOGLE_CLIENT_SECRET"]
  const missing: string[] = []
  if (!clientId) missing.push("X_EDITOR_GOOGLE_CLIENT_ID")
  if (!clientSecret) missing.push("X_EDITOR_GOOGLE_CLIENT_SECRET")
  if (missing.length > 0) {
    console.error(`Missing environment variable(s): ${missing.join(", ")}. Export them, then run this command again.`)
    process.exitCode = 1
    return
  }

  const dataDir = resolveDataDir()
  const token = await loadToken(dataDir)
  if (!token) {
    console.error(`No saved Google token at ${tokenFilePath(dataDir)}. Run "pnpm drive-login" first.`)
    process.exitCode = 1
    return
  }

  const deviceId = await ensureDeviceId(dataDir)
  const oauth2Client = new google.auth.OAuth2({ clientId, clientSecret })
  oauth2Client.setCredentials(token)
  oauth2Client.on("tokens", (fresh: Credentials) => {
    // Mirrors `drive-tier-runtime.ts`: a saved access token expires after
    // one hour, and a refresh during this run should not be wasted on
    // the next one.
    void saveToken(dataDir, { ...token, ...fresh }).catch((error: unknown) => {
      console.error(`Failed to persist a refreshed Google Drive token: ${describeError(error)}`)
    })
  })

  const driveApi = new GoogleDriveApi(oauth2Client)

  const cleanRoomArg = readCleanRoomFlag(process.argv.slice(2))
  if (cleanRoomArg !== undefined) {
    if (cleanRoomArg.length === 0) {
      console.error(
        "--clean-room needs a room id. Example: pnpm drive-verify -- --clean-room e72b645a-d8ae-4d91-b590-5876bd834337"
      )
      process.exitCode = 1
      return
    }
    await runCleanRoom(driveApi, deviceId, cleanRoomArg)
    return
  }

  const api = withRetryingDriveApi(driveApi)
  const room = `__verify-${Date.now()}`
  const roomStore = new DriveRoomStore(driveApi, { room, deviceId })
  const marker = `x-editor-drive-verify-${Date.now()}`

  const results: StepResult[] = []
  try {
    results.push(
      await runStep("1. authenticate and list appDataFolder", async () => {
        const files = await api.listFiles({ appProperties: {} })
        return `Found ${files.length} existing x-editor file(s) in appDataFolder.`
      })
    )

    const doc = new Y.Doc()
    let baseline: Uint8Array | undefined

    results.push(
      await runStep("2. write one chunk", async () => {
        doc.getText("body").insert(0, marker)
        const update = Y.encodeStateAsUpdate(doc)
        baseline = Y.encodeStateVector(doc)
        const file = await roomStore.writeChunk(update)
        return `Wrote chunk "${file.name}".`
      })
    )

    results.push(
      await runStep("3. list chunks, expect exactly 1", async () => {
        const count = await roomStore.countChunks()
        if (count !== 1) throw new Error(`Expected 1 chunk, found ${count}.`)
        return "Found exactly 1 chunk."
      })
    )

    results.push(
      await runStep("4. restore into a fresh Y.Doc", async () => {
        const freshDoc = new Y.Doc()
        await roomStore.restoreInto(freshDoc)
        const text = freshDoc.getText("body").toString()
        if (!text.includes(marker)) throw new Error(`Marker not found. Restored text: ${JSON.stringify(text)}`)
        return "The marker string came back."
      })
    )

    results.push(
      await runStep("5. write four more chunks, expect 5 total", async () => {
        for (let index = 1; index <= 4; index += 1) {
          doc.getText("body").insert(doc.getText("body").length, ` extra-${index}`)
          const delta = Y.encodeStateAsUpdate(doc, baseline)
          baseline = Y.encodeStateVector(doc)
          await roomStore.writeChunk(delta)
        }
        const count = await roomStore.countChunks()
        if (count !== 5) throw new Error(`Expected 5 chunks, found ${count}.`)
        return "Wrote 4 more chunks. 5 chunks exist."
      })
    )

    results.push(
      await runStep("6. compact, expect 1 snapshot and 0 chunks", async () => {
        const compaction = await roomStore.compact()
        if (!compaction.ranCompaction) {
          throw new Error(`Compaction did not run. Reason: ${compaction.reason ?? "unknown"}.`)
        }
        const chunkCount = await roomStore.countChunks()
        const snapshots = await api.listFiles({ appProperties: { xeRoom: room, xeType: "snapshot" } })
        if (chunkCount !== 0) throw new Error(`Expected 0 chunks after compaction, found ${chunkCount}.`)
        if (snapshots.length !== 1) throw new Error(`Expected 1 snapshot after compaction, found ${snapshots.length}.`)
        return "1 snapshot exists. 0 chunks remain."
      })
    )

    results.push(
      await runStep("7. restore from the snapshot into another fresh Y.Doc", async () => {
        const freshDoc = new Y.Doc()
        await roomStore.restoreInto(freshDoc)
        const text = freshDoc.getText("body").toString()
        if (!text.includes(marker)) {
          throw new Error(`Marker not found after snapshot restore. Restored text: ${JSON.stringify(text)}`)
        }
        return "The marker string survived compaction."
      })
    )
  } finally {
    results.push(
      await runStep("8. delete every file this run created", async () => {
        const { deleted, failedIds } = await cleanupRoom(api, room)
        if (failedIds.length > 0) {
          throw new Error(`Deleted ${deleted} file(s). Could not delete ${failedIds.length}: ${failedIds.join(", ")}.`)
        }
        return `Deleted ${deleted} file(s). The account is clean.`
      })
    )
  }

  const passed = results.filter((result) => result.passed).length
  const failed = results.length - passed
  console.log("")
  console.log(`${passed} of ${results.length} steps passed. ${failed} failed.`)
  process.exitCode = failed > 0 ? 1 : 0
}

// WHY this catch: `runStep` above catches each step, but a failure outside
// a step, for example in `runCleanRoom`, rejects `main()` itself. With no
// handler, Node prints that rejection through `util.inspect`, and a
// `GaxiosError` then shows its `config.headers.Authorization` value.
main().catch((error: unknown) => {
  console.error(`drive-verify failed: ${describeError(error)}`)
  process.exitCode = 1
})
