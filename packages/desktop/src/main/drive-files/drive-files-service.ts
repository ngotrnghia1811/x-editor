import { createWriteStream } from "node:fs"
import { access, mkdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebReadableStream } from "node:stream/web"
import { uniqueDownloadPath } from "./download-target"
import { DRIVE_ERROR_MESSAGES, DriveFilesError, userMessage, withRetry, type DriveErrorKind } from "./drive-errors"
import { DriveRest, FOLDER_MIME_TYPE, isDriveId, type AccessTokenSource } from "./drive-rest"
import {
  DRIVE_FOLDER_NAME,
  UPLOAD_LIMIT_BYTES,
  type DriveAnswer,
  type DriveFilesStatus,
  type DriveLoginState,
  type UploadedFileInfo,
} from "./drive-files-types"
import type { FileCache } from "./file-cache"
import type { GoogleEndpoints } from "./google-endpoints"
import { refreshAccessToken, runLoopbackLogin, type DriveToken, type OAuthClient } from "./google-oauth"
import { readLoginStatus, tokenFileMode, writeLoginStatus, type LoginStatusContext, type LoginStatusFile, type StartupCheckResult } from "./login-status"
import { fileUploadSource, resumableUpload } from "./resumable-upload"
import { deleteDriveToken, loadDriveToken, saveDriveToken, type TokenCipher, type TokenProtection } from "./token-store"

// Unit 26B: the desktop Drive client. One instance lives in the main
// process (`./drive-files-electron.ts`). Deliberately independent of
// `electron`: every effect that needs Electron comes in as an option, so
// `tests/drive-files-service.test.ts` runs the whole service against the
// fake Drive server under plain Node.
//
// What it does:
// - the login (`./google-oauth.ts`) and the token file (`./token-store.ts`),
// - the folder "x-editor files": the synced folder id first, then a folder
//   of that name that the app created, then a new folder,
// - the resumable upload (`./resumable-upload.ts`) with the 100 MB limit,
//   progress, cancel, and retry,
// - the download to the Downloads folder, with a free name,
// - the move to the Drive trash, and back,
// - the bytes of an image for the inline display, with a disk cache.

// The largest image that the inline display downloads.
export const MAX_INLINE_IMAGE_BYTES = 50 * 1024 * 1024
// An access token counts as expired this long before its real end.
const EXPIRY_MARGIN_MS = 60_000
// Unit 26B-fix, F6: an upload that starts this long after the end of the
// last upload starts a new batch. WHY 10 seconds: the upload queue of the
// page (`packages/editor/src/files/upload-queue.ts`) starts the next file
// of a drop at once, so one drop stays one batch.
export const UPLOAD_BATCH_GAP_MS = 10_000

export interface DriveFilesServiceOptions {
  userDataDir: string
  downloadsDir: () => string
  endpoints: GoogleEndpoints | null
  client: OAuthClient | null
  unavailableReason: string | null
  cipher: TokenCipher
  cache: FileCache
  machineName: string
  openUrl: (url: string) => Promise<void>
  revealFile?: (filePath: string) => void
  onStatus?: (status: DriveFilesStatus) => void
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  chunkBytes?: number
  loginTimeoutMs?: number
  now?: () => number
  // Unit 26B-fix, F2: with a context, the service writes the login status
  // file (`./login-status.ts`) at each change of the login state and after
  // the token check of `start`.
  loginStatus?: LoginStatusContext
}

export type ImageAnswer = { ok: true; bytes: Uint8Array; mimeType: string } | { ok: false; kind: DriveErrorKind; message: string }
export type FileReadAnswer = { ok: true; body: Readable; mimeType: string; size: number } | { ok: false; kind: DriveErrorKind; message: string }

function failure(error: unknown): { ok: false; kind: DriveErrorKind; message: string } {
  if (error instanceof DriveFilesError) return { ok: false, kind: error.kind, message: error.message }
  return { ok: false, kind: "other", message: `${DRIVE_ERROR_MESSAGES.other} (${error instanceof Error ? error.message : String(error)})` }
}

