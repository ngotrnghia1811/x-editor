import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron"
import type { DiscoveredHub } from "../main/discovery-packet"
import type { DriveAnswer, DriveFilesStatus, UploadedFileInfo, UploadProgress } from "../main/drive-files/drive-files-types"
import type { HubToggleState } from "../main/in-process-hub"

// WHY these channel names are literal strings, not an import from
// `../shared/ipc-channels.ts`: a sandboxed preload script (this app sets
// `sandbox: true`) runs inside Electron's restricted preload environment,
// whose own `require` loads Electron modules and a small allow-listed
// set of Node built-ins only. A real launch proved this the hard way:
// `require("../shared/ipc-channels")` here threw "module not found" at
// preload time, silently leaving `window.xEditorHostClipboard` and
// `window.xEditorHostDiscovery` both `undefined`, with `copy-text.ts`'s
// tier 1 falling through to tier 2 with no error anywhere. These
// values must stay byte-for-byte identical to `../shared/ipc-
// channels.ts`, which the main process (never sandboxed) still imports
// normally. `import type { HubToggleState }` above is safe here, unlike
// a value import: TypeScript erases a type-only import completely, so it
// leaves no runtime `require()` call for the sandboxed preload to fail.
const IPC_CLIPBOARD_WRITE_TEXT = "clipboard:write-text"
const IPC_CLIPBOARD_READ_TEXT = "clipboard:read-text"
const IPC_DISCOVERY_LIST_HUBS = "discovery:list-hubs"
const IPC_DISCOVERY_HUBS_CHANGED = "discovery:hubs-changed"
const IPC_HUB_GET_STATE = "hub:get-state"
const IPC_HUB_SET_ENABLED = "hub:set-enabled"
const IPC_HUB_STATE_CHANGED = "hub:state-changed"
const IPC_HUB_DELETE_ROOM = "hub:delete-room"
const IPC_HUB_LIST_TRASH = "hub:list-trash"
const IPC_HUB_RESTORE_TRASH = "hub:restore-trash"
const IPC_HUB_LIST_VERSIONS = "hub:list-versions"
const IPC_HUB_READ_VERSION = "hub:read-version"
const IPC_HUB_SAVE_VERSION = "hub:save-version"
const IPC_HUB_LIST_VISUAL_ISSUES = "hub:list-visual-issues"
const IPC_HUB_SEND_VISUAL_ISSUE = "hub:send-visual-issue"
const IPC_HUB_RESOLVE_VISUAL_ISSUE = "hub:resolve-visual-issue"
const IPC_HUB_READ_VISUAL_ISSUE_PICTURE = "hub:read-visual-issue-picture"
const IPC_MENU_OPEN_SETTINGS = "menu:open-settings"
const IPC_FILES_GET_STATUS = "files:get-status"
const IPC_FILES_STATUS_CHANGED = "files:status-changed"
const IPC_FILES_LOGIN = "files:login"
const IPC_FILES_CANCEL_LOGIN = "files:cancel-login"
const IPC_FILES_LOGOUT = "files:logout"
const IPC_FILES_UPLOAD = "files:upload"
const IPC_FILES_UPLOAD_PROGRESS = "files:upload-progress"
const IPC_FILES_CANCEL_UPLOAD = "files:cancel-upload"
const IPC_FILES_DOWNLOAD = "files:download"
const IPC_FILES_SET_TRASHED = "files:set-trashed"
const IPC_FILES_CLEAR_CACHE = "files:clear-cache"
const IPC_OPEN_FILE_READY = "open-file:ready"
const IPC_OPEN_FILE_OPENED = "open-file:opened"
const IPC_PRINT_EXPORT_PDF = "print:export-pdf"
const IPC_MENU_EXPORT_PDF = "menu:export-pdf"
const IPC_EXPORT_HTML = "export:html"
const IPC_SPELLING_GET_STATE = "spelling:get-state"
const IPC_SPELLING_SET_ENABLED = "spelling:set-enabled"
const IPC_SPELLING_SET_LANGUAGE = "spelling:set-language"
const IPC_MENU_CONTEXT_COMMAND = "menu:context-command"
const IPC_FOLDER_GET_STATUS = "folder:get-status"
const IPC_FOLDER_STATUS_CHANGED = "folder:status-changed"
const IPC_FOLDER_SET_LAYOUT = "folder:set-layout"
const IPC_FOLDER_WRITE = "folder:write"
const IPC_FOLDER_TRASH = "folder:trash"
const IPC_FOLDER_CHOOSE = "folder:choose"
const IPC_FOLDER_REVEAL = "folder:reveal"
const IPC_FOLDER_FLUSH_REQUEST = "folder:flush-request"
const IPC_FOLDER_FLUSH_DONE = "folder:flush-done"
const IPC_FOLDER_CHANGES_READY = "folder:changes-ready"
const IPC_FOLDER_TAKE_CHANGES = "folder:take-changes"
const IPC_FOLDER_CHANGE_DONE = "folder:change-done"
const IPC_FOLDER_DOCUMENT_PATH = "folder:document-path"
const IPC_IMAGES_IMPORT = "images:import"
const IPC_IMAGES_USE_HUB = "images:use-hub"
const IPC_IMAGES_SYNC_NOW = "images:sync-now"
const IPC_IMAGES_SET_SHOWN = "images:set-shown"
const IPC_IMAGES_READ = "images:read"
const IPC_IMAGES_COPY = "images:copy"
const IPC_IMAGES_SHOW = "images:show"
const IPC_IMAGES_REPLACE = "images:replace"
const IPC_IMAGES_CROP = "images:crop"
const IPC_MENU_TOGGLE_IMAGES = "menu:toggle-images"
const IPC_FILE_LINK_OPEN = "file-link:open"
const IPC_PICTURES_SET_REFERENCES = "pictures:set-references"
const IPC_PICTURES_DOCUMENT_FOLDER = "pictures:document-folder"
const IPC_PICTURES_CHANGED = "pictures:changed"
const IPC_OPENED_LIST = "opened:list"
const IPC_OPENED_LIST_CHANGED = "opened:list-changed"
const IPC_OPENED_FETCH = "opened:fetch"
const IPC_OPENED_NOTE_EXPORT = "opened:note-export"
const IPC_OPENED_WRITE = "opened:write"
const IPC_OPENED_REMOVE = "opened:remove"
const IPC_OPENED_CONVERT = "opened:convert"
const IPC_OPENED_REVEAL = "opened:reveal"
const IPC_OPENED_PATH = "opened:path"
const IPC_OPENED_CHANGES_READY = "opened:changes-ready"
const IPC_OPENED_TAKE_CHANGES = "opened:take-changes"
const IPC_OPENED_CHANGE_DONE = "opened:change-done"
const IPC_OPENED_FLUSH_REQUEST = "opened:flush-request"
const IPC_OPENED_FLUSH_DONE = "opened:flush-done"
const IPC_OPENED_BACKUP_FOLDER = "opened:backup-folder"
const IPC_OPENED_REVEAL_BACKUPS = "opened:reveal-backups"

