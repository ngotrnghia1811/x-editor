// Channel names shared between the main process (`../main/index.ts`) and
// the preload script (`../preload/index.ts`), so the two never drift
// apart from a typo in a duplicated string literal.
//
// WHY the preload script does not import these constants from here: see
// `../preload/index.ts`'s own WHY comment. A sandboxed preload's
// `require` cannot load a local file, so preload keeps its own literal
// copy of every channel name below, byte-for-byte identical to the values
// here.
export const IPC_CLIPBOARD_WRITE_TEXT = "clipboard:write-text"
// Round 22: paste as plain text reads the clipboard through the main process.
export const IPC_CLIPBOARD_READ_TEXT = "clipboard:read-text"
export const IPC_DISCOVERY_LIST_HUBS = "discovery:list-hubs"
export const IPC_DISCOVERY_HUBS_CHANGED = "discovery:hubs-changed"
export const IPC_HUB_GET_STATE = "hub:get-state"
export const IPC_HUB_SET_ENABLED = "hub:set-enabled"
export const IPC_HUB_STATE_CHANGED = "hub:state-changed"
// Round 19, L1: see `../main/hub-room-delete.ts`.
export const IPC_HUB_DELETE_ROOM = "hub:delete-room"
// Unit 24B, S2: see `../main/hub-trash.ts`.
export const IPC_HUB_LIST_TRASH = "hub:list-trash"
export const IPC_HUB_RESTORE_TRASH = "hub:restore-trash"
// Unit 27B, S4: see `../main/hub-versions.ts`.
export const IPC_HUB_LIST_VERSIONS = "hub:list-versions"
export const IPC_HUB_READ_VERSION = "hub:read-version"
export const IPC_HUB_SAVE_VERSION = "hub:save-version"
// Unit 34E: the visual issue reports of the hub. See `../main/hub-visual-issues.ts`.
export const IPC_HUB_LIST_VISUAL_ISSUES = "hub:list-visual-issues"
export const IPC_HUB_SEND_VISUAL_ISSUE = "hub:send-visual-issue"
export const IPC_HUB_RESOLVE_VISUAL_ISSUE = "hub:resolve-visual-issue"
export const IPC_HUB_READ_VISUAL_ISSUE_PICTURE = "hub:read-visual-issue-picture"
// Unit 26A: the app menu item "Settings…" asks the page to open Settings.
// See `../main/app-menu.ts`.
export const IPC_MENU_OPEN_SETTINGS = "menu:open-settings"
// Unit 26B: the desktop Drive client of the Files table and the "File
// storage" section of Settings. See `../main/drive-files/drive-files-electron.ts`.
export const IPC_FILES_GET_STATUS = "files:get-status"
export const IPC_FILES_STATUS_CHANGED = "files:status-changed"
export const IPC_FILES_LOGIN = "files:login"
export const IPC_FILES_CANCEL_LOGIN = "files:cancel-login"
export const IPC_FILES_LOGOUT = "files:logout"
export const IPC_FILES_UPLOAD = "files:upload"
export const IPC_FILES_UPLOAD_PROGRESS = "files:upload-progress"
export const IPC_FILES_CANCEL_UPLOAD = "files:cancel-upload"
export const IPC_FILES_DOWNLOAD = "files:download"
export const IPC_FILES_SET_TRASHED = "files:set-trashed"
export const IPC_FILES_CLEAR_CACHE = "files:clear-cache"
// Unit 28D, D3: a Markdown file that the system asked the app to open. See
// `../main/open-file-electron.ts`.
export const IPC_OPEN_FILE_READY = "open-file:ready"
export const IPC_OPEN_FILE_OPENED = "open-file:opened"
// Unit 28D, D4: "Export as PDF". See `../main/print-electron.ts`.
export const IPC_PRINT_EXPORT_PDF = "print:export-pdf"
export const IPC_MENU_EXPORT_PDF = "menu:export-pdf"
// Unit 37A: "Export HTML". See `../main/html-export-electron.ts`.
export const IPC_EXPORT_HTML = "export:html"
// Unit 28D, D2: the spellchecker and the right-click menu. See
// `../main/spelling-electron.ts`.
export const IPC_SPELLING_GET_STATE = "spelling:get-state"
export const IPC_SPELLING_SET_ENABLED = "spelling:set-enabled"
export const IPC_SPELLING_SET_LANGUAGE = "spelling:set-language"
export const IPC_MENU_CONTEXT_COMMAND = "menu:context-command"
// Unit 34C-1: the linked folder, Settings > Folder, and Show in Finder. See
// `../main/folder-link/folder-link-electron.ts`.
export const IPC_FOLDER_GET_STATUS = "folder:get-status"
export const IPC_FOLDER_STATUS_CHANGED = "folder:status-changed"
export const IPC_FOLDER_SET_LAYOUT = "folder:set-layout"
export const IPC_FOLDER_WRITE = "folder:write"
export const IPC_FOLDER_TRASH = "folder:trash"
export const IPC_FOLDER_CHOOSE = "folder:choose"
export const IPC_FOLDER_REVEAL = "folder:reveal"
export const IPC_FOLDER_FLUSH_REQUEST = "folder:flush-request"
export const IPC_FOLDER_FLUSH_DONE = "folder:flush-done"
// Unit 34C-2: the changes of the folder that flow back into x-editor.
export const IPC_FOLDER_CHANGES_READY = "folder:changes-ready"
export const IPC_FOLDER_TAKE_CHANGES = "folder:take-changes"
export const IPC_FOLDER_CHANGE_DONE = "folder:change-done"
// Unit 38J: the full path of the .md file of a document, for the status line.
export const IPC_FOLDER_DOCUMENT_PATH = "folder:document-path"
// Unit 35A: dropped images, links to dropped files, and the View menu item
// "Show images". See `../main/images/images-electron.ts`.
export const IPC_IMAGES_IMPORT = "images:import"
export const IPC_IMAGES_USE_HUB = "images:use-hub"
export const IPC_IMAGES_SYNC_NOW = "images:sync-now"
export const IPC_IMAGES_SET_SHOWN = "images:set-shown"
// Unit 36B: the image menu. Read, copy, show, replace, and crop of a picture
// file in the sync folder. See `../main/images/picture-actions.ts`.
export const IPC_IMAGES_READ = "images:read"
export const IPC_IMAGES_COPY = "images:copy"
export const IPC_IMAGES_SHOW = "images:show"
export const IPC_IMAGES_REPLACE = "images:replace"
export const IPC_IMAGES_CROP = "images:crop"
export const IPC_MENU_TOGGLE_IMAGES = "menu:toggle-images"
export const IPC_FILE_LINK_OPEN = "file-link:open"
// Unit 35C: pictures from any folder of the sync folder. See
// `../main/images/images-electron.ts` and `../main/images/picture-sync.ts`.
export const IPC_PICTURES_SET_REFERENCES = "pictures:set-references"
export const IPC_PICTURES_DOCUMENT_FOLDER = "pictures:document-folder"
export const IPC_PICTURES_CHANGED = "pictures:changed"
// Unit 35B: the Opened section, the files that the system asked the app to
// open. See `../main/opened-link/opened-electron.ts`.
export const IPC_OPENED_LIST = "opened:list"
export const IPC_OPENED_LIST_CHANGED = "opened:list-changed"
export const IPC_OPENED_FETCH = "opened:fetch"
export const IPC_OPENED_NOTE_EXPORT = "opened:note-export"
export const IPC_OPENED_WRITE = "opened:write"
export const IPC_OPENED_REMOVE = "opened:remove"
export const IPC_OPENED_CONVERT = "opened:convert"
export const IPC_OPENED_REVEAL = "opened:reveal"
// Unit 38J: the real path of an opened file, for the status line only.
export const IPC_OPENED_PATH = "opened:path"
export const IPC_OPENED_CHANGES_READY = "opened:changes-ready"
export const IPC_OPENED_TAKE_CHANGES = "opened:take-changes"
export const IPC_OPENED_CHANGE_DONE = "opened:change-done"
export const IPC_OPENED_FLUSH_REQUEST = "opened:flush-request"
export const IPC_OPENED_FLUSH_DONE = "opened:flush-done"
// Unit 34D: the folder of the backups of opened files, for Settings, Folder.
export const IPC_OPENED_BACKUP_FOLDER = "opened:backup-folder"
export const IPC_OPENED_REVEAL_BACKUPS = "opened:reveal-backups"
