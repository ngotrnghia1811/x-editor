import { existsSync, readFileSync, statSync } from "node:fs"
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
// Relative path: `scripts/lib/fake-drive-server.mjs` is not part of any
// workspace package, the same rule as `packages/hub/tests/install-core.test.ts`.
import { startFakeDriveServer, type FakeDriveServer } from "../../../scripts/lib/fake-drive-server.mjs"
import { DriveFilesService } from "../src/main/drive-files/drive-files-service"
import { DRIVE_FOLDER_NAME, UPLOAD_LIMIT_BYTES, type DriveFilesStatus } from "../src/main/drive-files/drive-files-types"
import { createFileCache } from "../src/main/drive-files/file-cache"
import { fakeEndpoints } from "../src/main/drive-files/google-endpoints"
import { loginStatusFilePath, type LoginStatusFile } from "../src/main/drive-files/login-status"
import { driveTokenFilePath, PLAIN_TOKEN_CIPHER, saveDriveToken } from "../src/main/drive-files/token-store"

// Unit 26B: the whole desktop Drive client against the fake Drive server,
// under plain Node. No request reaches Google.

const CLIENT = { clientId: "fake-client-id.apps.googleusercontent.com", clientSecret: "fake-client-secret" }
const PNG_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64")

let server: FakeDriveServer
let dir: string
let statuses: DriveFilesStatus[]

function makeService(overrides: Partial<ConstructorParameters<typeof DriveFilesService>[0]> = {}): DriveFilesService {
  return new DriveFilesService({
    userDataDir: path.join(dir, "user-data"),
    downloadsDir: () => path.join(dir, "downloads"),
    endpoints: fakeEndpoints(server.baseUrl),
    client: CLIENT,
    unavailableReason: null,
    cipher: PLAIN_TOKEN_CIPHER,
    cache: createFileCache(path.join(dir, "user-data", "drive-file-cache")),
    machineName: "test-machine",
    openUrl: async (url) => {
      const response = await fetch(url)
      await response.body?.cancel()
    },
    onStatus: (status) => statuses.push(status),
    sleep: () => Promise.resolve(),
    chunkBytes: 256 * 1024,
    ...overrides,
  })
}

async function loggedInService(): Promise<DriveFilesService> {
  const service = makeService()
  await service.init()
  const status = await service.login()
  expect(status.state).toBe("logged-in")
  return service
}

// Unit 27D: a status event comes after a read on disk, with no wait
// (`emitStatus` in the service). Resolves true when an event with `state`
// came within `timeoutMs`.
async function waitForStatus(state: DriveFilesStatus["state"], timeoutMs = 2000): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (statuses.some((status) => status.state === state)) return true
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return statuses.some((status) => status.state === state)
}

async function writeTemp(name: string, bytes: Uint8Array): Promise<string> {
  const filePath = path.join(dir, "source", name)
  await import("node:fs/promises").then((fs) => fs.mkdir(path.dirname(filePath), { recursive: true }))
  await writeFile(filePath, bytes)
  return filePath
}

function patterned(size: number): Buffer {
  const bytes = Buffer.alloc(size)
  for (let index = 0; index < size; index += 1) bytes[index] = (index * 31 + 7) % 251
  return bytes
}

beforeEach(async () => {
  server = await startFakeDriveServer()
  dir = await mkdtemp(path.join(os.tmpdir(), "x-editor-drive-files-test-"))
  statuses = []
})

afterEach(async () => {
  await server.close()
  await rm(dir, { recursive: true, force: true })
})

