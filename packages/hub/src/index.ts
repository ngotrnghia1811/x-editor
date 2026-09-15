import { randomUUID } from "node:crypto"
import { formatStartupBanner, listLanAddresses } from "./banner"
import { resolveDataDir } from "./data-dir"
import { startAnnouncing } from "./discovery"
import type { DriveTierCredentials } from "./drive/drive-tier-runtime"
import { startHub } from "./server"

const DEFAULT_PORT = 1234
const DEFAULT_HOST = "0.0.0.0"

function readPort(): number {
  const raw = process.env["X_EDITOR_HUB_PORT"]
  if (!raw) return DEFAULT_PORT
  const parsed = Number.parseInt(raw, 10)
  if (Number.isNaN(parsed)) {
    throw new Error(`X_EDITOR_HUB_PORT must be a number. Got: ${raw}`)
  }
  return parsed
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
  const port = readPort()
  const host = process.env["X_EDITOR_HUB_HOST"] ?? DEFAULT_HOST
  const dataDir = resolveDataDir()
  const drive = readDriveCredentials()

  const hub = await startHub({ host, port, dataDir, drive })

  console.log(formatStartupBanner(hub.port, listLanAddresses()))
  console.log(`Data directory: ${dataDir}`)

  const announcer = startAnnouncing({
    hubId: randomUUID(),
    wsPort: hub.port,
    addresses: listLanAddresses(),
  })

  let shuttingDown = false
  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`\n[hub] received ${signal}, saving rooms and closing`)
    announcer.stop()
    await hub.close()
    process.exit(0)
  }

  process.on("SIGINT", () => void shutdown("SIGINT"))
  process.on("SIGTERM", () => void shutdown("SIGTERM"))
}

void main()
