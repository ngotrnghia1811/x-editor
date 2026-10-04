import { open } from "node:fs/promises"
import {
  backoffDelayMs,
  DEFAULT_MAX_ATTEMPTS,
  defaultSleep,
  DRIVE_ERROR_MESSAGES,
  DriveFilesError,
  errorFromFetchFailure,
  errorFromResponse,
  isRetryable,
} from "./drive-errors"
import { FILE_FIELDS, readFileMeta, type AccessTokenSource, type DriveFileMeta } from "./drive-rest"

// Unit 26B: the resumable upload of the Drive API, with `fetch`.
// Deliberately independent of `electron`. WHY not `files.create` of the
// Google library: it cannot open a resumable session, and a session is
// what lets a large upload go on after a network error.
//
// The protocol:
// 1. POST `<upload>/files?uploadType=resumable` with the metadata opens a
//    session. The `Location` header of the answer is the session address.
//    A session lasts one week.
// 2. PUT one chunk at a time to the session address, with
//    `Content-Range: bytes <first>-<last>/<total>`. Each chunk, except the
//    last, is a multiple of 256 KiB.
// 3. 308 means "go on". Its `Range: bytes=0-<n>` header names the bytes
//    that Google has. 200 or 201 ends the upload with the file metadata.
// 4. After a network error, a 5xx, or a rate limit, the uploader waits,
//    then asks the session for its state (`Content-Range: bytes */<total>`)
//    and goes on from there.
// 5. 404 or 410 means that the session is gone. The uploader opens a new
//    session one time and starts again at byte 0.

export const CHUNK_UNIT_BYTES = 256 * 1024
export const DEFAULT_CHUNK_BYTES = 16 * CHUNK_UNIT_BYTES

export interface UploadSource {
  readonly size: number
  read(offset: number, length: number): Promise<Uint8Array>
  close(): Promise<void>
}

export interface UploadMetadata {
  name: string
  mimeType: string
  parents: string[]
}

export interface ResumableUploadOptions {
  uploadUrl: string
  tokens: AccessTokenSource
  metadata: UploadMetadata
  source: UploadSource
  fetchImpl?: typeof fetch
  // A multiple of 256 KiB.
  chunkBytes?: number
  onProgress?: (sent: number, total: number) => void
  signal?: AbortSignal
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  maxAttempts?: number
}

// Reads a file from the disk, one chunk at a time, so a large file never
// sits in memory as a whole.
export async function fileUploadSource(filePath: string): Promise<UploadSource> {
  const handle = await open(filePath, "r")
  const stat = await handle.stat()
  return {
    size: stat.size,
    async read(offset, length) {
      const buffer = Buffer.alloc(length)
      let done = 0
      while (done < length) {
        const { bytesRead } = await handle.read(buffer, done, length - done, offset + done)
        if (bytesRead === 0) break
        done += bytesRead
      }
      if (done !== length) throw new DriveFilesError("bad-file", DRIVE_ERROR_MESSAGES["bad-file"])
      return new Uint8Array(buffer.buffer, buffer.byteOffset, length)
    },
    close: () => handle.close(),
  }
}

export function bytesUploadSource(bytes: Uint8Array): UploadSource {
  return {
    size: bytes.byteLength,
    read: (offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)),
    close: () => Promise.resolve(),
  }
}

// The next byte to send, read from the `Range` header of a 308 answer.
// No header means that Google has no byte yet.
export function nextOffsetFromRange(range: string | null): number {
  if (!range) return 0
  const match = /bytes=0-(\d+)/.exec(range)
  return match ? Number.parseInt(match[1] ?? "-1", 10) + 1 : 0
}

export function contentRange(offset: number, length: number, total: number): string {
  if (length === 0) return `bytes */${total}`
  return `bytes ${offset}-${offset + length - 1}/${total}`
}

class SessionGoneError extends Error {}
const SESSION_GONE = Symbol("session gone")
type ChunkResult = { done: DriveFileMeta } | { next: number }

