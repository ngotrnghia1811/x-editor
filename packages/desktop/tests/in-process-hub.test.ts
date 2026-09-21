import { mkdtemp, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { InProcessHubController } from "../src/main/in-process-hub"

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on("error", reject)
    server.listen(0, "0.0.0.0", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port !== null ? resolve(port) : reject(new Error("could not read an ephemeral port"))))
    })
  })
}

function occupyPort(port: number): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on("error", reject)
    server.listen(port, "0.0.0.0", () => resolve(server))
  })
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => {
      probe.close(() => resolve(true))
    })
  })
}

// Section 2.1 and 2.3 of the brief (round 16): the "Act as hub" toggle
// starts a real hub in this process, through the exact class the IPC
// handler in `../src/main/index.ts` calls. Section 2.3's port-busy
// requirement, "do NOT crash... leave the toggle off," must hold here.
// Every hub this file starts uses a temporary directory and `drive:
// null`, matching Part 6 of the brief for every hub started for
// testing, and every port is either 0 (OS-assigned) or a freshly probed
// free port, never 17017.
describe("InProcessHubController", () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "x-editor-in-process-hub-test-"))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it("starts a real hub on a free port and reports its address", async () => {
    const controller = new InProcessHubController()
    const state = await controller.start({ port: 0, dataDir: tempDir })

    expect(state.enabled).toBe(true)
    expect(state.error).toBeNull()
    expect(state.address?.port).toBeGreaterThan(0)

    await controller.stop()
  })

  it("returns the same running state on a second start call, with no second hub", async () => {
    const controller = new InProcessHubController()
    const first = await controller.start({ port: 0, dataDir: tempDir })
    const second = await controller.start({ port: 0, dataDir: tempDir })

    expect(second).toEqual(first)

    await controller.stop()
  })

  it("stops cleanly and frees the port, matching Part 4 check 9 of the brief", async () => {
    const controller = new InProcessHubController()
    const state = await controller.start({ port: 0, dataDir: tempDir })
    const port = state.address?.port
    expect(port).toBeDefined()

    const stopped = await controller.stop()
    expect(stopped.enabled).toBe(false)
    expect(stopped.address).toBeNull()

    expect(await isPortFree(port as number)).toBe(true)
  })

  it("stop() before any start() is a safe no-op", async () => {
    const controller = new InProcessHubController()
    const state = await controller.stop()
    expect(state).toEqual({ enabled: false, address: null, error: null })
  })

  it("reports the port-busy message and leaves the toggle off when the port is already in use", async () => {
    const port = await getFreePort()
    const occupier = await occupyPort(port)

    try {
      const controller = new InProcessHubController()
      const state = await controller.start({ port, dataDir: tempDir })

      expect(state.enabled).toBe(false)
      expect(state.address).toBeNull()
      expect(state.error).not.toBeNull()
      expect(state.error).toContain(`Port ${port} is already in use`)

      // The IPC handler in `../src/main/index.ts` reads `getState()`
      // straight back for the `hub:get-state` channel, so this must
      // already reflect the failed start with no separate call needed.
      expect(controller.getState()).toEqual(state)
    } finally {
      await new Promise<void>((resolve) => occupier.close(() => resolve()))
    }
  })
})
