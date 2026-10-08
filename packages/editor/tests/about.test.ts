import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { aboutLines, APP_VERSION } from "../src/about/about"

describe("About x-editor (v1.0)", () => {
  it("reads the version of packages/editor/package.json, the same as the other three packages", () => {
    // Unit 30A: the four package files give the version, so a release
    // changes them only and needs no edit of this test.
    const versions = ["editor", "sync", "hub", "desktop"].map((name) => (JSON.parse(readFileSync(path.join(__dirname, "..", "..", name, "package.json"), "utf-8")) as { version: string }).version)
    expect(APP_VERSION).toBe(versions[0])
    expect(new Set(versions)).toEqual(new Set([APP_VERSION]))
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it("names the version, the hub address, and the connection state", () => {
    expect(aboutLines({ version: "1.0.0", hubUrl: "ws://192.0.2.10:17017", state: "synced" })).toEqual(["x-editor 1.0.0", "Hub: ws://192.0.2.10:17017, synced"])
    expect(aboutLines({ version: "1.0.0", hubUrl: "ws://192.0.2.10:17017", state: "connecting" })[1]).toBe("Hub: ws://192.0.2.10:17017, connecting")
  })

  it("says that no hub is set when the address is empty", () => {
    expect(aboutLines({ version: "1.0.0", hubUrl: null, state: "offline" })).toEqual(["x-editor 1.0.0", "Hub: none. Your documents stay on this machine."])
  })
})