// A failure of the disk of this machine, not of Drive.
function localWriteError(folder: string, error: unknown): DriveFilesError {
  const code = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error))
  return new DriveFilesError("bad-file", `The app could not save the file in ${folder} (${code}).`)
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export class DriveFilesService implements AccessTokenSource {
  private token: DriveToken | null = null
  private protection: TokenProtection | null = null
  private state: DriveLoginState = "logged-out"
  private message: string | null = null
  private loginAbort: AbortController | null = null
  private refreshing: Promise<string> | null = null
  private folderQueue: Promise<unknown> = Promise.resolve()
  private checkedFolderId: string | null = null
  private batchNumber = 0
  private checkedInBatch = -1
  private lastUploadEndedAt = Number.NEGATIVE_INFINITY
  private loggedInAt: string | null = null
  private loggedInWithApp: string | null = null
  private startupCheck: LoginStatusFile["startupCheck"] | null = null
  private statusWrites: Promise<void> = Promise.resolve()
  private startupChecked: Promise<void> = Promise.resolve()
  private readonly uploads = new Map<string, AbortController>()
  private readonly imageReads = new Map<string, Promise<ImageAnswer>>()
  private readonly rest: DriveRest | null
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  constructor(private readonly options: DriveFilesServiceOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
    this.rest = options.endpoints && options.client ? new DriveRest(options.endpoints, this, this.fetchImpl) : null
  }

  private get available(): boolean {
    return this.rest !== null
  }

  // Reads the saved token. Never throws: an unreadable token shows as
  // "Log in again" in Settings.
  async init(): Promise<void> {
    const loaded = await loadDriveToken(this.options.userDataDir, this.options.cipher).catch((error: unknown) => ({
      kind: "unreadable" as const,
      reason: error instanceof Error ? error.message : String(error),
    }))
    if (loaded.kind === "token") {
      this.token = loaded.token
      this.protection = loaded.protection
      this.state = "logged-in"
    } else if (loaded.kind === "unreadable") {
      console.warn(`[desktop] the Google token was not read: ${loaded.reason}`)
      this.state = "login-expired"
      this.message = "The app could not read the saved Google login. Log in again."
    }
  }

  // Unit 26B-fix, F2: the start of the app. It writes the login status file
  // with the check "running" before the token is read, so a decrypt that
  // waits (for example for a Keychain prompt) shows in the file, then it
  // reads the token. It resolves after the read. The token check then runs
  // on its own (`whenStartupChecked`): one cheap authorized Drive call
  // (`about`), which also refreshes the access token when it ended, with
  // no retry. WHY on its own: with no network, the check must not hold
  // back the status of Settings. Never throws.
  async start(): Promise<void> {
    const previous = this.options.loginStatus ? await readLoginStatus(this.options.userDataDir) : null
    this.loggedInAt = previous?.login.loggedInAt ?? null
    this.loggedInWithApp = previous?.login.loggedInWithApp ?? null
    this.startupCheck = { startedAt: this.isoNow(), endedAt: null, result: "running", detail: null }
    await this.writeStatusFile()
    await this.init()
    this.startupChecked = this.checkTokenAtStart()
  }

  whenStartupChecked(): Promise<void> {
    return this.startupChecked
  }

  private async checkTokenAtStart(): Promise<void> {
    let result: StartupCheckResult
    let detail: string | null = null
    if (!this.rest) {
      result = "not-configured"
      detail = this.options.unavailableReason
    } else if (this.state === "login-expired") {
      result = "unreadable"
      detail = this.message
    } else if (!this.token) {
      result = "no-token"
      this.loggedInAt = null
      this.loggedInWithApp = null
    } else {
      try {
        const about = await this.rest.about()
        if (this.token && about.email) this.token.email = about.email
        result = "ok"
      } catch (error) {
        const kind = error instanceof DriveFilesError ? error.kind : "other"
        result = kind === "login-needed" ? "login-expired" : kind === "network" ? "network" : "drive-error"
        detail = userMessage(error)
        console.warn(`[desktop] the token check of File storage at the start failed: ${detail}`)
      }
    }
    this.startupCheck = { startedAt: this.startupCheck?.startedAt ?? this.isoNow(), endedAt: this.isoNow(), result, detail }
    this.emitStatus()
    await this.statusWrites
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString()
  }

  // Writes the login status file, one write at a time, in order. A failed
  // write costs only the check of aki-main, so it logs and goes on.
  private writeStatusFile(): Promise<void> {
    const context = this.options.loginStatus
    if (!context) return Promise.resolve()
    const write = async (): Promise<void> => {
      const file: LoginStatusFile = {
        version: 1,
        writtenAt: this.isoNow(),
        app: context.app,
        client: {
          available: this.available,
          source: this.available ? context.clientSource : null,
          unavailableReason: this.available ? null : (this.options.unavailableReason ?? DRIVE_ERROR_MESSAGES["not-configured"]),
        },
        login: {
          state: this.state,
          email: this.token?.email ?? null,
          protection: this.state === "logged-in" ? this.protection : null,
          storageBackend: context.storageBackend,
          tokenFileMode: await tokenFileMode(this.options.userDataDir),
          loggedInAt: this.state === "logged-in" ? this.loggedInAt : null,
          loggedInWithApp: this.state === "logged-in" ? this.loggedInWithApp : null,
        },
        startupCheck: this.startupCheck ?? { startedAt: this.isoNow(), endedAt: null, result: "running", detail: null },
      }
      await writeLoginStatus(this.options.userDataDir, file)
    }
    this.statusWrites = this.statusWrites.then(write).catch((error: unknown) => {
      console.warn(`[desktop] the login status file of File storage was not written: ${error instanceof Error ? error.message : String(error)}`)
    })
    return this.statusWrites
  }

  async status(): Promise<DriveFilesStatus> {
    let cacheBytes = 0
    try {
      cacheBytes = await this.options.cache.sizeBytes()
    } catch (error) {
      console.warn(`[desktop] the size of the file cache was not read: ${error instanceof Error ? error.message : String(error)}`)
    }
    return {
      available: this.available,
      unavailableReason: this.available ? null : (this.options.unavailableReason ?? DRIVE_ERROR_MESSAGES["not-configured"]),
      state: this.state,
      email: this.token?.email ?? null,
      protection: this.state === "logged-in" ? this.protection : null,
      machineName: this.options.machineName,
      limitBytes: UPLOAD_LIMIT_BYTES,
      cacheBytes,
      message: this.message,
    }
  }

  private emitStatus(): void {
    void this.writeStatusFile()
    if (!this.options.onStatus) return
    void this.status().then((status) => this.options.onStatus?.(status))
  }

  private requireReady(): DriveRest {
    if (!this.rest) throw new DriveFilesError("not-configured", this.options.unavailableReason ?? DRIVE_ERROR_MESSAGES["not-configured"])
    if (this.state !== "logged-in" || !this.token) throw new DriveFilesError("login-needed", "Log in to Google first: open Settings, File storage, and press Log in.")
    return this.rest
  }

  // ---------------------------------------------------------------------
  // Login and logout
  // ---------------------------------------------------------------------

  // WHY no new consent while a token works: Google keeps at most 100
  // refresh tokens for each account and client, and a new consent makes
  // a new one.
  async login(): Promise<DriveFilesStatus> {
    if (!this.options.endpoints || !this.options.client) return this.status()
    if (this.state === "logged-in" || this.state === "logging-in") return this.status()
    const abort = new AbortController()
    this.loginAbort = abort
    this.state = "logging-in"
    this.message = "Waiting for the Google login in your browser."
    this.emitStatus()
    try {
      const token = await runLoopbackLogin({
        client: this.options.client,
        endpoints: this.options.endpoints,
        openUrl: this.options.openUrl,
        fetchImpl: this.fetchImpl,
        signal: abort.signal,
        timeoutMs: this.options.loginTimeoutMs,
        now: this.now,
      })
      this.token = token
      this.state = "logged-in"
      try {
        token.email = (await this.rest?.about())?.email ?? null
      } catch (error) {
        console.warn(`[desktop] the Google account name was not read: ${userMessage(error)}`)
      }
      await saveDriveToken(this.options.userDataDir, token, this.options.cipher)
      this.protection = this.options.cipher.protection
      this.message = null
      this.loggedInAt = this.isoNow()
      this.loggedInWithApp = this.options.loginStatus?.app.executableModifiedAt ?? null
    } catch (error) {
      const previousToken = this.token
      this.state = previousToken ? "login-expired" : "logged-out"
      this.message = error instanceof DriveFilesError && error.kind === "cancelled" ? null : userMessage(error)
      if (this.message) console.error(`[desktop] the Google login failed: ${this.message}`)
    } finally {
      this.loginAbort = null
    }
    this.emitStatus()
    return this.status()
  }

  cancelLogin(): void {
    this.loginAbort?.abort()
  }

  // Deletes the token file of this machine only. Unit 26B-logout: Log out
  // sends no request to Google. WHY: a revoke at Google can end the grant
  // of the OAuth client for the account, and so the login of the other
  // machines too. The user removes the access for all machines in the
  // Google Account (https://myaccount.google.com/connections).
  // Unit 26B-fix, F5: the token object leaves the service first, and Log
  // out waits for a running refresh before the delete. The refresh saves
  // only while its token object is still the token of the service, so it
  // never writes the file again after the delete.
  async logout(): Promise<DriveFilesStatus> {
    this.cancelLogin()
    this.token = null
    this.message = null
    for (const upload of this.uploads.values()) upload.abort()
    await this.refreshing?.catch(() => undefined)
    await deleteDriveToken(this.options.userDataDir)
    this.token = null
    this.protection = null
    this.checkedFolderId = null
    this.loggedInAt = null
    this.loggedInWithApp = null
    this.state = "logged-out"
    this.emitStatus()
    return this.status()
  }

  // `AccessTokenSource`: the access token, refreshed when it ends soon.
  async getAccessToken(forceRefresh: boolean): Promise<string> {
    const token = this.token
    if (!token || !this.options.client || !this.options.endpoints) throw new DriveFilesError("login-needed", DRIVE_ERROR_MESSAGES["login-needed"])
    if (!forceRefresh && token.accessToken && token.expiresAt - EXPIRY_MARGIN_MS > this.now()) return token.accessToken
    if (!this.refreshing) {
      const client = this.options.client
      const endpoints = this.options.endpoints
      this.refreshing = (async () => {
        try {
          const fresh = await refreshAccessToken(client, endpoints, token.refreshToken, this.fetchImpl, this.now)
          // Log out, or a new login, replaced the token during the refresh.
          if (this.token !== token) throw new DriveFilesError("login-needed", DRIVE_ERROR_MESSAGES["login-needed"])
          token.accessToken = fresh.accessToken
          token.expiresAt = fresh.expiresAt
          await saveDriveToken(this.options.userDataDir, token, this.options.cipher).catch((error: unknown) => {
            console.error(`[desktop] the refreshed Google token was not saved: ${error instanceof Error ? error.message : String(error)}`)
          })
          return fresh.accessToken
        } catch (error) {
          if (error instanceof DriveFilesError && error.kind === "login-needed" && this.token === token) {
            this.state = "login-expired"
            this.message = DRIVE_ERROR_MESSAGES["login-needed"]
            this.emitStatus()
          }
          throw error
        } finally {
          this.refreshing = null
        }
      })()
    }
    return this.refreshing
  }

  // ---------------------------------------------------------------------
  // The folder
  // ---------------------------------------------------------------------

  // The id of the folder "x-editor files". One check at a time, so two
  // uploads never make two folders.
  ensureFolder(syncedFolderId: string | null): Promise<string> {
    const run = this.folderQueue.then(() => this.findOrCreateFolder(syncedFolderId))
    this.folderQueue = run.catch(() => undefined)
    return run
  }

  private async findOrCreateFolder(syncedFolderId: string | null): Promise<string> {
    const rest = this.requireReady()
    // Unit 26B-fix, F6: a new upload batch checks the folder again, so a
    // folder that the user moved to the Drive trash since the last batch
    // gets no new file.
    if (this.batchNumber !== this.checkedInBatch) this.checkedFolderId = null
    this.checkedInBatch = this.batchNumber
    if (syncedFolderId !== null && syncedFolderId === this.checkedFolderId) return syncedFolderId
    if (syncedFolderId !== null && isDriveId(syncedFolderId)) {
      try {
        const meta = await withRetry(() => rest.getFile(syncedFolderId), { sleep: this.options.sleep })
        if (!meta.trashed && meta.mimeType === FOLDER_MIME_TYPE) {
          this.checkedFolderId = meta.id
          return meta.id
        }
      } catch (error) {
        if (!(error instanceof DriveFilesError && error.kind === "not-found")) throw error
      }
    }
    const found = await withRetry(() => rest.findFolder(DRIVE_FOLDER_NAME), { sleep: this.options.sleep })
    const id = found ?? (await this.createFolderOnce(rest))
    this.checkedFolderId = id
    return id
  }

  // Unit 26B-fix, F7: two machines with no synced folder id can both find
  // no folder and both make one. Each machine lists again after its
  // create and keeps the oldest folder, so both use the same folder. The
  // new folder of this machine is empty, so it goes to the Drive trash.
  private async createFolderOnce(rest: DriveRest): Promise<string> {
    const created = await withRetry(() => rest.createFolder(DRIVE_FOLDER_NAME), { sleep: this.options.sleep })
    let oldest: string | null = created
    try {
      oldest = await withRetry(() => rest.findFolder(DRIVE_FOLDER_NAME), { sleep: this.options.sleep })
    } catch (error) {
      console.warn(`[desktop] the second search for the folder failed, so the app uses its new folder: ${userMessage(error)}`)
    }
    if (oldest === null || oldest === created) return created
    try {
      await withRetry(() => rest.setTrashed(created, true), { sleep: this.options.sleep })
    } catch (error) {
      console.warn(`[desktop] the extra empty folder ${created} did not go to the Drive trash: ${userMessage(error)}`)
    }
    return oldest
  }

  // ---------------------------------------------------------------------
  // Upload
  // ---------------------------------------------------------------------

  async upload(
    uploadId: string,
    filePath: string,
    mimeType: string,
    syncedFolderId: string | null,
    onProgress: (sent: number, total: number) => void,
  ): Promise<DriveAnswer<{ file: UploadedFileInfo; folderId: string }>> {
    const abort = new AbortController()
    if (this.uploads.size === 0 && this.now() - this.lastUploadEndedAt > UPLOAD_BATCH_GAP_MS) this.batchNumber += 1
    this.uploads.set(uploadId, abort)
    try {
      this.requireReady()
      let size: number
      try {
        const info = await stat(filePath)
        if (!info.isFile()) throw new Error("not a file")
        size = info.size
      } catch {
        throw new DriveFilesError("bad-file", DRIVE_ERROR_MESSAGES["bad-file"])
      }
      // The limit applies before any byte goes out.
      if (size > UPLOAD_LIMIT_BYTES) throw new DriveFilesError("too-large", DRIVE_ERROR_MESSAGES["too-large"])
      const name = filePath.split(/[/\\]/).pop() || "file"
      const type = mimeType.trim().length > 0 ? mimeType.trim() : "application/octet-stream"
      let folderId = await this.ensureFolder(syncedFolderId)
      let meta
      try {
        meta = await this.uploadInto(folderId, filePath, name, type, abort.signal, onProgress)
      } catch (error) {
        // The folder went to the Drive trash after the last check.
        if (!(error instanceof DriveFilesError && error.kind === "not-found")) throw error
        this.checkedFolderId = null
        folderId = await this.ensureFolder(null)
        meta = await this.uploadInto(folderId, filePath, name, type, abort.signal, onProgress)
      }
      if (meta.mimeType.startsWith("image/") && meta.size <= MAX_INLINE_IMAGE_BYTES) {
        // The image shows at once in a document, with no download.
        const source = await fileUploadSource(filePath)
        try {
          await this.options.cache.put(meta.id, await source.read(0, source.size), meta.mimeType)
        } catch (error) {
          console.warn(`[desktop] the uploaded image did not go into the file cache: ${error instanceof Error ? error.message : String(error)}`)
        } finally {
          await source.close()
        }
      }
      return { ok: true, folderId, file: { driveId: meta.id, name: meta.name, size: meta.size, mimeType: meta.mimeType, createdTime: meta.createdTime } }
    } catch (error) {
      const answer = failure(error)
      if (answer.kind !== "cancelled") console.error(`[desktop] the upload of a file failed: ${answer.message}`)
      return answer
    } finally {
      this.uploads.delete(uploadId)
      this.lastUploadEndedAt = this.now()
    }
  }

  private async uploadInto(folderId: string, filePath: string, name: string, mimeType: string, signal: AbortSignal, onProgress: (sent: number, total: number) => void) {
    const source = await fileUploadSource(filePath)
    try {
      if (source.size > UPLOAD_LIMIT_BYTES) throw new DriveFilesError("too-large", DRIVE_ERROR_MESSAGES["too-large"])
      return await resumableUpload({
        uploadUrl: this.options.endpoints?.driveUploadUrl ?? "",
        tokens: this,
        metadata: { name, mimeType, parents: [folderId] },
        source,
        fetchImpl: this.fetchImpl,
        chunkBytes: this.options.chunkBytes,
        onProgress,
        signal,
        sleep: this.options.sleep,
      })
    } finally {
      await source.close()
    }
  }

  cancelUpload(uploadId: string): void {
    this.uploads.get(uploadId)?.abort()
  }

  // ---------------------------------------------------------------------
  // Download, trash, and the image bytes
  // ---------------------------------------------------------------------

  // Saves the file in the Downloads folder with a free name, then shows it
  // in the file manager.
  async download(driveId: string, name: string): Promise<DriveAnswer<{ path: string }>> {
    try {
      const rest = this.requireReady()
      if (!isDriveId(driveId)) throw new DriveFilesError("other", "The file id is not valid.")
      const folder = this.options.downloadsDir()
      const target = await uniqueDownloadPath(folder, name, pathExists)
      const partial = `${target}.x-editor-part`
      try {
        await mkdir(folder, { recursive: true }).catch((error: unknown) => {
          throw localWriteError(folder, error)
        })
        const cached = await this.options.cache.get(driveId)
        if (cached) {
          await writeFile(partial, cached.bytes).catch((error: unknown) => {
            throw localWriteError(folder, error)
          })
        } else {
          const response = await withRetry(() => rest.download(driveId), { sleep: this.options.sleep })
          if (!response.body) throw new DriveFilesError("server", DRIVE_ERROR_MESSAGES.server)
          await pipeline(Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(partial)).catch((error: unknown) => {
            throw (error as NodeJS.ErrnoException).code ? localWriteError(folder, error) : new DriveFilesError("network", DRIVE_ERROR_MESSAGES.network)
          })
        }
        await rename(partial, target).catch((error: unknown) => {
          throw localWriteError(folder, error)
        })
      } catch (error) {
        await rm(partial, { force: true })
        throw error
      }
      this.options.revealFile?.(target)
      return { ok: true, path: target }
    } catch (error) {
      const answer = failure(error)
      console.error(`[desktop] the download of a file failed: ${answer.message}`)
      return answer
    }
  }

  // Unit 26C-1: the bytes of one file as a stream, for the download of the
  // iPad web app through the hub (`../web-app/hub-file-routes.ts`). The
  // image cache answers first, like `download` above.
  async openFile(driveId: string): Promise<FileReadAnswer> {
    try {
      const rest = this.requireReady()
      if (!isDriveId(driveId)) throw new DriveFilesError("other", "The file id is not valid.")
      const cached = await this.options.cache.get(driveId)
      if (cached) return { ok: true, mimeType: cached.mimeType, size: cached.bytes.byteLength, body: Readable.from([Buffer.from(cached.bytes)]) }
      const meta = await withRetry(() => rest.getFile(driveId), { sleep: this.options.sleep })
      const response = await withRetry(() => rest.download(driveId), { sleep: this.options.sleep })
      if (!response.body) throw new DriveFilesError("server", DRIVE_ERROR_MESSAGES.server)
      return { ok: true, mimeType: meta.mimeType, size: meta.size, body: Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>) }
    } catch (error) {
      const answer = failure(error)
      console.error(`[desktop] a file for the iPad web app did not load: ${answer.message}`)
      return answer
    }
  }

  async setTrashed(driveId: string, trashed: boolean): Promise<DriveAnswer> {
    try {
      const rest = this.requireReady()
      if (!isDriveId(driveId)) throw new DriveFilesError("other", "The file id is not valid.")
      await withRetry(() => rest.setTrashed(driveId, trashed), { sleep: this.options.sleep })
      return { ok: true }
    } catch (error) {
      const answer = failure(error)
      console.error(`[desktop] the ${trashed ? "move to" : "restore from"} the Drive trash failed: ${answer.message}`)
      return answer
    }
  }

  // The bytes of an image, from the cache or from Drive. Only an image:
  // the custom scheme of the renderer serves nothing else.
  readImage(driveId: string): Promise<ImageAnswer> {
    const running = this.imageReads.get(driveId)
    if (running) return running
    const read = this.readImageOnce(driveId).finally(() => this.imageReads.delete(driveId))
    this.imageReads.set(driveId, read)
    return read
  }

  private async readImageOnce(driveId: string): Promise<ImageAnswer> {
    try {
      if (!isDriveId(driveId)) throw new DriveFilesError("other", "The file id is not valid.")
      const cached = await this.options.cache.get(driveId)
      if (cached) return { ok: true, ...cached }
      const rest = this.requireReady()
      const meta = await withRetry(() => rest.getFile(driveId), { sleep: this.options.sleep })
      if (!meta.mimeType.startsWith("image/")) throw new DriveFilesError("other", "This Drive file is not an image.")
      if (meta.size > MAX_INLINE_IMAGE_BYTES) throw new DriveFilesError("too-large", "This image is too large to show in a document. Use Download in the Files table.")
      const response = await withRetry(() => rest.download(driveId), { sleep: this.options.sleep })
      const bytes = new Uint8Array(await response.arrayBuffer())
      await this.options.cache.put(driveId, bytes, meta.mimeType).catch((error: unknown) => {
        console.warn(`[desktop] an image did not go into the file cache: ${error instanceof Error ? error.message : String(error)}`)
      })
      return { ok: true, bytes, mimeType: meta.mimeType }
    } catch (error) {
      const answer = failure(error)
      console.warn(`[desktop] an inline image did not load: ${answer.message}`)
      return answer
    }
  }

  async clearCache(): Promise<DriveFilesStatus> {
    try {
      await this.options.cache.clear()
    } catch (error) {
      console.error(`[desktop] the file cache was not cleared: ${error instanceof Error ? error.message : String(error)}`)
    }
    return this.status()
  }
}
