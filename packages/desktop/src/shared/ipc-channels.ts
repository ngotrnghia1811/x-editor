// Channel names shared between the main process (`../main/index.ts`) and
// the preload script (`../preload/index.ts`), so the two never drift
// apart from a typo in a duplicated string literal.
export const IPC_CLIPBOARD_WRITE_TEXT = "clipboard:write-text"
export const IPC_DISCOVERY_LIST_HUBS = "discovery:list-hubs"
export const IPC_DISCOVERY_HUBS_CHANGED = "discovery:hubs-changed"
