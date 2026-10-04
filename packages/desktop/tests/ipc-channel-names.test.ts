import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// The sandboxed preload script cannot import `src/shared/ipc-channels.ts`
// (see the WHY comment in `src/preload/index.ts`), so it keeps its own
// copy of every channel name. Round 22 added a channel, so this test reads
// both files and makes sure that the two copies stay the same.
function readChannels(relativePath: string, prefix: string): Record<string, string> {
  const text = readFileSync(path.resolve(__dirname, "..", relativePath), "utf-8")
  const pattern = new RegExp(`^${prefix}const (IPC_[A-Z_]+) = "([^"]+)"`, "gm")
  return Object.fromEntries([...text.matchAll(pattern)].map((match) => [match[1] ?? "", match[2] ?? ""]))
}

describe("IPC channel names", () => {
  it("are the same in the preload script and in src/shared/ipc-channels.ts", () => {
    const shared = readChannels("src/shared/ipc-channels.ts", "export ")
    const preload = readChannels("src/preload/index.ts", "")
    expect(Object.keys(shared).length).toBeGreaterThanOrEqual(8)
    expect(preload).toEqual(shared)
  })

  it("include the unit 26A channel of the Settings… menu item", () => {
    expect(readChannels("src/shared/ipc-channels.ts", "export ")["IPC_MENU_OPEN_SETTINGS"]).toBe("menu:open-settings")
  })

  it("include the unit 26B channels of the Files table", () => {
    const shared = readChannels("src/shared/ipc-channels.ts", "export ")
    const files = Object.entries(shared).filter(([name]) => name.startsWith("IPC_FILES_"))
    expect(files).toHaveLength(11)
    for (const [, value] of files) expect(value).toMatch(/^files:[a-z-]+$/)
  })

  it("include the round 22 clipboard read channel", () => {
    expect(readChannels("src/shared/ipc-channels.ts", "export ")["IPC_CLIPBOARD_READ_TEXT"]).toBe("clipboard:read-text")
  })
})