// WHY narrow, named functions only, never `ipcRenderer` itself: exposing
// `ipcRenderer` directly would let renderer code send or listen on ANY
// channel, including ones a future main-process feature adds with no
// renderer-facing contract in mind. Each function below does exactly one
// thing, and the two shapes below must match
// `packages/editor/src/clipboard/host-clipboard-bridge.ts` and
// `packages/editor/src/collab/host-discovery-bridge.ts` exactly. They are
// not imported from there because the desktop package carries no runtime
// dependency on the editor package. Keep the two shapes in sync by hand.

contextBridge.exposeInMainWorld("xEditorHostClipboard", {
  writeText: (text: string): Promise<boolean> => ipcRenderer.invoke(IPC_CLIPBOARD_WRITE_TEXT, text),
  // Round 22, paste as plain text: the plain-text part of the clipboard only.
  readText: (): Promise<string> => ipcRenderer.invoke(IPC_CLIPBOARD_READ_TEXT),
})

contextBridge.exposeInMainWorld("xEditorHostDiscovery", {
  listDiscoveredHubs: (): Promise<DiscoveredHub[]> => ipcRenderer.invoke(IPC_DISCOVERY_LIST_HUBS),
  onDiscoveredHubsChanged: (callback: (hubs: DiscoveredHub[]) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, hubs: DiscoveredHub[]): void => callback(hubs)
    ipcRenderer.on(IPC_DISCOVERY_HUBS_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_DISCOVERY_HUBS_CHANGED, listener)
    }
  },
})

