import { driveFolderUrl } from "../files/drive-links"
import { formatFileSize } from "../files/files-view-logic"
import type { DriveFilesStatus, HostFilesBridge } from "../files/host-files-bridge"
import type { SettingsSection } from "./settings-registry"

// Unit 26B: the "File storage" section of Settings. It shows the Google
// login of this machine, the Drive folder of the Files table, the limit
// for each file, and the image cache, with Log in, Log out, and Clear
// cache. Each desktop app logs in one time and keeps its token, so the
// user does not log in again when the app opens again.

export const FILE_STORAGE_SECTION_ID = "file-storage"

export interface FileStorageText {
  // One of "browser", "unavailable", "logged-out", "logging-in",
  // "logged-in", "login-expired", and in the iPad web app "hub" and
  // "hub-logged-out", for the checks.
  state: string
  summary: string
  protection: string
  showLogin: boolean
  loginLabel: string
  showCancel: boolean
  showLogout: boolean
  // Unit 26B-logout: what Log out does, shown with the Log out button.
  logoutNote: string
  showCache: boolean
}

export const LOGOUT_NOTE =
  "Log out deletes the Google login of this machine only. The other machines stay logged in. " +
  'To remove the access of x-editor on all machines, open your Google Account, then Security, then "Your connections to third-party apps and services" (https://myaccount.google.com/connections).'

// Pure, for `tests/settings-sections.test.ts`.
// Unit 26C-1: `viaHub` is true in the iPad web app. The machine that acts
// as hub holds the Google login there, so the section has no button.
export function fileStorageText(status: DriveFilesStatus | null, hasDesktop: boolean, viaHub = false): FileStorageText {
  const none = { protection: "", showLogin: false, loginLabel: "Log in", showCancel: false, showLogout: false, logoutNote: "", showCache: false }
  if (viaHub) {
    if (status === null) return { ...none, state: "loading", summary: "Reading the state of File storage from the hub." }
    if (!status.available) return { ...none, state: "unavailable", summary: status.unavailableReason ?? "File storage of the hub is not available." }
    const hub = status.hubMachineName ?? "the hub machine"
    return status.state === "logged-in"
      ? { ...none, state: "hub", summary: `Files go through ${hub}, the machine that acts as hub. It is logged in to Google${status.email ? ` as ${status.email}` : ""}.` }
      : { ...none, state: "hub-logged-out", summary: `Files go through ${hub}, the machine that acts as hub. It is not logged in to Google. On that machine, open Settings, File storage, and press Log in.` }
  }
  if (!hasDesktop) {
    return {
      ...none,
      state: "browser",
      summary: "File storage needs the x-editor desktop app. In a browser, the Files table shows the files and opens their links, but it cannot upload or download.",
    }
  }
  if (status === null) return { ...none, state: "loading", summary: "Reading the state of the Google login." }
  if (!status.available) return { ...none, state: "unavailable", summary: status.unavailableReason ?? "File storage is not available on this machine." }
  const protection =
    status.protection === "safe-storage"
      ? "The token is encrypted with the key store of the system (the Keychain on macOS, the keyring on Ubuntu)."
      : status.protection === "file-permissions"
        ? "The token file has no encryption, because this system has no key store for the app. Only the file permissions (mode 600) protect it."
        : ""
  switch (status.state) {
    case "logged-in":
      return {
        ...none,
        state: "logged-in",
        summary: status.email ? `Logged in to Google as ${status.email}.` : "Logged in to Google.",
        protection,
        showLogout: true,
        logoutNote: LOGOUT_NOTE,
        showCache: true,
      }
    case "logging-in":
      return { ...none, state: "logging-in", summary: "Waiting for the Google login in your browser. Press Allow there, then come back.", showCancel: true, showCache: true }
    case "login-expired":
      return {
        ...none,
        state: "login-expired",
        summary: "The Google login of this machine does not work any more.",
        showLogin: true,
        loginLabel: "Log in again",
        showLogout: true,
        logoutNote: LOGOUT_NOTE,
        showCache: true,
      }
    default:
      return {
        ...none,
        state: "logged-out",
        summary: "Not logged in. Log in one time on this machine to upload, download, and show images. The app keeps the login.",
        showLogin: true,
        showCache: true,
      }
  }
}

export interface FileStorageSectionOptions {
  bridge: HostFilesBridge | undefined
  folderId(): string | null
  subscribeFolder(callback: () => void): () => void
}