export async function resumableUpload(options: ResumableUploadOptions): Promise<DriveFileMeta> {
  const fetchImpl = options.fetchImpl ?? fetch
  const chunkBytes = options.chunkBytes ?? DEFAULT_CHUNK_BYTES
  if (chunkBytes <= 0 || chunkBytes % CHUNK_UNIT_BYTES !== 0) throw new Error(`The chunk size ${chunkBytes} is not a multiple of 256 KiB.`)
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const sleep = options.sleep ?? ((ms: number) => defaultSleep(ms, options.signal))
  const total = options.source.size
  const signal = options.signal

  // One request with the access token. A 401 gets a new access token, one
  // time. Network failures turn into `DriveFilesError`.
  async function send(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const headers = new Headers(init.headers)
      headers.set("authorization", `Bearer ${await options.tokens.getAccessToken(attempt > 0)}`)
      let response: Response
      try {
        response = await fetchImpl(url, { ...init, headers, signal })
      } catch (error) {
        throw errorFromFetchFailure(error, signal)
      }
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel().catch(() => undefined)
        continue
      }
      return response
    }
    throw new DriveFilesError("auth", DRIVE_ERROR_MESSAGES.auth, 401)
  }

  async function openSession(): Promise<string> {
    const url = `${options.uploadUrl}/files?uploadType=resumable&fields=${FILE_FIELDS}`
    const response = await send(url, {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": options.metadata.mimeType,
        "x-upload-content-length": String(total),
      },
      body: JSON.stringify(options.metadata),
    })
    if (!response.ok) throw await errorFromResponse(response, "start the upload")
    await response.body?.cancel().catch(() => undefined)
    const location = response.headers.get("location")
    if (!location) throw new DriveFilesError("other", "Google Drive did not send the address of the upload session.")
    return location
  }

  // Sends one chunk, or asks for the state when `length` is 0 and the
  // file is not empty. Resolves the next offset, or the finished file.
  async function putChunk(session: string, offset: number, length: number): Promise<ChunkResult> {
    const body = length > 0 ? await options.source.read(offset, length) : total === 0 ? new Uint8Array(0) : null
    const response = await send(session, {
      method: "PUT",
      headers: { "content-range": total === 0 ? "bytes */0" : contentRange(offset, length, total) },
      body: body as RequestInit["body"],
    })
    if (response.status === 200 || response.status === 201) return { done: readFileMeta(await response.json()) }
    if (response.status === 308) {
      await response.body?.cancel().catch(() => undefined)
      return { next: nextOffsetFromRange(response.headers.get("range")) }
    }
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel().catch(() => undefined)
      throw new SessionGoneError()
    }
    throw await errorFromResponse(response, "upload a part of the file")
  }

  let session = await withAttempts(() => openSession())
  let reopened = false
  let offset = 0
  options.onProgress?.(0, total)
  try {
    for (;;) {
      if (signal?.aborted) throw new DriveFilesError("cancelled", DRIVE_ERROR_MESSAGES.cancelled)
      const length = Math.min(chunkBytes, total - offset)
      const result = await sendOrRecover(session, offset, length)
      if (result === SESSION_GONE) {
        if (reopened) throw new DriveFilesError("server", "The upload session of Google Drive ended two times. Try again later.")
        reopened = true
        session = await withAttempts(() => openSession())
        offset = 0
        options.onProgress?.(0, total)
        continue
      }
      if ("done" in result) {
        options.onProgress?.(total, total)
        return result.done
      }
      // WHY: a session that has every byte must end with 200 or 201. A
      // 308 after the last byte would loop for ever.
      if (length === 0 && result.next >= total) throw new DriveFilesError("server", "Google Drive has every byte of the file, but the upload did not end. Try again.")
      offset = result.next
      options.onProgress?.(offset, total)
    }
  } catch (error) {
    if (error instanceof DriveFilesError && error.kind === "cancelled") await cancelSession(session)
    throw error
  }

  // One chunk, with the retry of a retryable failure. Resolves
  // `SESSION_GONE` when the session ends, in the first request or in a
  // status question of the retry. Unit 26B-fix, F4: the retry runs in its
  // own `try`, so a 404 or a 410 during the retry also reaches the reopen.
  async function sendOrRecover(currentSession: string, at: number, length: number): Promise<ChunkResult | typeof SESSION_GONE> {
    try {
      try {
        return await putChunk(currentSession, at, length)
      } catch (error) {
        if (error instanceof SessionGoneError || !isRetryable(error)) throw error
        return await recover(currentSession, error)
      }
    } catch (error) {
      if (error instanceof SessionGoneError) return SESSION_GONE
      throw error
    }
  }

  // After a retryable failure: wait, then ask the session for its state.
  async function recover(currentSession: string, firstError: unknown): Promise<ChunkResult> {
    let lastError = firstError
    for (let attempt = 0; attempt + 1 < maxAttempts; attempt += 1) {
      await sleep(backoffDelayMs(attempt, options.random))
      try {
        return await putChunk(currentSession, 0, 0)
      } catch (error) {
        if (error instanceof SessionGoneError) throw error
        if (!isRetryable(error)) throw error
        lastError = error
      }
    }
    throw lastError
  }

  async function withAttempts<T>(task: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await task()
      } catch (error) {
        if (!isRetryable(error) || attempt + 1 >= maxAttempts) throw error
        await sleep(backoffDelayMs(attempt, options.random))
      }
    }
  }

  // Tells Google to drop the session. WHY best effort: the session ends by
  // itself after one week, so a failure here costs nothing.
  async function cancelSession(currentSession: string): Promise<void> {
    try {
      const response = await fetchImpl(currentSession, { method: "DELETE", headers: { authorization: `Bearer ${await options.tokens.getAccessToken(false)}` } })
      await response.body?.cancel().catch(() => undefined)
    } catch (error) {
      console.warn(`[desktop] the upload session was not closed after a cancel: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
