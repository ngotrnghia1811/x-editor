#!/usr/bin/env node
// Unit 26B: the real Google Drive check of the desktop Drive client. It runs
// the same code as the desktop app (`packages/desktop/src/main/drive-files/`,
// compiled to `packages/desktop/dist/`), with its own token file, never the
// token of the app:
// 1. the OAuth client: from the variables X_EDITOR_GOOGLE_CLIENT_ID and
//    X_EDITOR_GOOGLE_CLIENT_SECRET, or from the root `.env` file,
// 2. the login: the saved token of this check, or the loopback login in the
//    system browser (the user presses Allow),
// 3. the folder "x-editor files": found, or made,
// 4. one small text file and one small PNG, with the resumable uploader,
// 5. the metadata, the download of both with a byte compare, the image
//    bytes of the inline display, and the format of the view address,
// 6. both files to the Drive trash, then a permanent delete of both.
// The folder stays: the app uses the same folder.
//
// It prints one PASS or FAIL row for each check and a RESULT line. It never
// prints a token or the client secret: every line goes through `redact`.
//
// Usage:
//   node scripts/verify-drive-files.mjs [--skip-build] [--token-dir <dir>]
//   node scripts/verify-drive-files.mjs --fake [--skip-build]
// `--fake` starts the fake Drive server of the tests on a loopback port and
// uses fake client values. It proves the script with no Google account.
// The default token folder is `.x-editor-data/verify-drive-files/`, which
// git ignores. Remove that folder to log in again.
import { execFile, spawnSync } from "node:child_process"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { startFakeDriveServer } from "./lib/fake-drive-server.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const DESKTOP_DIR = path.join(REPO_ROOT, "packages/desktop")
const DEFAULT_TOKEN_DIR = path.join(REPO_ROOT, ".x-editor-data", "verify-drive-files")
const TEST_FOLDER_NAME = "x-editor files"
const PNG_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64")
const VIEW_URL_PATTERN = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)\/view$/

const SECRET_PATTERNS = [
  [/\b(Bearer)\s+[A-Za-z0-9\-._~+/]+=*/gi, "$1 [redacted]"],
  [/GOCSPX-[A-Za-z0-9_-]+/g, "GOCSPX-[redacted]"],
  [/ya29\.[A-Za-z0-9_\-.]+/g, "ya29.[redacted]"],
  [/1\/\/[A-Za-z0-9_-]{20,}/g, "[redacted refresh token]"],
  [/fake-(client-secret|refresh-|access-|code-)[A-Za-z0-9_-]*/g, "[redacted fake secret]"],
]
const knownSecrets = new Set()

function redact(text) {
  let result = String(text)
  for (const secret of knownSecrets) if (secret.length >= 6) result = result.split(secret).join("[redacted]")
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement)
  return result
}

function say(text = "") {
  console.log(redact(text))
}