// Section 2.3 of the brief (round 16): the "Act as hub" toggle, exposed
// through named functions only, the same rule the bridge above follows.
// Renderer code can never reach `ipcRenderer` itself, so it can never
// send or listen on a channel this file does not name explicitly.
contextBridge.exposeInMainWorld("xEditorHostHub", {
  getState: (): Promise<HubToggleState> => ipcRenderer.invoke(IPC_HUB_GET_STATE),
  setEnabled: (enabled: boolean): Promise<HubToggleState> => ipcRenderer.invoke(IPC_HUB_SET_ENABLED, enabled),
  onStateChanged: (callback: (state: HubToggleState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: HubToggleState): void => callback(state)
    ipcRenderer.on(IPC_HUB_STATE_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_HUB_STATE_CHANGED, listener)
    }
  },
  // Round 19, L1: asks the main process to send `DELETE /rooms/<room>` to
  // the hub. The main process checks both values first
  // (`../main/hub-room-delete.ts`), because the window's
  // Content-Security-Policy blocks a renderer `fetch` to an `http:` address.
  // Unit 24B: `metadata` holds the index fields (the title, for example)
  // that the hub keeps with the trash item.
  // Unit 25A: resolves to `{ status }`, the HTTP status of the hub, or null.
  deleteRoom: (hubUrl: string, room: string, metadata?: unknown): Promise<unknown> =>
    ipcRenderer.invoke(IPC_HUB_DELETE_ROOM, hubUrl, room, metadata),
  // Unit 24B, S2: the hub trash, through the main process for the same
  // reason as the delete (`../main/hub-trash.ts`). Each call resolves to
  // the HTTP status and the JSON body, or null.
  listTrash: (hubUrl: string): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_LIST_TRASH, hubUrl),
  restoreTrash: (hubUrl: string, id: string): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_RESTORE_TRASH, hubUrl, id),
  // Unit 27B, S4: the version history of the hub, through the main process
  // for the same reason (`../main/hub-versions.ts`). Each call resolves to
  // the HTTP status and the JSON body, or null.
  listVersions: (hubUrl: string, room: string): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_LIST_VERSIONS, hubUrl, room),
  readVersion: (hubUrl: string, room: string, id: string): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_READ_VERSION, hubUrl, room, id),
  saveVersion: (hubUrl: string, room: string): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_SAVE_VERSION, hubUrl, room),
  // Unit 34E: the visual issue reports of the hub, through the main process
  // for the same reason (`../main/hub-visual-issues.ts`). Each call resolves
  // to the HTTP status and the JSON body, or null.
  listVisualIssues: (hubUrl: string, status: string | null): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_LIST_VISUAL_ISSUES, hubUrl, status),
  sendVisualIssue: (hubUrl: string, report: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_SEND_VISUAL_ISSUE, hubUrl, report),
  resolveVisualIssue: (hubUrl: string, id: string, note: string): Promise<unknown> =>
    ipcRenderer.invoke(IPC_HUB_RESOLVE_VISUAL_ISSUE, hubUrl, id, note),
  readVisualIssuePicture: (hubUrl: string, id: string): Promise<unknown> => ipcRenderer.invoke(IPC_HUB_READ_VISUAL_ISSUE_PICTURE, hubUrl, id),
})

// Unit 26A: the app menu item "Settings…" (`../main/app-menu.ts`) opens the
// Settings dialog of the page. The shape must match
// `packages/editor/src/settings/host-menu-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostMenu", {
  onOpenSettings: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_MENU_OPEN_SETTINGS, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_MENU_OPEN_SETTINGS, listener)
    }
  },
  // Unit 28D, D2: an item of the right-click menu that the page runs (Paste
  // as plain text, or Open link on a link to a document).
  onContextCommand: (callback: (command: unknown) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, command: unknown): void => callback(command)
    ipcRenderer.on(IPC_MENU_CONTEXT_COMMAND, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_MENU_CONTEXT_COMMAND, listener)
    }
  },
})

// Unit 28D, D3: a Markdown file that the system asked the app to open
// (`../main/open-file-electron.ts`). Unit 35B: the page gets the id, the kind,
// and the name of the Opened entry, never the path and never the text. The
// listener first, then the request: the main process sends the files that
// wait as soon as the page asks. The shape must match
// `packages/editor/src/file-transfer/host-open-file-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostOpenFile", {
  onOpenFile: (callback: (message: unknown) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, message: unknown): void => callback(message)
    ipcRenderer.on(IPC_OPEN_FILE_OPENED, listener)
    void ipcRenderer.invoke(IPC_OPEN_FILE_READY)
    return (): void => {
      ipcRenderer.removeListener(IPC_OPEN_FILE_OPENED, listener)
    }
  },
})

// Unit 28D, D4: "Export as PDF" (`../main/print-electron.ts`). The shape must
// match `packages/editor/src/print/host-print-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostPrint", {
  exportPdf: (title: string): Promise<unknown> => ipcRenderer.invoke(IPC_PRINT_EXPORT_PDF, title),
  onMenuExportPdf: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_MENU_EXPORT_PDF, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_MENU_EXPORT_PDF, listener)
    }
  },
})

