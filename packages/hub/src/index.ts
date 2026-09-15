import { randomUUID } from "node:crypto"
import path from "node:path"
import { formatStartupBanner, listLanAddresses } from "./banner"
import { startAnnouncing } from "./discovery"
import { startHub } from "./server"

const DEFAULT_PORT = 1234
const DEFAULT_HOST = "0.0.0.0"

// Three levels up from `packages/hub/src` is the repository root, so the
// default data directory lands at `<repo-root>/.x-editor-data` regardless
// of the working directory `pnpm hub` was launched from.
const DEFAULT_DATA_DIR = path.resolve(import.meta.dirname, "..", "..", "..", ".x-editor-data")

function readPort(): number {
  const raw = process.env["X_EDITOR_HUB_PORT"]
  if (!raw) return DEFAULT_PORT
  const parsed = Number.parseInt(raw, 10)
  if (Number.isNaN(parsed)) {
    throw new Error(`X_EDITOR_HUB_PORT must be a number. Got: ${raw}`)
  }
  return parsed
}

async function main(): Promise<void> {
  const port = readPort()
  const host = process.env["X_EDITOR_HUB_HOST"] ?? DEFAULT_HOST
  const dataDir = process.env["X_EDITOR_HUB_DATA_DIR"] ?? DEFAULT_DATA_DIR

  const hub = await startHub({ host, port, dataDir })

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
