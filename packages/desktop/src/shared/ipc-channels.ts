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
// Unit 26A: the app menu item "Settings…" asks the page to open Settings.
// See `../main/app-menu.ts`.
export const IPC_MENU_OPEN_SETTINGS = "menu:open-settings"
