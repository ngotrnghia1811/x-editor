import { statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describeError } from "@x-editor/hub"
import { app, ipcMain, protocol, safeStorage, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron"
import {
  IPC_FILES_CANCEL_LOGIN,
  IPC_FILES_CANCEL_UPLOAD,
  IPC_FILES_CLEAR_CACHE,
  IPC_FILES_DOWNLOAD,
  IPC_FILES_GET_STATUS,
  IPC_FILES_LOGIN,
  IPC_FILES_LOGOUT,
  IPC_FILES_SET_TRASHED,
  IPC_FILES_STATUS_CHANGED,
  IPC_FILES_UPLOAD,
  IPC_FILES_UPLOAD_PROGRESS,
} from "../../shared/ipc-channels"
import { resolveAppPage } from "../create-window"
import { isSafeExternalUrl, isTrustedIpcSender, type IpcSenderFacts } from "../navigation-policy"
import { imageSchemePrivilege } from "../images/image-scheme"
import { DRIVE_FILE_SCHEME, driveIdFromSchemeUrl, placeholderSvg, schemeResponseHeaders } from "./drive-file-scheme"
import { DriveFilesService } from "./drive-files-service"
import type { DriveAnswer, DriveFilesStatus, UploadedFileInfo, UploadProgress } from "./drive-files-types"
import { isDriveId } from "./drive-rest"
import { createFileCache, FILE_CACHE_FOLDER_NAME } from "./file-cache"
import { resolveGoogleEndpoints } from "./google-endpoints"
import { resolveOAuthClient } from "./oauth-client-config"
import { PLAIN_TOKEN_CIPHER, type TokenCipher } from "./token-store"

// Unit 26B: the Electron side of the desktop Drive client: the IPC
// handlers, the custom image scheme, `safeStorage`, and the system
// browser. Everything else lives in `./drive-files-service.ts`, which has
// no `electron` import, so the tests run it under plain Node.

const UPLOAD_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/
const PROGRESS_INTERVAL_MS = 150

// Must run before `app` is ready. WHY `standard` and `secure`: an image of
// a standard, secure scheme loads in a `file://` page with no mixed-content
// block, and the Content-Security-Policy can name the scheme
// (`../create-window.ts`).
export function registerDriveFileScheme(): void {
  // WHY one call: Electron accepts one `registerSchemesAsPrivileged` call.
  // Unit 35A adds the scheme of the dropped images to the same list.
  protocol.registerSchemesAsPrivileged([
    { scheme: DRIVE_FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    imageSchemePrivilege(),
  ])
}

// `safeStorage` when it protects the token. Linux with no keyring has the
// "basic_text" back end only, which uses a fixed key. The app then keeps
// the token as plain JSON with mode 600 and says so in Settings. A test run
// with a fake Drive server never uses the Keychain of the user: it uses the
// plain cipher, or, with `X_EDITOR_TEST_SAFE_STORAGE=1`, `safeStorage` with
// the test key store that `scripts/verify-desktop.mjs` asks for
// (`--use-mock-keychain` on macOS, `--password-store=basic` on Linux).
// Unit 26B-fix, F2: the answer also names the back end, for the login
// status file.
export const TEST_SAFE_STORAGE_VARIABLE = "X_EDITOR_TEST_SAFE_STORAGE"

function safeStorageCipher(): TokenCipher {
  return {
    protection: "safe-storage",
    encrypt: (text) => safeStorage.encryptString(text),
    decrypt: (data) => safeStorage.decryptString(data),
  }
}

function storageBackend(): string {
  return process.platform === "darwin" ? "keychain" : process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : "os"
}

function pickCipher(test: boolean): { cipher: TokenCipher; backend: string | null } {
  try {
    if (test) {
      if (process.env[TEST_SAFE_STORAGE_VARIABLE] !== "1") return { cipher: PLAIN_TOKEN_CIPHER, backend: null }
      if (process.platform === "linux") safeStorage.setUsePlainTextEncryption(true)
      if (!safeStorage.isEncryptionAvailable()) return { cipher: PLAIN_TOKEN_CIPHER, backend: null }
      return { cipher: safeStorageCipher(), backend: storageBackend() }
    }
    if (!safeStorage.isEncryptionAvailable()) return { cipher: PLAIN_TOKEN_CIPHER, backend: null }
    const backend = storageBackend()
    if (process.platform === "linux" && backend === "basic_text") return { cipher: PLAIN_TOKEN_CIPHER, backend }
    return { cipher: safeStorageCipher(), backend }
  } catch (error) {
    console.warn(`[desktop] safeStorage is not available, so the Google token is protected by its file mode only: ${describeError(error)}`)
    return { cipher: PLAIN_TOKEN_CIPHER, backend: null }
  }
}

// The change time of the app: the AppImage file on Linux, the `app.asar`
// of a packaged app on macOS, else the executable. Each build writes a new
// `app.asar`, and each install copies a new AppImage, so a new install
// gives a new time.
function executableModifiedAt(): string | null {
  const file = process.env["APPIMAGE"] || (app.isPackaged ? path.join(process.resourcesPath, "app.asar") : process.execPath)
  try {
    return statSync(file).mtime.toISOString()
  } catch {
    return null
  }
}

function machineName(): string {
  return os.hostname().replace(/\.local$/i, "") || "this machine"
}

// The `.env` file at the root of the repository, for a run from the
// repository only: `dist/main/drive-files/` is five levels below the root.
function repositoryEnvPath(): string | null {
  return app.isPackaged ? null : path.resolve(__dirname, "..", "..", "..", "..", "..", ".env")
}

function svgResponse(text: string): Response {
  return new Response(placeholderSvg(text), { status: 200, headers: schemeResponseHeaders("image/svg+xml") })
}

// Unit 26B-fix, F10: the facts of the frame that sent an IPC call.
export function senderFacts(event: IpcMainInvokeEvent, window: BrowserWindow | null): IpcSenderFacts {
  const frame = event.senderFrame
  const live = window !== null && !window.isDestroyed() ? window : null
  const top = live?.webContents.mainFrame ?? null
  return {
    frameUrl: frame?.url ?? null,
    isMainWindow: live !== null && event.sender === live.webContents,
    isMainFrame: frame !== null && top !== null && frame.processId === top.processId && frame.routingId === top.routingId,
  }
}

export const REFUSED_SENDER_MESSAGE = "x-editor refused a File storage request from a frame that is not the app page."

async function createService(send: (channel: string, value: unknown) => void): Promise<DriveFilesService> {
  const userDataDir = app.getPath("userData")
  const endpointsResult = resolveGoogleEndpoints(process.env)
  const endpoints = endpointsResult.ok ? endpointsResult.endpoints : null
  const clientResult = await resolveOAuthClient({ env: process.env, userDataDir, repositoryEnvPath: repositoryEnvPath() })
  let unavailableReason: string | null = null
  if (!endpointsResult.ok) unavailableReason = endpointsResult.error
  else if (!clientResult.ok) unavailableReason = `This app has no Google OAuth client, so it cannot use Google Drive. ${clientResult.reason}`
  if (unavailableReason) console.warn(`[desktop] File storage is off: ${unavailableReason}`)
  else if (clientResult.ok) console.log(`[desktop] File storage uses the Google OAuth client from the ${clientResult.source}.`)
  if (endpoints?.test) console.log("[desktop] File storage uses a fake Drive server (test run).")

  const picked = pickCipher(endpoints?.test ?? false)
  const service = new DriveFilesService({
    userDataDir,
    downloadsDir: () => app.getPath("downloads"),
    endpoints,
    client: clientResult.ok ? clientResult.client : null,
    unavailableReason,
    cipher: picked.cipher,
    cache: createFileCache(path.join(userDataDir, FILE_CACHE_FOLDER_NAME)),
    machineName: machineName(),
    // A test run has no browser: the fake server answers the consent page
    // with a redirect, and `fetch` follows it to the loopback server.
    openUrl: endpoints?.test
      ? async (url) => {
          const response = await fetch(url)
          await response.body?.cancel()
        }
      : async (url) => {
          if (!isSafeExternalUrl(url)) throw new Error("the login address is not an https address")
          await shell.openExternal(url)
        },
    // WHY no Finder window in a test run: `pnpm verify-desktop` downloads
    // into a temporary folder, and a file manager window on the screen of
    // the user helps no check.
    revealFile: endpoints?.test ? (filePath) => console.log(`[desktop] test run: the download is at ${filePath}`) : (filePath) => shell.showItemInFolder(filePath),
    onStatus: (status) => send(IPC_FILES_STATUS_CHANGED, status),
    loginStatus: {
      app: { version: app.getVersion(), name: app.getName(), packaged: app.isPackaged, platform: process.platform, executableModifiedAt: executableModifiedAt() },
      clientSource: clientResult.ok ? clientResult.source : null,
      storageBackend: picked.backend,
    },
  })
  // Unit 26B-fix, F2: reads the token and writes the login status file. The
  // token check of the start (one authorized Drive call) then runs on its
  // own and writes the file again.
  await service.start()
  return service
}

// Must run after `app` is ready. WHY the handlers wait for one promise and
// do not wait for the service before they register: the page can ask for
// the status before the OAuth client file is read, and a channel with no
// handler rejects the call.
export function startDriveFiles(getWindow: () => BrowserWindow | null): Promise<DriveFilesService> {
  const send = (channel: string, value: unknown): void => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(channel, value)
  }
  const ready = createService(send)
  const withService = <T>(task: (service: DriveFilesService) => T | Promise<T>): Promise<T> => ready.then(task)

  protocol.handle(DRIVE_FILE_SCHEME, async (request) => {
    const id = driveIdFromSchemeUrl(request.url)
    if (id === null) return svgResponse("This image address is not valid.")
    const answer = await withService((service) => service.readImage(id))
    if (!answer.ok) {
      const text = answer.kind === "login-needed" ? "Log in to Google in Settings, File storage, to see this image." : answer.message
      return svgResponse(text)
    }
    return new Response(Buffer.from(answer.bytes), { status: 200, headers: schemeResponseHeaders(answer.mimeType) })
  })

  // Each handler answers the top frame of the main window on the app page
  // only (unit 26B-fix, F10). A refused call rejects with a fixed message.
  const appPage = resolveAppPage()
  const handle = <A extends unknown[], T>(channel: string, task: (...args: A) => T | Promise<T>): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedIpcSender(senderFacts(event, getWindow()), appPage)) {
        console.warn(`[desktop] refused ${channel} from ${event.senderFrame?.url ?? "a frame with no address"}`)
        throw new Error(REFUSED_SENDER_MESSAGE)
      }
      return task(...(args as A))
    })
  }

  handle(IPC_FILES_GET_STATUS, (): Promise<DriveFilesStatus> => withService((service) => service.status()))
  handle(IPC_FILES_LOGIN, (): Promise<DriveFilesStatus> => withService((service) => service.login()))
  handle(IPC_FILES_CANCEL_LOGIN, (): Promise<void> => withService((service) => service.cancelLogin()))
  handle(IPC_FILES_LOGOUT, (): Promise<DriveFilesStatus> => withService((service) => service.logout()))
  handle(IPC_FILES_CLEAR_CACHE, (): Promise<DriveFilesStatus> => withService((service) => service.clearCache()))

  handle(
    IPC_FILES_UPLOAD,
    async (uploadId: unknown, filePath: unknown, mimeType: unknown, folderId: unknown): Promise<DriveAnswer<{ file: UploadedFileInfo; folderId: string }>> => {
      if (typeof uploadId !== "string" || !UPLOAD_ID_PATTERN.test(uploadId)) return { ok: false, kind: "other", message: "The upload id is not valid." }
      // An empty path: the File object has no file on the disk, for example
      // an image that a web page gave to the drag.
      if (typeof filePath !== "string" || filePath.length === 0 || !path.isAbsolute(filePath)) {
        return { ok: false, kind: "bad-file", message: "The app can upload a file from the disk only. Save the file first, then drag it from the folder." }
      }
      const folder = typeof folderId === "string" && isDriveId(folderId) ? folderId : null
      const type = typeof mimeType === "string" && mimeType.length <= 200 ? mimeType : ""
      let lastSent = 0
      return withService((service) => service.upload(uploadId, filePath, type, folder, (sent, total) => {
        const now = Date.now()
        if (sent !== total && sent !== 0 && now - lastSent < PROGRESS_INTERVAL_MS) return
        lastSent = now
        const progress: UploadProgress = { uploadId, sent, total }
        send(IPC_FILES_UPLOAD_PROGRESS, progress)
      }))
    },
  )
  handle(IPC_FILES_CANCEL_UPLOAD, (uploadId: unknown): void => {
    if (typeof uploadId === "string") void withService((service) => service.cancelUpload(uploadId))
  })
  handle(IPC_FILES_DOWNLOAD, (driveId: unknown, name: unknown): Promise<DriveAnswer<{ path: string }>> => {
    if (!isDriveId(driveId)) return Promise.resolve({ ok: false, kind: "other", message: "The file id is not valid." })
    return withService((service) => service.download(driveId, typeof name === "string" ? name : driveId))
  })
  handle(IPC_FILES_SET_TRASHED, (driveId: unknown, trashed: unknown): Promise<DriveAnswer> => {
    if (!isDriveId(driveId) || typeof trashed !== "boolean") return Promise.resolve({ ok: false, kind: "other", message: "The request is not valid." })
    return withService((service) => service.setTrashed(driveId, trashed))
  })

  return ready
}