function parseArgs(argv) {
  const args = { fake: false, skipBuild: false, tokenDir: DEFAULT_TOKEN_DIR }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--fake") args.fake = true
    else if (arg === "--skip-build") args.skipBuild = true
    else if (arg === "--token-dir") args.tokenDir = path.resolve(argv[(index += 1)] ?? "")
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

function openInBrowser(url) {
  return new Promise((resolve) => {
    say("Open this address in the browser and press Allow (the browser opens it now):")
    say(url)
    const command = process.platform === "darwin" ? "open" : "xdg-open"
    execFile(command, [url], (error) => {
      if (error) say(`The browser did not open by itself (${error.message}). Open the address above by hand.`)
      resolve()
    })
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.skipBuild) {
    const build = spawnSync("pnpm", ["--filter", "@x-editor/desktop", "build"], { cwd: REPO_ROOT, stdio: ["ignore", "ignore", "inherit"] })
    if (build.status !== 0) throw new Error("the desktop build failed")
  }
  const desktopRequire = createRequire(path.join(DESKTOP_DIR, "package.json"))
  const load = (name) => desktopRequire(path.join(DESKTOP_DIR, "dist/main/drive-files", name))
  const { DriveFilesService } = load("drive-files-service.js")
  const { DriveRest } = load("drive-rest.js")
  const { createFileCache } = load("file-cache.js")
  const { fakeEndpoints, resolveGoogleEndpoints } = load("google-endpoints.js")
  const { hasDriveFileScope } = load("google-oauth.js")
  const { resolveOAuthClient } = load("oauth-client-config.js")
  const { PLAIN_TOKEN_CIPHER, driveTokenFilePath } = load("token-store.js")

  const rows = []
  const record = (check, passed, evidence) => {
    rows.push({ check, passed })
    say(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
    return passed
  }

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-drive-files-"))
  let fake = null
  const uploaded = []
  let rest = null
  try {
    // 1. The Google addresses and the OAuth client.
    let endpoints
    let client
    let tokenDir = args.tokenDir
    if (args.fake) {
      fake = await startFakeDriveServer()
      endpoints = fakeEndpoints(fake.baseUrl)
      client = { clientId: "fake-client-id.apps.googleusercontent.com", clientSecret: "fake-client-secret" }
      tokenDir = path.join(work, "token")
      say(`Mode: fake Drive server at ${fake.baseUrl}. No request goes to Google.`)
    } else {
      const resolved = resolveGoogleEndpoints(process.env)
      if (!resolved.ok) throw new Error(resolved.error)
      endpoints = resolved.endpoints
      say(endpoints.test ? `Mode: fake Drive server from X_EDITOR_TEST_DRIVE_BASE_URL.` : "Mode: the real Google Drive of the account that logs in.")
      const clientResult = await resolveOAuthClient({ env: process.env, userDataDir: path.join(work, "no-user-data"), repositoryEnvPath: path.join(REPO_ROOT, ".env") })
      if (!record("Google OAuth client found", clientResult.ok, clientResult.ok ? `from the ${clientResult.source} (values not printed)` : clientResult.reason)) return
      client = clientResult.client
    }
    knownSecrets.add(client.clientSecret)
    say(`Token folder of this check: ${tokenDir} (not the token of the app)`)

    // 2. The login.
    const service = new DriveFilesService({
      userDataDir: tokenDir,
      downloadsDir: () => path.join(work, "downloads"),
      endpoints,
      client,
      unavailableReason: null,
      cipher: PLAIN_TOKEN_CIPHER,
      cache: createFileCache(path.join(work, "cache")),
      machineName: os.hostname(),
      openUrl: args.fake
        ? async (url) => {
            const response = await fetch(url)
            await response.body?.cancel()
          }
        : openInBrowser,
    })
    await service.init()
    let status = await service.status()
    const hadToken = status.state === "logged-in"
    if (!hadToken) {
      say(status.state === "login-expired" ? "The saved token of this check does not work. Starting a new login." : "No saved token for this check. Starting the loopback login.")
      status = await service.login()
    }
    if (!record("Logged in to Google with the drive.file scope", status.state === "logged-in", `${hadToken ? "saved token" : "new login"}, state=${status.state}${status.email ? `, account ${status.email}` : ""}${status.message ? `, ${status.message}` : ""}`)) return
    const savedToken = JSON.parse(JSON.parse(await readFile(driveTokenFilePath(tokenDir), "utf8")).data)
    knownSecrets.add(savedToken.refreshToken)
    if (savedToken.accessToken) knownSecrets.add(savedToken.accessToken)
    const fresh = await service.getAccessToken(true)
    knownSecrets.add(fresh)
    record("The token holds drive.file, and a refresh gives a new access token", hasDriveFileScope(savedToken.scope) && fresh.length > 0, `scope=${savedToken.scope}, refreshed access token length=${fresh.length}`)
    rest = new DriveRest(endpoints, service)

    // 3. The folder.
    const folderId = await service.ensureFolder(null)
    const folder = await rest.getFile(folderId)
    record(`Folder "${TEST_FOLDER_NAME}" found or made`, folder.name === TEST_FOLDER_NAME && folder.mimeType === "application/vnd.google-apps.folder" && !folder.trashed, `id=${folderId}, name=${folder.name}, trashed=${folder.trashed}`)

    // 4. Two uploads with the resumable uploader.
    const stamp = new Date().toISOString().replace(/[:.]/g, "-")
    const textBytes = Buffer.from(`x-editor Drive check ${stamp}\n${"line of text\n".repeat(200)}`, "utf8")
    const files = [
      { name: `x-editor-check-${stamp}.txt`, mimeType: "text/plain", bytes: textBytes },
      { name: `x-editor-check-${stamp}.png`, mimeType: "image/png", bytes: PNG_BYTES },
    ]
    await mkdir(path.join(work, "source"), { recursive: true })
    for (const [index, file] of files.entries()) {
      const source = path.join(work, "source", file.name)
      await writeFile(source, file.bytes)
      const progress = []
      const answer = await service.upload(`check-${index}`, source, file.mimeType, folderId, (sent, total) => progress.push([sent, total]))
      if (answer.ok) uploaded.push({ ...file, id: answer.file.driveId })
      record(
        `Upload of the ${file.mimeType === "image/png" ? "PNG" : "text file"} with the resumable uploader`,
        answer.ok && answer.folderId === folderId && answer.file.size === file.bytes.length && progress.at(-1)?.[0] === file.bytes.length,
        answer.ok ? `id=${answer.file.driveId}, size=${answer.file.size}, progress events=${progress.length}, last=${JSON.stringify(progress.at(-1))}` : `${answer.kind}: ${answer.message}`,
      )
    }
    if (uploaded.length !== files.length) return

    // 5. Metadata, download, image bytes, and the view address.
    for (const file of uploaded) {
      const meta = await rest.getFile(file.id)
      record(`Metadata of ${file.name}`, meta.name === file.name && meta.mimeType === file.mimeType && meta.size === file.bytes.length && !meta.trashed, `name=${meta.name}, type=${meta.mimeType}, size=${meta.size}, trashed=${meta.trashed}`)
      const download = await service.download(file.id, file.name)
      const same = download.ok ? Buffer.compare(await readFile(download.path), file.bytes) === 0 : false
      record(`Download of ${file.name}, the bytes are the same`, download.ok && same, download.ok ? `saved as ${download.path}, same bytes=${same}` : `${download.kind}: ${download.message}`)
      const viewUrl = `https://drive.google.com/file/d/${file.id}/view`
      record(`View address of ${file.name}`, VIEW_URL_PATTERN.exec(viewUrl)?.[1] === file.id, viewUrl)
    }
    await service.clearCache()
    const png = uploaded.find((file) => file.mimeType === "image/png")
    const image = await service.readImage(png.id)
    record("Image bytes for the inline display (alt=media), the same as the PNG", image.ok && Buffer.compare(Buffer.from(image.bytes), PNG_BYTES) === 0, image.ok ? `type=${image.mimeType}, bytes=${image.bytes.length}` : `${image.kind}: ${image.message}`)

    // 6. Drive trash, then the permanent delete.
    for (const file of uploaded) {
      const trash = await service.setTrashed(file.id, true)
      const meta = trash.ok ? await rest.getFile(file.id) : null
      record(`${file.name} moved to the Drive trash`, trash.ok && meta?.trashed === true, trash.ok ? `trashed=${meta?.trashed}` : `${trash.kind}: ${trash.message}`)
    }
    for (const file of [...uploaded]) {
      let gone = false
      let detail = ""
      try {
        await rest.deleteForever(file.id)
        await rest.getFile(file.id)
        detail = "the file still answers after the delete"
      } catch (error) {
        gone = error?.kind === "not-found"
        detail = gone ? "404 notFound after the delete" : `${error?.kind ?? "error"}: ${error instanceof Error ? error.message : String(error)}`
      }
      if (gone) uploaded.splice(uploaded.indexOf(file), 1)
      record(`${file.name} deleted for good`, gone, detail)
    }
    say(`The folder "${TEST_FOLDER_NAME}" stays in Drive. The app uploads into the same folder.`)
  } catch (error) {
    record("The check ran to its end", false, `the script threw: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    // A file that a failed step left behind is deleted for good, so the run
    // leaves no test file in the folder.
    for (const file of uploaded) {
      try {
        await rest?.deleteForever(file.id)
        say(`Cleanup: deleted ${file.name} for good.`)
      } catch (error) {
        say(`Cleanup: ${file.name} (id ${file.id}) is still in Drive: ${error instanceof Error ? error.message : String(error)}. Delete it by hand.`)
      }
    }
    await fake?.close()
    await rm(work, { recursive: true, force: true })
  }
  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  say(`RESULT: ${passed} passed, ${failed} failed`)
  process.exitCode = failed > 0 || rows.length === 0 ? 1 : 0
}

main().catch((error) => {
  console.error(redact(`FATAL: ${error instanceof Error ? error.message : String(error)}`))
  console.log("RESULT: 0 passed, 1 failed")
  process.exitCode = 1
})