// Unit 37A: "Export HTML" (`../main/html-export-electron.ts`). The shape must
// match `packages/editor/src/web-view/host-html-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostHtml", {
  exportHtml: (request: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_EXPORT_HTML, request),
})

// Unit 28D, D2: the Spelling section of Settings (`../main/spelling-electron.ts`).
// The shape must match `packages/editor/src/spelling/host-spelling-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostSpelling", {
  getState: (): Promise<unknown> => ipcRenderer.invoke(IPC_SPELLING_GET_STATE),
  setEnabled: (enabled: boolean): Promise<unknown> => ipcRenderer.invoke(IPC_SPELLING_SET_ENABLED, enabled),
  setLanguage: (language: string | null): Promise<unknown> => ipcRenderer.invoke(IPC_SPELLING_SET_LANGUAGE, language),
})

// Unit 34C-1: the linked folder (`../main/folder-link/folder-link-electron.ts`).
// The page sends the document list and the Markdown text of each document.
// It never gives a path to write: the main process picks every path. The
// shape must match `packages/editor/src/folder-link/host-folder-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostFolder", {
  getStatus: (): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_GET_STATUS),
  onStatus: (callback: (status: unknown) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, status: unknown): void => callback(status)
    ipcRenderer.on(IPC_FOLDER_STATUS_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_FOLDER_STATUS_CHANGED, listener)
    }
  },
  setLayout: (layout: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_SET_LAYOUT, layout),
  write: (id: string, text: string): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_WRITE, id, text),
  trash: (ids: string[]): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_TRASH, ids),
  choose: (): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_CHOOSE),
  reveal: (target: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_REVEAL, target),
  // Unit 38J: the full path of the file of a document, for the status line.
  documentPath: (id: string): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_DOCUMENT_PATH, id),
  onFlushRequest: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_FOLDER_FLUSH_REQUEST, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_FOLDER_FLUSH_REQUEST, listener)
    }
  },
  flushDone: (): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_FLUSH_DONE),
  // Unit 34C-2: the changes of the folder. The main process reads every
  // file. The page gets only the texts and the names, and answers each
  // change with its token.
  onChangesReady: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_FOLDER_CHANGES_READY, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_FOLDER_CHANGES_READY, listener)
    }
  },
  takeChanges: (): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_TAKE_CHANGES),
  changeDone: (token: string, outcome: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_FOLDER_CHANGE_DONE, token, outcome),
})

// Unit 35B: the Opened section (`../main/opened-link/opened-electron.ts`).
// The page sends an entry id and a text. It never gives a path, and it never
// gets one. The shape must match `packages/editor/src/opened/host-opened-bridge.ts`.
contextBridge.exposeInMainWorld("xEditorHostOpened", {
  list: (): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_LIST),
  onListChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_OPENED_LIST_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_OPENED_LIST_CHANGED, listener)
    }
  },
  fetch: (id: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_FETCH, id),
  noteExport: (id: string, text: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_NOTE_EXPORT, id, text),
  write: (id: string, text: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_WRITE, id, text),
  remove: (id: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_REMOVE, id),
  convert: (openedId: string, documentId: string, text: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_CONVERT, openedId, documentId, text),
  reveal: (id: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_REVEAL, id),
  // Unit 38J: the real path of an opened file, for the status line. The list
  // still holds no path.
  path: (id: string): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_PATH, id),
  onChangesReady: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_OPENED_CHANGES_READY, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_OPENED_CHANGES_READY, listener)
    }
  },
  takeChanges: (): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_TAKE_CHANGES),
  changeDone: (token: string, outcome: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_CHANGE_DONE, token, outcome),
  onFlushRequest: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_OPENED_FLUSH_REQUEST, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_OPENED_FLUSH_REQUEST, listener)
    }
  },
  flushDone: (): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_FLUSH_DONE),
  backupFolder: (): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_BACKUP_FOLDER),
  revealBackupFolder: (): Promise<unknown> => ipcRenderer.invoke(IPC_OPENED_REVEAL_BACKUPS),
})

