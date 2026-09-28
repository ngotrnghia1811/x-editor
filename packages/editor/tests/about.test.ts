import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { aboutLines, APP_VERSION } from "../src/about/about"

describe("About x-editor (v1.0)", () => {
  it("reads the version of packages/editor/package.json", () => {
    const packageJson = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf-8")) as { version: string }
    expect(APP_VERSION).toBe(packageJson.version)
    expect(APP_VERSION).toBe("1.0.0")
  })

  it("names the version, the hub address, and the connection state", () => {
    expect(aboutLines({ version: "1.0.0", hubUrl: "ws://192.0.2.10:17017", state: "synced" })).toEqual(["x-editor 1.0.0", "Hub: ws://192.0.2.10:17017, synced"])
    expect(aboutLines({ version: "1.0.0", hubUrl: "ws://192.0.2.10:17017", state: "connecting" })[1]).toBe("Hub: ws://192.0.2.10:17017, connecting")
  })

  it("says that no hub is set when the address is empty", () => {
    expect(aboutLines({ version: "1.0.0", hubUrl: null, state: "offline" })).toEqual(["x-editor 1.0.0", "Hub: none. Your documents stay on this machine."])
  })
})
