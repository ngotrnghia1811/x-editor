import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

// Part 1.3 of the brief, REQUIREMENT: "write a test that starts a real hub
// in a child process, sends SIGTERM, and asserts the process exits within
// 5 seconds. A test that only calls close() in-process does not count."
// This spawns the actual CLI entry point (`../src/index.ts`, the file
// `pnpm hub` runs), never `startHub` called directly, so the real
// `SIGTERM` listener registered in `index.ts` is what this test
// exercises.
//
// WHY `node --import tsx` and not the `tsx` command: the command runs the
// hub in a second Node process and relays each signal to it. The relay in
// `tsx` 4.23.13 (`node_modules/tsx/dist/cli.mjs`, `relaySignalToChild`)
// waits 30 ms for the child to confirm the signal, sends it, waits 30 ms
// more, and then sends SIGKILL and exits 143. Under CPU load that failed
// this test with exit code 143 before the hub flushed anything. With
// `--import`, the hub is the one process that receives the signal.

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..")
const HUB_DIR = path.join(REPO_ROOT, "packages", "hub")
const HUB_ENTRY = path.join(HUB_DIR, "src", "index.ts")
// The same command as the `start` script of `packages/hub/package.json`.
// `--import tsx` resolves `tsx` from the working directory, `HUB_DIR`.
const HUB_ARGS = ["--import", "tsx", HUB_ENTRY]
const ZOMBIE_CLIENT = path.join(import.meta.dirname, "fixtures", "zombie-client.mjs")
const EXIT_BUDGET_MS = 5000

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      probe.close(() => {
        if (port === null) {
          reject(new Error("could not read an ephemeral port from the probe server"))
          return
        }
        resolve(port)
      })
    })
  })
}

function waitForOutput(child: ChildProcessWithoutNullStreams, needle: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const timer = setTimeout(() => {
      child.stdout.off("data", onData)
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for "${needle}". Output so far:\n${buffer}`))
    }, timeoutMs)
    function onData(chunk: Buffer): void {
      buffer += chunk.toString()
      if (buffer.includes(needle)) {
        clearTimeout(timer)
        child.stdout.off("data", onData)
        resolve(buffer)
      }
    }
    child.stdout.on("data", onData)
  })
}

function waitForExit(child: ChildProcessWithoutNullStreams): Promise<number | null> {
  return new Promise((resolve) => {
    child.once("exit", (code) => resolve(code))
  })
}

describe("hub SIGTERM shutdown", () => {
  let hub: ChildProcessWithoutNullStreams | undefined
  let client: ChildProcessWithoutNullStreams | undefined
  let dataDir: string | undefined

  afterEach(async () => {
    if (client && client.pid !== undefined) {
      try {
        // A frozen (SIGSTOP'd) client cannot react to SIGKILL either
        // until it is resumed first.
        process.kill(client.pid, "SIGCONT")
      } catch {
        // Already gone. Nothing to resume.
      }
      client.kill("SIGKILL")
    }
    if (hub && hub.exitCode === null && hub.pid !== undefined) {
      hub.kill("SIGKILL")
    }
    if (dataDir) await rm(dataDir, { recursive: true, force: true })
    hub = undefined
    client = undefined
    dataDir = undefined
  })

  it(
    "exits within 5 seconds of SIGTERM with no client connected",
    async () => {
      const port = await findFreePort()
      dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-sigterm-"))

      hub = spawn(process.execPath, HUB_ARGS, {
        cwd: HUB_DIR,
        env: {
          ...process.env,
          X_EDITOR_HUB_PORT: String(port),
          X_EDITOR_HUB_DATA_DIR: dataDir,
          X_EDITOR_DRIVE: "0",
        },
      })

      await waitForOutput(hub, "x-editor hub is running", 10000)

      const exited = waitForExit(hub)
      const start = Date.now()
      hub.kill("SIGTERM")
      const code = await exited
      const elapsedMs = Date.now() - start

      expect(code).toBe(0)
      expect(elapsedMs).toBeLessThan(EXIT_BUDGET_MS)
    },
    15000
  )

  it(
    "exits within 5 seconds of SIGTERM even with an unresponsive client connected",
    async () => {
      // This is the confirmed regression case, Part 1's incident: a
      // client that goes silent mid-session, no close frame, no TCP FIN,
      // the same wire-level shape as a laptop going to sleep. A real
      // repro against the pre-fix `close()` in `../src/server.ts` held
      // the hub process alive for 30.08 seconds under this exact
      // condition, matching `ws`'s own 30 second `CLOSE_TIMEOUT` for an
      // unanswered close handshake (`ws/lib/constants.js`). This test
      // fails against that code and passes against the fix.
      const port = await findFreePort()
      dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-sigterm-zombie-"))

      hub = spawn(process.execPath, HUB_ARGS, {
        cwd: HUB_DIR,
        env: {
          ...process.env,
          X_EDITOR_HUB_PORT: String(port),
          X_EDITOR_HUB_DATA_DIR: dataDir,
          X_EDITOR_DRIVE: "0",
        },
      })

      await waitForOutput(hub, "x-editor hub is running", 10000)

      client = spawn(process.execPath, [ZOMBIE_CLIENT, String(port)])
      await waitForOutput(client, "CLIENT_CONNECTED", 5000)

      // Give the hub a moment to finish wiring the connection into its
      // room. `server.ts` awaits `getOrCreateRoom` before it adds the
      // connection to `room.connections`, so freezing the client too
      // early would freeze it before the hub even tracks it.
      await new Promise((resolve) => setTimeout(resolve, 500))

      if (client.pid === undefined) throw new Error("zombie client has no pid")
      process.kill(client.pid, "SIGSTOP")

      const exited = waitForExit(hub)
      const start = Date.now()
      hub.kill("SIGTERM")
      const code = await exited
      const elapsedMs = Date.now() - start

      expect(code).toBe(0)
      expect(elapsedMs).toBeLessThan(EXIT_BUDGET_MS)
    },
    15000
  )
})
