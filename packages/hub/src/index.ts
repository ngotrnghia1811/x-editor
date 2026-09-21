import { randomUUID } from "node:crypto"
import { formatStartupBanner, listLanAddresses } from "./banner"
import { resolveDataDir } from "./data-dir"
import { startAnnouncing } from "./discovery"
import type { DriveTierCredentials } from "./drive/drive-tier-runtime"
import { readHubPort } from "./hub-config"
import { loadEnvFile } from "./load-env"
import { buildPortBusyMessage } from "./port-busy-message"
import { findPortHolder } from "./port-holder"
import { startHub, type Hub } from "./server"

const DEFAULT_HOST = "0.0.0.0"

function isAddrInUseError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "EADDRINUSE"
}

// Reads the two Drive credential env vars only when `X_EDITOR_DRIVE=1`.
// Every path that leaves the hub unable to reach Drive returns `null`
// after logging exactly why, so a startup mistake here degrades to
// local-only storage instead of crashing the whole hub (Part 4.4 of the
// brief, and its verification step 6).
function readDriveCredentials(): DriveTierCredentials | null {
  if (process.env["X_EDITOR_DRIVE"] !== "1") return null

  const clientId = process.env["X_EDITOR_GOOGLE_CLIENT_ID"]
  const clientSecret = process.env["X_EDITOR_GOOGLE_CLIENT_SECRET"]
  if (!clientId || !clientSecret) {
    console.error(
      "[hub] X_EDITOR_DRIVE=1 but X_EDITOR_GOOGLE_CLIENT_ID or X_EDITOR_GOOGLE_CLIENT_SECRET is not set. " +
        'Continuing with local storage only. Export both variables and run "pnpm drive-login", then restart the hub.'
    )
    return null
  }
  return { clientId, clientSecret }
}

async function main(): Promise<void> {
  loadEnvFile()
  const port = readHubPort()
  const host = process.env["X_EDITOR_HUB_HOST"] ?? DEFAULT_HOST
  const dataDir = resolveDataDir()
  const drive = readDriveCredentials()

  let hub: Hub
  try {
    hub = await startHub({ host, port, dataDir, drive })
  } catch (error) {
    if (!isAddrInUseError(error)) throw error
    // WHY this branch exists: a hub started on 2026-09-14 was still bound
    // to port 1234 five days later, on 2026-09-19, and a second,
    // Drive-enabled hub could not start. The user saw only a raw Node
    // stack trace naming the port, so they had to be told to run `lsof`
    // by hand to find the five-day-old culprit. This prints the PID, its
    // start time and command, and the exact `kill` command instead, and
    // never kills anything itself.
    const holder = findPortHolder(port)
    console.error(buildPortBusyMessage(port, holder?.pid ?? null, holder?.detail ?? null))
    process.exitCode = 1
    return
  }

  console.log(formatStartupBanner(hub.port, listLanAddresses()))
  console.log(`Data directory: ${dataDir}`)

  const announcer = startAnnouncing({
    hubId: randomUUID(),
    wsPort: hub.port,
    addresses: listLanAddresses(),
  })

  // A held handle this file never anticipated (a future dependency's own
  // keep-alive agent, for example) must not strand the port the way Part
  // 1's incident did. This backstop is independent of what `hub.close()`
  // itself releases, and it names the still-open handle types before it
  // forces the exit, so the next person sees the cause in the log
  // instead of only a late `kill -9`.
  const SHUTDOWN_GUARD_MS = 10000

  let shuttingDown = false
  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`\n[hub] received ${signal}, saving rooms and closing`)
    announcer.stop()

    const guard = setTimeout(() => {
      const stillOpen = process.getActiveResourcesInfo()
      console.error(
        `[hub] still alive ${SHUTDOWN_GUARD_MS / 1000}s after ${signal}, forcing exit. Open handles: ${stillOpen.join(", ")}`
      )
      process.exit(0)
    }, SHUTDOWN_GUARD_MS)

    await hub.close()
    clearTimeout(guard)
    process.exit(0)
  }

  process.on("SIGINT", () => void shutdown("SIGINT"))
  process.on("SIGTERM", () => void shutdown("SIGTERM"))
}

void main()
