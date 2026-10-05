import { mkdtemp, rm } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { startHub, type Hub } from "@x-editor/hub"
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

  // Audit Major 3 (round 18): `stop()` must never throw, and it must leave
  // the controller off with the reason. The seam wraps the REAL
  // `startHub`: the first hub closes for real, then its `close()` reports
  // a failure, the way a real close that fails half-way does.
  it("stop() never throws when close() fails, reports the reason, and a later start() works", async () => {
    let firstHub: Hub | null = null
    const controller = new InProcessHubController({
      startHubForTests: async (options) => {
        const hub = await startHub(options)
        if (firstHub) return hub
        firstHub = hub
        return {
          port: hub.port,
          host: hub.host,
          loadedRooms: () => hub.loadedRooms(),
          startWebApp: (webOptions) => hub.startWebApp(webOptions),
          stopWebApp: () => hub.stopWebApp(),
          setIpadSetup: (info) => hub.setIpadSetup(info),
          async close(): Promise<void> {
            await hub.close()
            throw new Error("simulated close failure")
          },
        }
      },
    })

    const started = await controller.start({ port: 0, dataDir: tempDir })
    expect(started.enabled).toBe(true)
    const port = started.address?.port as number

    const stopped = await controller.stop()
    expect(stopped.enabled).toBe(false)
    expect(stopped.address).toBeNull()
    expect(stopped.error).toContain("simulated close failure")
    expect(controller.getState()).toEqual(stopped)
    expect(await isPortFree(port)).toBe(true)

    const restarted = await controller.start({ port: 0, dataDir: tempDir })
    expect(restarted.enabled).toBe(true)
    expect(restarted.error).toBeNull()

    const stoppedAgain = await controller.stop()
    expect(stoppedAgain).toEqual({ enabled: false, address: null, error: null })
  })

  it("runs overlapping start and stop calls one at a time, so the last call decides the state", async () => {
    const controller = new InProcessHubController()
    const first = controller.start({ port: 0, dataDir: tempDir })
    const stopped = controller.stop()
    const second = controller.start({ port: 0, dataDir: tempDir })
    const [firstState, stoppedState, secondState] = await Promise.all([first, stopped, second])

    expect(firstState.enabled).toBe(true)
    expect(stoppedState.enabled).toBe(false)
    expect(secondState.enabled).toBe(true)
    expect(controller.getState()).toEqual(secondState)
    // The `stop()` call ran after the first hub existed, so it closed that
    // hub and released its port. Two overlapping starts with no order
    // leave the first hub running with no handle.
    expect(await isPortFree(firstState.address?.port as number)).toBe(true)

    await controller.stop()
  })
})