describe("login and logout", () => {
  it("logs in with the loopback flow, keeps the token in a mode-600 file, and starts no second consent", async () => {
    const service = await loggedInService()
    const status = await service.status()
    expect(status.email).toBe("test.user@example.com")
    expect(status.protection).toBe("file-permissions")
    const tokenFile = driveTokenFilePath(path.join(dir, "user-data"))
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
    expect(server.state.consentCount).toBe(1)
    await service.login()
    expect(server.state.consentCount).toBe(1)

    // A new start reads the token and needs no login.
    const again = makeService()
    await again.init()
    expect((await again.status()).state).toBe("logged-in")
  })

  it("refuses a login that does not grant drive.file", async () => {
    server.setGrantedScope("openid")
    const service = makeService()
    await service.init()
    const status = await service.login()
    expect(status.state).toBe("logged-out")
    expect(status.message).toMatch(/did not allow access/)
    expect(existsSync(driveTokenFilePath(path.join(dir, "user-data")))).toBe(false)
  })

  // Unit 26B-fix, F8: a local request with a wrong state gets a 400, and
  // the login goes on waiting for the real answer of the browser.
  it("answers 400 to a loopback request with a wrong state and keeps waiting for the real redirect", async () => {
    let wrongStateStatus = 0
    const service = makeService({
      openUrl: async (url) => {
        const redirectUri = new URL(url).searchParams.get("redirect_uri") ?? ""
        const wrong = await fetch(`${redirectUri}/?code=stolen&state=wrong`)
        wrongStateStatus = wrong.status
        await wrong.body?.cancel()
        const response = await fetch(url)
        await response.body?.cancel()
      },
    })
    await service.init()
    const status = await service.login()
    expect(wrongStateStatus).toBe(400)
    expect(status.state).toBe("logged-in")
    expect(status.message).toBeNull()
  })

  it("names a denied consent", async () => {
    server.setDenyConsent(true)
    const service = makeService()
    await service.init()
    expect((await service.login()).message).toMatch(/did not allow access in the browser/)
  })

  // Unit 26B-logout: Log out ends the login of this machine only. A revoke
  // at Google can end the login of the other machines too.
  it("deletes the token file at logout and sends no revoke to Google", async () => {
    const service = await loggedInService()
    const tokenFile = driveTokenFilePath(path.join(dir, "user-data"))
    expect(existsSync(tokenFile)).toBe(true)
    const status = await service.logout()
    expect(status.state).toBe("logged-out")
    expect(status.message).toBeNull()
    expect(server.state.revokedCount).toBe(0)
    expect(existsSync(tokenFile)).toBe(false)
  })

  // Unit 26B-fix, F5: a refresh that runs during Log out must not write
  // the token file again after the delete.
  it("writes no token file after Log out when a refresh was running", async () => {
    let releaseRefresh: () => void = () => undefined
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    // Google answers the refresh, but the answer reaches the app after Log
    // out started.
    const gatedFetch: typeof fetch = async (input, init) => {
      const body = typeof init?.body === "string" ? init.body : ""
      const response = await fetch(input, init)
      if (String(input).endsWith("/token") && body.includes("grant_type=refresh_token")) await refreshGate
      return response
    }
    const service = makeService({ fetchImpl: gatedFetch })
    await service.init()
    expect((await service.login()).state).toBe("logged-in")
    const tokenFile = driveTokenFilePath(path.join(dir, "user-data"))
    const refresh = service.getAccessToken(true).catch(() => null)
    const logout = service.logout()
    // Give Log out the time to delete the file, then let the refresh end.
    for (let waited = 0; waited < 300 && existsSync(tokenFile); waited += 10) await new Promise((resolve) => setTimeout(resolve, 10))
    releaseRefresh()
    await refresh
    expect((await logout).state).toBe("logged-out")
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(existsSync(tokenFile)).toBe(false)
    expect(existsSync(`${tokenFile}.tmp`)).toBe(false)
    const again = makeService()
    await again.init()
    expect((await again.status()).state).toBe("logged-out")
  })

  // Unit 27D fold-in: this test failed at random (`expected false to be
  // true` on the status event). The cause: the service sends a status event
  // with no wait (`emitStatus`), after a read of the cache size on disk. The
  // `status()` call of the test reads the same size at the same time, and
  // its read can end first. The event then comes after the check. The code
  // is right: a status event is a notice, and the caller of `upload` gets
  // the answer at once. The test now waits for the event. The cache here
  // makes the read of the event slow on purpose, so the late event happens
  // in each run and the wait is tested each time.
  it("shows Log in again after invalid_grant", async () => {
    let slowNextSizeRead = false
    const cache = createFileCache(path.join(dir, "user-data", "drive-file-cache"))
    const slowCache: typeof cache = {
      ...cache,
      sizeBytes: async () => {
        if (slowNextSizeRead) {
          slowNextSizeRead = false
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        return cache.sizeBytes()
      },
    }
    const service = makeService({ cache: slowCache })
    await service.init()
    expect((await service.login()).state).toBe("logged-in")
    slowNextSizeRead = true
    server.expireAccessTokens()
    server.setInvalidGrant(true)
    const filePath = await writeTemp("a.txt", Buffer.from("hello"))
    const answer = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    expect(answer.ok).toBe(false)
    if (!answer.ok) expect(answer.kind).toBe("login-needed")
    expect((await service.status()).state).toBe("login-expired")
    expect(await waitForStatus("login-expired")).toBe(true)
  })

  it("gets a new access token after a 401 and goes on", async () => {
    const service = await loggedInService()
    server.expireAccessTokens()
    const filePath = await writeTemp("a.txt", Buffer.from("hello"))
    const answer = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    expect(answer.ok).toBe(true)
  })
})

describe("upload", () => {
  it("creates the folder, uploads in chunks of 256 KiB, and reports the progress", async () => {
    const service = await loggedInService()
    const bytes = patterned(600 * 1024)
    const filePath = await writeTemp("report.bin", bytes)
    const progress: number[] = []
    const answer = await service.upload("u1", filePath, "application/octet-stream", null, (sent) => progress.push(sent))
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    const folder = server.files().find((file) => file.name === DRIVE_FOLDER_NAME)
    expect(folder?.id).toBe(answer.folderId)
    const stored = server.file(answer.file.driveId)
    expect(stored?.parents).toEqual([answer.folderId])
    expect(stored?.chunkCount).toBe(3)
    expect(Buffer.compare(stored?.bytes ?? Buffer.alloc(0), bytes)).toBe(0)
    expect(answer.file).toMatchObject({ name: "report.bin", size: bytes.length })
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(bytes.length)
    expect([...progress].sort((a, b) => a - b)).toEqual(progress)
  })

  it("uses the synced folder id, and makes a new folder when that folder is in the trash", async () => {
    const service = await loggedInService()
    const filePath = await writeTemp("a.txt", Buffer.from("one"))
    const first = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    if (!first.ok) throw new Error(first.message)
    const second = await service.upload("u2", filePath, "text/plain", first.folderId, () => undefined)
    if (!second.ok) throw new Error(second.message)
    expect(second.folderId).toBe(first.folderId)
    expect(server.files().filter((file) => file.name === DRIVE_FOLDER_NAME)).toHaveLength(1)

    const folder = server.file(first.folderId)
    if (folder) folder.trashed = true
    const fresh = makeService()
    await fresh.init()
    const third = await fresh.upload("u3", filePath, "text/plain", first.folderId, () => undefined)
    if (!third.ok) throw new Error(third.message)
    expect(third.folderId).not.toBe(first.folderId)
    expect(server.file(third.file.driveId)?.parents).toEqual([third.folderId])
  })

  // Unit 26B-fix, F6: the behavior of real Drive for an upload into a
  // folder in the trash is Not verified, so the test covers both answers.
  for (const mode of ["reject", "accept"] as const) {
    it(`checks the folder once for each upload batch, and makes a new folder when the folder went to the trash (trashed parent: ${mode})`, async () => {
      server.setTrashedParentMode(mode)
      let clock = Date.now()
      const service = makeService({ now: () => clock })
      await service.init()
      await service.login()
      const filePath = await writeTemp("a.txt", Buffer.from("one"))
      const first = await service.upload("u1", filePath, "text/plain", null, () => undefined)
      if (!first.ok) throw new Error(first.message)
      const folderReads = () => server.state.requests.filter((request) => request.method === "GET" && request.path === `/drive/v3/files/${first.folderId}`).length
      // The same batch: no second check of the folder.
      const readsBefore = folderReads()
      const second = await service.upload("u2", filePath, "text/plain", first.folderId, () => undefined)
      if (!second.ok) throw new Error(second.message)
      expect(folderReads()).toBe(readsBefore)

      // A later batch, after the user moved the folder to the Drive trash.
      const folder = server.file(first.folderId)
      if (folder) folder.trashed = true
      clock += 60_000
      const third = await service.upload("u3", filePath, "text/plain", first.folderId, () => undefined)
      if (!third.ok) throw new Error(third.message)
      expect(third.folderId).not.toBe(first.folderId)
      expect(server.file(third.folderId)?.trashed).toBe(false)
      expect(server.file(third.file.driveId)?.parents).toEqual([third.folderId])
      expect(server.file(third.file.driveId)?.trashed).toBe(false)
    })
  }

  // Unit 26B-fix, F7: two machines with no synced folder id both find no
  // folder and both make one. Each lists again after its create and keeps
  // the oldest folder.
  it("keeps the oldest folder when another machine made a folder at the same time, and moves its own new folder to the trash", async () => {
    const machineB = makeService({ userDataDir: path.join(dir, "user-data-b") })
    await machineB.init()
    await machineB.login()
    let folderOfB: string | null = null
    let firstList = true
    const racingFetch: typeof fetch = async (input, init) => {
      const response = await fetch(input, init)
      if (firstList && (init?.method ?? "GET") === "GET" && /\/drive\/v3\/files\?q=/.test(String(input))) {
        firstList = false
        // Machine B makes its folder after the search of machine A.
        folderOfB = await machineB.ensureFolder(null)
      }
      return response
    }
    const machineA = makeService({ fetchImpl: racingFetch })
    await machineA.init()
    await machineA.login()
    const folderOfA = await machineA.ensureFolder(null)
    expect(folderOfB).not.toBeNull()
    expect(folderOfA).toBe(folderOfB)
    const folders = server.files().filter((file) => file.name === DRIVE_FOLDER_NAME)
    expect(folders).toHaveLength(2)
    expect(folders.filter((file) => !file.trashed).map((file) => file.id)).toEqual([folderOfB])
  })

  // Unit 26B-fix, F1: drive.file gives each Cloud project access to the
  // files that the project made, for every login of the same account. A
  // second login of the same project, with its own token folder, reads the
  // file of the first login. A login of another project sees nothing.
  it("lets a second login of the same Cloud project find the folder and read the file of the first login", async () => {
    const machineA = await loggedInService()
    const filePath = await writeTemp("pixel.png", PNG_BYTES)
    const first = await machineA.upload("u1", filePath, "image/png", null, () => undefined)
    if (!first.ok) throw new Error(first.message)
    const machineB = makeService({ userDataDir: path.join(dir, "user-data-b"), cache: createFileCache(path.join(dir, "cache-b")), downloadsDir: () => path.join(dir, "downloads-b") })
    await machineB.init()
    expect((await machineB.login()).state).toBe("logged-in")
    const stored = server.file(first.file.driveId)
    expect(stored?.project).toBe(CLIENT.clientId)
    expect(stored?.ownerLogin).not.toBe(server.state.logins.at(-1))
    expect(await machineB.ensureFolder(null)).toBe(first.folderId)
    const download = await machineB.download(first.file.driveId, "pixel.png")
    if (!download.ok) throw new Error(download.message)
    expect(Buffer.compare(await readFile(download.path), PNG_BYTES)).toBe(0)
    const image = await machineB.readImage(first.file.driveId)
    expect(image.ok && Buffer.compare(Buffer.from(image.bytes), PNG_BYTES) === 0).toBe(true)
  })

  it("gives a login of another Cloud project no access to the folder or the file", async () => {
    const machineA = await loggedInService()
    const filePath = await writeTemp("a.txt", Buffer.from("project one"))
    const first = await machineA.upload("u1", filePath, "text/plain", null, () => undefined)
    if (!first.ok) throw new Error(first.message)
    const other = makeService({ userDataDir: path.join(dir, "user-data-other"), client: { clientId: "other-project.apps.googleusercontent.com", clientSecret: "fake-client-secret-2" }, cache: createFileCache(path.join(dir, "cache-other")) })
    await other.init()
    expect((await other.login()).state).toBe("logged-in")
    const download = await other.download(first.file.driveId, "a.txt")
    expect(download.ok).toBe(false)
    if (!download.ok) expect(download.kind).toBe("not-found")
    expect(await other.ensureFolder(null)).not.toBe(first.folderId)
  })

  it("finds a folder that another machine made before it makes one", async () => {
    const machineA = await loggedInService()
    const filePath = await writeTemp("a.txt", Buffer.from("one"))
    const first = await machineA.upload("u1", filePath, "text/plain", null, () => undefined)
    if (!first.ok) throw new Error(first.message)
    // Machine B has not seen the synced folder id yet.
    const machineB = makeService({ userDataDir: path.join(dir, "user-data-b") })
    await machineB.init()
    await machineB.login()
    const second = await machineB.upload("u2", filePath, "text/plain", null, () => undefined)
    if (!second.ok) throw new Error(second.message)
    expect(second.folderId).toBe(first.folderId)
  })

  it("refuses a file larger than 100 MB before any upload request", async () => {
    const service = await loggedInService()
    const filePath = path.join(dir, "big.bin")
    await writeFile(filePath, "")
    await truncate(filePath, UPLOAD_LIMIT_BYTES + 1)
    const before = server.state.requests.length
    const answer = await service.upload("u1", filePath, "application/octet-stream", null, () => undefined)
    expect(answer.ok).toBe(false)
    if (!answer.ok) {
      expect(answer.kind).toBe("too-large")
      expect(answer.message).toMatch(/100 MB/)
    }
    expect(server.state.requests.slice(before)).toEqual([])
  })

  it("goes on after a 503, a 403 rate limit, a 429, and a dropped connection", async () => {
    const service = await loggedInService()
    const bytes = patterned(700 * 1024)
    const filePath = await writeTemp("retry.bin", bytes)
    server.failNext({ method: "PUT", pathPrefix: "/upload/", status: 503 })
    server.failNext({ method: "POST", pathPrefix: "/upload/", status: 403, reason: "userRateLimitExceeded" })
    server.failNext({ method: "GET", pathPrefix: "/drive/v3/files", status: 429 })
    const answer = await service.upload("u1", filePath, "application/octet-stream", null, () => undefined)
    if (!answer.ok) throw new Error(answer.message)
    expect(server.state.faults).toEqual([])
    expect(Buffer.compare(server.file(answer.file.driveId)?.bytes ?? Buffer.alloc(0), bytes)).toBe(0)

    server.failNext({ method: "PUT", pathPrefix: "/upload/", drop: true })
    const again = await service.upload("u2", filePath, "application/octet-stream", answer.folderId, () => undefined)
    if (!again.ok) throw new Error(again.message)
    expect(server.state.faults).toEqual([])
    expect(Buffer.compare(server.file(again.file.driveId)?.bytes ?? Buffer.alloc(0), bytes)).toBe(0)
  })

  // Unit 26B-fix, F4: the session ends while the uploader asks for its
  // state after a 503. The uploader must open a new session one time and
  // finish, not stop with a generic error.
  it("opens a new session when the session ends during the retry of a chunk (503, then 404)", async () => {
    const service = await loggedInService()
    const bytes = patterned(600 * 1024)
    const filePath = await writeTemp("reopen.bin", bytes)
    server.failNext({ method: "PUT", pathPrefix: "/upload/", status: 503 })
    server.failNext({ method: "PUT", pathPrefix: "/upload/", status: 404, reason: "notFound" })
    const sessionsBefore = server.state.requests.filter((request) => request.method === "POST" && request.path.startsWith("/upload/")).length
    const answer = await service.upload("u1", filePath, "application/octet-stream", null, () => undefined)
    if (!answer.ok) throw new Error(`${answer.kind}: ${answer.message}`)
    expect(server.state.faults).toEqual([])
    const sessionsAfter = server.state.requests.filter((request) => request.method === "POST" && request.path.startsWith("/upload/")).length
    expect(sessionsAfter - sessionsBefore).toBe(2)
    expect(Buffer.compare(server.file(answer.file.driveId)?.bytes ?? Buffer.alloc(0), bytes)).toBe(0)
  })

  it("stops at once for a full Drive, with no retry", async () => {
    const service = await loggedInService()
    const filePath = await writeTemp("a.txt", Buffer.from("x"))
    const first = await service.upload("u0", filePath, "text/plain", null, () => undefined)
    if (!first.ok) throw new Error(first.message)
    server.failNext({ method: "POST", pathPrefix: "/upload/", status: 403, reason: "storageQuotaExceeded", count: 1 })
    const answer = await service.upload("u1", filePath, "text/plain", first.folderId, () => undefined)
    expect(answer.ok).toBe(false)
    if (!answer.ok) {
      expect(answer.kind).toBe("quota")
      expect(answer.message).toMatch(/Drive is full/)
    }
  })

  it("stops an upload on cancel", async () => {
    const service = await loggedInService()
    const filePath = await writeTemp("cancel.bin", patterned(900 * 1024))
    const answer = await service.upload("u1", filePath, "application/octet-stream", null, (sent) => {
      if (sent > 0) service.cancelUpload("u1")
    })
    expect(answer.ok).toBe(false)
    if (!answer.ok) expect(answer.kind).toBe("cancelled")
    expect(server.files().filter((file) => file.name === "cancel.bin")).toHaveLength(0)
  })

  it("refuses an upload with no login", async () => {
    const service = makeService()
    await service.init()
    const filePath = await writeTemp("a.txt", Buffer.from("x"))
    const answer = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    expect(answer.ok).toBe(false)
    if (!answer.ok) expect(answer.kind).toBe("login-needed")
  })
})

describe("download, trash, and images", () => {
  it("saves a download with a free name in the Downloads folder", async () => {
    const revealed: string[] = []
    const service = makeService({ revealFile: (filePath) => revealed.push(filePath) })
    await service.init()
    await service.login()
    const bytes = patterned(300 * 1024)
    const filePath = await writeTemp("notes.txt", bytes)
    const answer = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    if (!answer.ok) throw new Error(answer.message)
    await import("node:fs/promises").then((fs) => fs.mkdir(path.join(dir, "downloads"), { recursive: true }))
    await writeFile(path.join(dir, "downloads", "notes.txt"), "taken")
    const download = await service.download(answer.file.driveId, "notes.txt")
    if (!download.ok) throw new Error(download.message)
    expect(path.basename(download.path)).toBe("notes (1).txt")
    expect(Buffer.compare(await readFile(download.path), bytes)).toBe(0)
    expect(revealed).toEqual([download.path])
  })

  it("moves a file to the Drive trash and back, and names a missing file", async () => {
    const service = await loggedInService()
    const filePath = await writeTemp("a.txt", Buffer.from("x"))
    const answer = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    if (!answer.ok) throw new Error(answer.message)
    expect((await service.setTrashed(answer.file.driveId, true)).ok).toBe(true)
    expect(server.file(answer.file.driveId)?.trashed).toBe(true)
    expect((await service.setTrashed(answer.file.driveId, false)).ok).toBe(true)
    expect(server.file(answer.file.driveId)?.trashed).toBe(false)
    const missing = await service.setTrashed("doesNotExist123", true)
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.kind).toBe("not-found")
  })

  it("serves an image from Drive once, then from the disk cache, and clears the cache", async () => {
    const service = await loggedInService()
    const filePath = await writeTemp("pixel.png", PNG_BYTES)
    const answer = await service.upload("u1", filePath, "image/png", null, () => undefined)
    if (!answer.ok) throw new Error(answer.message)
    // The upload put the image into the cache already.
    expect((await service.status()).cacheBytes).toBe(PNG_BYTES.length)
    await service.clearCache()
    expect((await service.status()).cacheBytes).toBe(0)

    const mediaRequests = () => server.state.requests.filter((request) => request.path === `/drive/v3/files/${answer.file.driveId}`).length
    const before = mediaRequests()
    const first = await service.readImage(answer.file.driveId)
    expect(first.ok && Buffer.compare(Buffer.from(first.bytes), PNG_BYTES) === 0).toBe(true)
    const afterFirst = mediaRequests()
    const second = await service.readImage(answer.file.driveId)
    expect(second.ok && second.mimeType).toBe("image/png")
    expect(afterFirst).toBeGreaterThan(before)
    expect(mediaRequests()).toBe(afterFirst)
  })

  it("serves no file that is not an image", async () => {
    const service = await loggedInService()
    const filePath = await writeTemp("a.txt", Buffer.from("secret text"))
    const answer = await service.upload("u1", filePath, "text/plain", null, () => undefined)
    if (!answer.ok) throw new Error(answer.message)
    const image = await service.readImage(answer.file.driveId)
    expect(image.ok).toBe(false)
  })
})

