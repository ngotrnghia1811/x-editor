import { describeError, IMAGE_BYTE_LIMIT, isPictureKey, pictureKeyToUrlPath } from "@x-editor/hub"

// Unit 35C (Q-A 19.5): the desktop app lists, reads, and writes the picture
// copies of the hub from the MAIN process, for the same reason as the images
// (`./hub-images.ts`): the window's Content-Security-Policy blocks a renderer
// `fetch` to the hub. Node's `fetch` sends no `Origin` header, which the hub
// allows. Deliberately independent of `electron`.

const LIST_TIMEOUT_MS = 10_000
const READ_TIMEOUT_MS = 20_000
const WRITE_TIMEOUT_MS = 30_000

export interface HubPicture {
  sha256: string
  bytes: number
}

function pictureUrl(origin: string, key: string): string {
  return `${origin}/pictures/${pictureKeyToUrlPath(key)}`
}

// The pictures of the hub by path, or null when the hub cannot be reached or
// answers a status other than 200.
export async function listHubPictures(origin: string): Promise<Map<string, HubPicture> | null> {
  try {
    const response = await fetch(`${origin}/pictures`, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })
    if (response.status !== 200) return null
    const body = (await response.json()) as { pictures?: unknown }
    if (!Array.isArray(body.pictures)) return null
    const found = new Map<string, HubPicture>()
    for (const item of body.pictures as unknown[]) {
      const record = item as { path?: unknown; sha256?: unknown; bytes?: unknown }
      if (typeof record?.path === "string" && isPictureKey(record.path) && typeof record.sha256 === "string" && /^[0-9a-f]{64}$/.test(record.sha256) && typeof record.bytes === "number") {
        found.set(record.path, { sha256: record.sha256, bytes: record.bytes })
      }
    }
    return found
  } catch (error) {
    console.warn(`[desktop] the hub picture list failed: ${describeError(error)}`)
    return null
  }
}

export async function readHubPicture(origin: string, key: string): Promise<{ bytes: Buffer; sha256: string } | null> {
  if (!isPictureKey(key)) return null
  try {
    const response = await fetch(pictureUrl(origin, key), { signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
    if (response.status !== 200) return null
    const bytes = Buffer.from(await response.arrayBuffer())
    // The hub never stores a picture over its limit, so a larger answer comes
    // from a hub that is not ours.
    if (bytes.length > IMAGE_BYTE_LIMIT) return null
    return { bytes, sha256: response.headers.get("x-picture-sha256") ?? "" }
  } catch (error) {
    console.warn(`[desktop] a hub picture read failed: ${describeError(error)}`)
    return null
  }
}

export type HubPictureWrite = "created" | "same" | "replaced" | "too-large" | "failed"

export async function writeHubPicture(origin: string, key: string, bytes: Buffer): Promise<HubPictureWrite> {
  if (!isPictureKey(key)) return "failed"
  try {
    const response = await fetch(pictureUrl(origin, key), {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    })
    if (response.status === 413) return "too-large"
    if (response.status !== 200 && response.status !== 201) return "failed"
    if (response.status === 201) return "created"
    const body = (await response.json().catch(() => ({}))) as { replaced?: unknown }
    return body.replaced === true ? "replaced" : "same"
  } catch (error) {
    console.warn(`[desktop] a hub picture write failed: ${describeError(error)}`)
    return "failed"
  }
}
