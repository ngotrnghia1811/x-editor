import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

const DEVICE_ID_FILE_NAME = "drive-device-id.txt"

// WHY a file separate from the OAuth token: the device id names this
// hub's chunk namespace on Drive (Part 1 and Part 3.2 of the brief). It
// must survive a hub restart, so a restart does not start a second, empty
// per-device sequence count next to the one already on Drive. It carries
// no secret, so it needs no special file permission.
export async function ensureDeviceId(dataDir: string): Promise<string> {
  const filePath = path.join(dataDir, DEVICE_ID_FILE_NAME)
  if (existsSync(filePath)) {
    const existing = (await readFile(filePath, "utf8")).trim()
    if (existing.length > 0) return existing
  }
  const deviceId = randomUUID()
  await mkdir(dataDir, { recursive: true })
  await writeFile(filePath, deviceId)
  return deviceId
}