// Unit 26B-fix, F2: the login status file. It names the login state, the
// account, the protection of the token, and the result of the token check
// at the start, with no secret.
describe("login status file", () => {
  const appFacts = (modified: string) => ({ version: "1.0.0", name: "@x-editor/desktop", packaged: true, platform: "darwin", executableModifiedAt: modified })
  const statusOf = async () => JSON.parse(await readFile(loginStatusFilePath(path.join(dir, "user-data")), "utf8")) as LoginStatusFile

  it("writes no-token at a start with no login, then the login, the token check of the next start with a new app, and Log out", async () => {
    const first = makeService({ loginStatus: { app: appFacts("2026-10-01T00:00:00.000Z"), clientSource: "user-data-file", storageBackend: "keychain" } })
    await first.start()
    await first.whenStartupChecked()
    let status = await statusOf()
    expect(status.login.state).toBe("logged-out")
    expect(status.startupCheck.result).toBe("no-token")
    expect(status.client).toEqual({ available: true, source: "user-data-file", unavailableReason: null })
    expect(statSync(loginStatusFilePath(path.join(dir, "user-data"))).mode & 0o777).toBe(0o600)

    expect((await first.login()).state).toBe("logged-in")
    await new Promise((resolve) => setTimeout(resolve, 50))
    status = await statusOf()
    expect(status.login).toMatchObject({ state: "logged-in", email: "test.user@example.com", protection: "file-permissions", storageBackend: "keychain", tokenFileMode: "600", loggedInWithApp: "2026-10-01T00:00:00.000Z" })
    expect(status.login.loggedInAt).not.toBeNull()

    // The next start, after an install of a new app.
    const aboutBefore = server.state.requests.filter((request) => request.path === "/drive/v3/about").length
    const second = makeService({ loginStatus: { app: appFacts("2026-10-04T00:00:00.000Z"), clientSource: "user-data-file", storageBackend: "keychain" } })
    await second.start()
    await second.whenStartupChecked()
    status = await statusOf()
    expect(status.startupCheck.result).toBe("ok")
    expect(status.startupCheck.endedAt).not.toBeNull()
    expect(status.app.executableModifiedAt).toBe("2026-10-04T00:00:00.000Z")
    expect(status.login.loggedInWithApp).toBe("2026-10-01T00:00:00.000Z")
    expect(server.state.requests.filter((request) => request.path === "/drive/v3/about").length).toBe(aboutBefore + 1)

    // No secret in the file.
    const text = await readFile(loginStatusFilePath(path.join(dir, "user-data")), "utf8")
    const token = JSON.parse(JSON.parse(await readFile(driveTokenFilePath(path.join(dir, "user-data")), "utf8")).data)
    for (const secret of [token.refreshToken, token.accessToken, CLIENT.clientSecret, CLIENT.clientId]) expect(text.includes(secret)).toBe(false)

    await second.logout()
    await new Promise((resolve) => setTimeout(resolve, 50))
    status = await statusOf()
    expect(status.login).toMatchObject({ state: "logged-out", email: null, protection: null, tokenFileMode: null, loggedInAt: null })
  })

  it("names a token that the cipher cannot decrypt, and a refresh token that Google refuses", async () => {
    const context = { app: appFacts("t1"), clientSource: "environment" as const, storageBackend: null }
    const service = makeService({ loginStatus: context })
    await service.init()
    await service.login()
    server.expireAccessTokens()
    server.setInvalidGrant(true)
    const expired = makeService({ loginStatus: context, now: () => Date.now() + 2 * 3600_000 })
    await expired.start()
    await expired.whenStartupChecked()
    expect((await statusOf()).startupCheck.result).toBe("login-expired")
    expect((await statusOf()).login.state).toBe("login-expired")

    await writeFile(driveTokenFilePath(path.join(dir, "user-data")), "not json")
    const damaged = makeService({ loginStatus: context })
    await damaged.start()
    await damaged.whenStartupChecked()
    const status = await statusOf()
    expect(status.startupCheck.result).toBe("unreadable")
    expect(status.login.state).toBe("login-expired")
  })

  it('writes "running" before the token is read, so a decrypt that waits shows in the file', async () => {
    const service = makeService()
    await service.init()
    await service.login()
    let seenDuringDecrypt: string | null = null
    const userData = path.join(dir, "user-data")
    // A cipher that reads the status file while it decrypts. The token
    // file of this test holds a plain token, so the test writes it again
    // with this cipher first.
    const cipher = {
      protection: "safe-storage" as const,
      encrypt: (text: string) => Buffer.from(text, "utf8"),
      decrypt: (data: Buffer) => {
        seenDuringDecrypt = (JSON.parse(readFileSync(loginStatusFilePath(userData), "utf8")) as LoginStatusFile).startupCheck.result
        return data.toString("utf8")
      },
    }
    const token = JSON.parse(JSON.parse(await readFile(driveTokenFilePath(userData), "utf8")).data)
    await saveDriveToken(userData, token, cipher)
    const encrypted = makeService({ cipher, loginStatus: { app: appFacts("t1"), clientSource: "environment", storageBackend: "keychain" } })
    await encrypted.start()
    await encrypted.whenStartupChecked()
    expect(seenDuringDecrypt).toBe("running")
    expect((await statusOf()).startupCheck.result).toBe("ok")
    expect((await statusOf()).login.protection).toBe("safe-storage")
  })
})