// Unit 26B: the desktop Drive client of the Files table and of the "File
// storage" section of Settings (`../main/drive-files/drive-files-electron.ts`).
// The shape must match `packages/editor/src/files/host-files-bridge.ts`.
//
// WHY `upload` takes a `File` and not a path: `webUtils.getPathForFile`
// reads the path of a file that the user dropped or picked. The page can
// give no path of its own, so it can upload only a file that the user
// chose. A `File` that the page made in memory has no path, and the main
// process refuses its empty path.
contextBridge.exposeInMainWorld("xEditorHostFiles", {
  getStatus: (): Promise<DriveFilesStatus> => ipcRenderer.invoke(IPC_FILES_GET_STATUS),
  onStatusChanged: (callback: (status: DriveFilesStatus) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, status: DriveFilesStatus): void => callback(status)
    ipcRenderer.on(IPC_FILES_STATUS_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_FILES_STATUS_CHANGED, listener)
    }
  },
  login: (): Promise<DriveFilesStatus> => ipcRenderer.invoke(IPC_FILES_LOGIN),
  cancelLogin: (): Promise<void> => ipcRenderer.invoke(IPC_FILES_CANCEL_LOGIN),
  logout: (): Promise<DriveFilesStatus> => ipcRenderer.invoke(IPC_FILES_LOGOUT),
  upload: (uploadId: string, file: File, folderId: string | null): Promise<DriveAnswer<{ file: UploadedFileInfo; folderId: string }>> =>
    ipcRenderer.invoke(IPC_FILES_UPLOAD, uploadId, webUtils.getPathForFile(file), file.type, folderId),
  cancelUpload: (uploadId: string): Promise<void> => ipcRenderer.invoke(IPC_FILES_CANCEL_UPLOAD, uploadId),
  onUploadProgress: (callback: (progress: UploadProgress) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, progress: UploadProgress): void => callback(progress)
    ipcRenderer.on(IPC_FILES_UPLOAD_PROGRESS, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_FILES_UPLOAD_PROGRESS, listener)
    }
  },
  download: (driveId: string, name: string): Promise<DriveAnswer<{ path: string }>> => ipcRenderer.invoke(IPC_FILES_DOWNLOAD, driveId, name),
  setTrashed: (driveId: string, trashed: boolean): Promise<DriveAnswer> => ipcRenderer.invoke(IPC_FILES_SET_TRASHED, driveId, trashed),
  clearCache: (): Promise<DriveFilesStatus> => ipcRenderer.invoke(IPC_FILES_CLEAR_CACHE),
})

// Unit 35A (Q-A 14.4, 14.5, 16.4): dropped images and links to dropped files
// (`../main/images/images-electron.ts`). The shape must match
// `packages/editor/src/images/host-images-bridge.ts`.
//
// WHY `pathForFile` takes a `File`: `webUtils.getPathForFile` reads the path
// of a file that the user dropped or picked. The page can give no path of
// its own. A `File` that the page made in memory has no path, and the call
// returns an empty text.
contextBridge.exposeInMainWorld("xEditorHostImages", {
  importImage: (name: string, bytes: ArrayBuffer): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_IMPORT, name, bytes),
  useHub: (hubUrl: string | null): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_USE_HUB, hubUrl),
  syncNow: (): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_SYNC_NOW),
  setShown: (shown: boolean): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_SET_SHOWN, shown),
  onToggleShown: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC_MENU_TOGGLE_IMAGES, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_MENU_TOGGLE_IMAGES, listener)
    }
  },
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ""
    }
  },
  openFile: (filePath: string): Promise<unknown> => ipcRenderer.invoke(IPC_FILE_LINK_OPEN, filePath),
  // Unit 36B (Q-A 24.6): the image menu. The key is a path inside the sync
  // folder. The main process checks every key and every size.
  readImage: (key: string): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_READ, key),
  copyImage: (bytes: ArrayBuffer): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_COPY, bytes),
  showImage: (key: string): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_SHOW, key),
  replaceImage: (): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_REPLACE),
  cropImage: (key: string, bytes: ArrayBuffer): Promise<unknown> => ipcRenderer.invoke(IPC_IMAGES_CROP, key, bytes),
  // Unit 35C (Q-A 19.5): the pictures that the open documents show by a path
  // inside the sync folder. The page sends the paths. The main process keeps
  // the files and the hub copies the same and tells the page when a file
  // changes.
  setPictureReferences: (keys: string[]): Promise<unknown> => ipcRenderer.invoke(IPC_PICTURES_SET_REFERENCES, keys),
  documentFolder: (documentId: string): Promise<unknown> => ipcRenderer.invoke(IPC_PICTURES_DOCUMENT_FOLDER, documentId),
  onPictureChanged: (callback: (change: unknown) => void): (() => void) => {
    const listener = (_event: unknown, change: unknown): void => callback(change)
    ipcRenderer.on(IPC_PICTURES_CHANGED, listener)
    return (): void => {
      ipcRenderer.removeListener(IPC_PICTURES_CHANGED, listener)
    }
  },
})
