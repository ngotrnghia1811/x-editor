import { describeError, IMAGE_BYTE_LIMIT, isImageFileName } from "@x-editor/hub"
import { hubHttpOrigin } from "../hub-room-delete"

// Unit 35A (Q-A 14.4): the desktop app lists, reads, and writes the image
// copies of the hub from the MAIN process, for the same reason as the trash
// (`../hub-trash.ts`): the window's Content-Security-Policy blocks a
// renderer `fetch` to the hub's `http:` address. Node's `fetch` sends no
// `Origin` header, which the hub allows. Deliberately independent of
// `electron`, so `tests/hub-images.test.ts` runs it against a real hub.

const LIST_TIMEOUT_MS = 10_000
const READ_TIMEOUT_MS = 20_000
const WRITE_TIMEOUT_MS = 30_000

export interface HubImageName {
  name: string
  bytes: number
}

// The `http:` origin of a hub address, or null when the address is not a
// hub address (a `ws:` or `wss:` address with no login part).
export function hubImagesOrigin(hubUrl: unknown): string | null {
  return hubHttpOrigin(hubUrl)
}

function imageUrl(origin: string, name: string): string {
  return `${origin}/images/${encodeURIComponent(name)}`
}

// Null when the hub cannot be reached or answers a status other than 200.
export async function listHubImages(origin: string): Promise<HubImageName[] | null> {
  try {
    const response = await fetch(`${origin}/images`, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })
    if (response.status !== 200) return null
    const body = (await response.json()) as { images?: unknown }
    if (!Array.isArray(body.images)) return null
    const names: HubImageName[] = []
    for (const item of body.images as unknown[]) {
      const record = item as { name?: unknown; bytes?: unknown }
      if (typeof record?.name === "string" && isImageFileName(record.name) && typeof record.bytes === "number") {
        names.push({ name: record.name, bytes: record.bytes })
      }
    }
    return names
  } catch (error) {
    console.warn(`[desktop] the hub image list failed: ${describeError(error)}`)
    return null
  }
}

export async function readHubImage(origin: string, name: string): Promise<Buffer | null> {
  if (!isImageFileName(name)) return null
  try {
    const response = await fetch(imageUrl(origin, name), { signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
    if (response.status !== 200) return null
    const bytes = Buffer.from(await response.arrayBuffer())
    // The hub never stores an image over its limit, so a larger answer comes
    // from a hub that is not ours.
    return bytes.length > IMAGE_BYTE_LIMIT ? null : bytes
  } catch (error) {
    console.warn(`[desktop] a hub image read failed: ${describeError(error)}`)
    return null
  }
}

export type HubWriteResult = "created" | "same" | "clash" | "too-large" | "failed"

export async function writeHubImage(origin: string, name: string, bytes: Buffer): Promise<HubWriteResult> {
  if (!isImageFileName(name)) return "failed"
  try {
    const response = await fetch(imageUrl(origin, name), {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    })
    if (response.status === 201) return "created"
    if (response.status === 200) return "same"
    if (response.status === 409) return "clash"
    if (response.status === 413) return "too-large"
    return "failed"
  } catch (error) {
    console.warn(`[desktop] a hub image write failed: ${describeError(error)}`)
    return "failed"
  }
}