export function createFileStorageSection(options: FileStorageSectionOptions): SettingsSection {
  const { bridge } = options
  const root = document.createElement("div")
  root.className = "x-settings-file-storage"

  const summary = document.createElement("p")
  summary.className = "x-settings-file-storage-summary"

  const message = document.createElement("p")
  message.className = "x-settings-note x-settings-file-storage-message"
  message.setAttribute("role", "status")

  const buttons = document.createElement("div")
  buttons.className = "x-settings-row"
  const makeButton = (text: string, className: string): HTMLButtonElement => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `x-settings-button ${className}`
    button.textContent = text
    return button
  }
  const loginButton = makeButton("Log in", "x-settings-file-storage-login")
  const cancelButton = makeButton("Cancel login", "x-settings-file-storage-cancel")
  const logoutButton = makeButton("Log out", "x-settings-file-storage-logout")
  buttons.append(loginButton, cancelButton, logoutButton)

  const logoutNote = document.createElement("p")
  logoutNote.className = "x-settings-note x-settings-file-storage-logout-note"

  const folder = document.createElement("p")
  folder.className = "x-settings-file-storage-folder"
  const folderText = document.createElement("span")
  folderText.textContent = 'Folder in Google Drive: "x-editor files". '
  const folderLink = document.createElement("a")
  folderLink.className = "x-settings-file-storage-folder-link"
  folderLink.target = "_blank"
  folderLink.rel = "noopener noreferrer"
  folderLink.textContent = "Open the folder in Google Drive"
  const folderNone = document.createElement("span")
  folderNone.className = "x-settings-note"
  folderNone.textContent = "The app makes the folder at the first upload."
  folder.append(folderText, folderLink, folderNone)

  const limit = document.createElement("p")
  limit.className = "x-settings-file-storage-limit"
  limit.textContent = "Limit: 100 MB for each file. Only your own Google account can open the links."

  const protection = document.createElement("p")
  protection.className = "x-settings-note x-settings-file-storage-protection"

  const cache = document.createElement("div")
  cache.className = "x-settings-row x-settings-file-storage-cache"
  const cacheText = document.createElement("span")
  cacheText.className = "x-settings-file-storage-cache-size"
  const clearButton = makeButton("Clear cache", "x-settings-file-storage-clear")
  cache.append(cacheText, clearButton)

  root.append(summary, message, buttons, logoutNote, folder, limit, protection, cache)

  let status: DriveFilesStatus | null = null
  let busy = false

  function paint(): void {
    const text = fileStorageText(status, bridge !== undefined, bridge?.viaHub === true)
    root.dataset["state"] = text.state
    summary.textContent = text.summary
    message.textContent = status?.message ?? ""
    message.hidden = message.textContent.length === 0
    loginButton.hidden = !text.showLogin
    loginButton.textContent = text.loginLabel
    cancelButton.hidden = !text.showCancel
    logoutButton.hidden = !text.showLogout
    for (const button of [loginButton, cancelButton, logoutButton, clearButton]) button.disabled = busy
    buttons.hidden = !text.showLogin && !text.showCancel && !text.showLogout
    logoutNote.textContent = text.logoutNote
    logoutNote.hidden = text.logoutNote.length === 0
    const folderId = options.folderId()
    folderLink.hidden = folderId === null
    if (folderId !== null) folderLink.href = driveFolderUrl(folderId)
    folderNone.hidden = folderId !== null
    protection.textContent = text.protection
    protection.hidden = text.protection.length === 0
    cache.hidden = !text.showCache
    cacheText.textContent = `Image cache on this machine: ${formatFileSize(status?.cacheBytes ?? 0)}. `
    // Unit 26C-1: the folder link works on the iPad too, but the limit text
    // names the hub.
    if (bridge?.viaHub) limit.textContent = "Limit: 100 MB for each file. The hub machine uploads each file into its Google Drive."
  }

  async function run(task: () => Promise<DriveFilesStatus | void>): Promise<void> {
    if (!bridge || busy) return
    busy = true
    paint()
    try {
      const next = await task()
      if (next) status = next
    } catch (error) {
      console.error(`[x-editor] the File storage action failed: ${error instanceof Error ? error.message : String(error)}`)
      if (status) status = { ...status, message: "The app did not answer. Try again." }
    } finally {
      busy = false
      paint()
    }
  }

  async function refresh(): Promise<void> {
    if (!bridge) return
    try {
      status = await bridge.getStatus()
    } catch (error) {
      console.error(`[x-editor] the state of File storage was not read: ${error instanceof Error ? error.message : String(error)}`)
    }
    paint()
  }

  // WHY no `run` for the login: the login waits for the browser for up to
  // five minutes, and Cancel must stay usable in that time.
  loginButton.addEventListener("click", () => {
    if (!bridge) return
    status = status ? { ...status, state: "logging-in", message: null } : status
    paint()
    bridge.login().then(
      (next) => {
        status = next
        paint()
      },
      (error: unknown) => {
        console.error(`[x-editor] the Google login failed: ${error instanceof Error ? error.message : String(error)}`)
        void refresh()
      },
    )
  })
  cancelButton.addEventListener("click", () => void run(async () => bridge?.cancelLogin()))
  logoutButton.addEventListener("click", () => void run(async () => bridge?.logout()))
  clearButton.addEventListener("click", () => void run(async () => bridge?.clearCache()))

  bridge?.onStatusChanged((next) => {
    status = next
    paint()
  })
  options.subscribeFolder(paint)
  paint()
  void refresh()

  return { id: FILE_STORAGE_SECTION_ID, label: "File storage", render: () => root, onShow: () => void refresh() }
}
