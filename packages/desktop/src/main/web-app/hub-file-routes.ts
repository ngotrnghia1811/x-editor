import { createWriteStream } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { DRIVE_ERROR_MESSAGES } from "../drive-files/drive-errors"
import { placeholderSvg, schemeResponseHeaders } from "../drive-files/drive-file-scheme"
import type { FileReadAnswer, ImageAnswer } from "../drive-files/drive-files-service"
import { UPLOAD_LIMIT_BYTES, type DriveAnswer, type DriveFilesStatus, type UploadedFileInfo } from "../drive-files/drive-files-types"
import { isDriveId } from "../drive-files/drive-rest"

// Unit 26C-1: the Files routes of the iPad web app on the TLS listener of
// the hub (decision 8). The iPad has no Google login. It sends each file to
// the hub, and this machine uploads it with its own Drive client
// (`../drive-files/drive-files-service.ts`): the same folder "x-editor
// files", the same limit of 100 MB. Downloads and inline images come from
// the same client and its cache. Deliberately independent of `electron`,
// so `tests/web-app.test.ts` runs the routes against the fake Drive server.
//
// The routes:
// - `GET /files/status`: the File storage state of this machine.
// - `POST /files/upload?uploadId=&name=&type=&folderId=`: the body is the
//   file. The answer is NDJSON: `{"progress":{"sent","total"}}` lines while
//   this machine uploads to Drive, then one `{"answer":...}` line. WHY one
//   streamed answer: Safari gives the progress of a response body to
//   `XMLHttpRequest`, so the iPad shows the Drive part of the upload with
//   no second request.
// - `GET /files/download/<id>?name=`: the bytes, as an attachment.
// - `GET /files/image/<id>`: the bytes of an image, or a small picture
//   with the reason.
// - Unit 27A: `POST /files/remove/<id>` moves the Drive file to the Drive
//   trash, and `POST /files/restore/<id>` moves it back (the Undo of a
//   Remove). The answer is `{"answer":...}`, the same shape as the desktop
//   bridge.
// The origin check of the hub runs before these routes: a POST from another
// origin gets 403 there (`packages/hub/src/server.ts`).

export interface HubFilesService {
  status(): Promise<DriveFilesStatus>
  upload(
    uploadId: string,
    filePath: string,
    mimeType: string,
    syncedFolderId: string | null,
    onProgress: (sent: number, total: number) => void,
  ): Promise<DriveAnswer<{ file: UploadedFileInfo; folderId: string }>>
  cancelUpload(uploadId: string): void
  readImage(driveId: string): Promise<ImageAnswer>
  openFile(driveId: string): Promise<FileReadAnswer>
  setTrashed(driveId: string, trashed: boolean): Promise<DriveAnswer>
}

export interface HubFileRoutesOptions {
  service: () => Promise<HubFilesService>
  // The folder of the temporary copy of each upload.
  tmpDir: string
  limitBytes?: number
  progressIntervalMs?: number
}

const UPLOAD_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/
const MAX_NAME_LENGTH = 200

type UploadAnswer = DriveAnswer<{ file: UploadedFileInfo; folderId: string }>

// The file name for Drive: the last part of the given name, with no path
// separator and no control character. WHY: the Drive client takes the
// name from the path of the temporary copy.
export function safeUploadName(name: string | null): string {
  const last = (name ?? "").split(/[/\\]/).pop() ?? ""
  const clean = last.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NAME_LENGTH)
  return clean === "" || clean === "." || clean === ".." ? "file" : clean
}

// `attachment` with an ASCII name and the full UTF-8 name (RFC 6266).
export function contentDisposition(name: string): string {
  const ascii = safeUploadName(name).replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safeUploadName(name))}`
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
  response.end(`${JSON.stringify(body)}\n`)
}

function sendAnswer(response: ServerResponse, status: number, answer: UploadAnswer | DriveAnswer): void {
  sendJson(response, status, { answer })
}

// Unit 27A: the picture with the reason, in place of an image that did not
// load. The service worker of the iPad never caches an answer with this
// header (`packages/hub/src/web-app/service-worker.ts`), so the real image
// shows once this machine can read it.
export const PLACEHOLDER_HEADER = "x-editor-placeholder"

function sendPlaceholder(response: ServerResponse, text: string): void {
  response.writeHead(200, { ...schemeResponseHeaders("image/svg+xml"), [PLACEHOLDER_HEADER]: "1" })
  response.end(placeholderSvg(text))
}

function statusForKind(kind: string): number {
  switch (kind) {
    case "login-needed":
    case "auth":
      return 401
    case "not-configured":
      return 503
    case "not-found":
      return 404
    case "too-large":
      return 413
    case "rate-limit":
      return 429
    default:
      return 502
  }
}

function serviceMissing(error: unknown): { ok: false; kind: "not-configured"; message: string } {
  return { ok: false, kind: "not-configured", message: `File storage of the hub did not start. ${error instanceof Error ? error.message : String(error)}` }
}

export function createHubFileRoutes(options: HubFileRoutesOptions): (request: IncomingMessage, response: ServerResponse) => boolean {
  const limit = options.limitBytes ?? UPLOAD_LIMIT_BYTES
  const interval = options.progressIntervalMs ?? 150

  async function handleStatus(response: ServerResponse): Promise<void> {
    try {
      const service = await options.service()
      sendJson(response, 200, await service.status())
    } catch (error) {
      sendJson(response, 503, { error: serviceMissing(error).message })
    }
  }

  async function handleUpload(request: IncomingMessage, response: ServerResponse, query: URLSearchParams): Promise<void> {
    const uploadId = query.get("uploadId") ?? ""
    if (!UPLOAD_ID_PATTERN.test(uploadId)) {
      sendAnswer(response, 400, { ok: false, kind: "other", message: "The upload id is not valid." })
      request.resume()
      return
    }
    const declared = Number.parseInt(String(request.headers["content-length"] ?? ""), 10)
    if (!Number.isFinite(declared) || declared < 0) {
      sendAnswer(response, 411, { ok: false, kind: "bad-file", message: "The upload has no size, so the hub did not take it." })
      request.resume()
      return
    }
    // The limit applies before any byte goes to the disk (decision 8).
    if (declared > limit) {
      sendAnswer(response, 413, { ok: false, kind: "too-large", message: DRIVE_ERROR_MESSAGES["too-large"] })
      request.resume()
      return
    }
    const name = safeUploadName(query.get("name"))
    const type = (query.get("type") ?? "").slice(0, 200)
    const folder = query.get("folderId")
    const folderId = folder && isDriveId(folder) ? folder : null

    let service: HubFilesService
    try {
      service = await options.service()
    } catch (error) {
      sendAnswer(response, 503, serviceMissing(error))
      request.resume()
      return
    }

    const folderPath = await mkdtemp(path.join(options.tmpDir, "x-editor-hub-upload-"))
    const filePath = path.join(folderPath, name)
    try {
      let received = 0
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          received += chunk.length
          if (received > limit || received > declared) callback(new Error("too-large"))
          else callback(null, chunk)
        },
      })
      try {
        await pipeline(request, counter, createWriteStream(filePath, { mode: 0o600 }))
      } catch (error) {
        if (error instanceof Error && error.message === "too-large") {
          sendAnswer(response, 413, { ok: false, kind: "too-large", message: DRIVE_ERROR_MESSAGES["too-large"] })
        } else if (!response.destroyed) {
          // The iPad stopped the upload, or the connection broke.
          sendAnswer(response, 400, { ok: false, kind: "cancelled", message: "The upload stopped before the hub had the whole file." })
        }
        return
      }
      if (received !== declared) {
        sendAnswer(response, 400, { ok: false, kind: "bad-file", message: "The hub got fewer bytes than the upload named." })
        return
      }

      response.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
      let finished = false
      // The iPad closed the request (Cancel, or the app closed): the Drive
      // upload stops too.
      response.on("close", () => {
        if (!finished) service.cancelUpload(uploadId)
      })
      let lastSent = 0
      const answer = await service.upload(uploadId, filePath, type, folderId, (sent, total) => {
        const now = Date.now()
        if (sent !== total && sent !== 0 && now - lastSent < interval) return
        lastSent = now
        if (!response.destroyed) response.write(`${JSON.stringify({ progress: { sent, total } })}\n`)
      })
      finished = true
      // The temporary copy goes before the answer, so no copy stays after
      // the iPad has its answer.
      await rm(folderPath, { recursive: true, force: true })
      if (!response.destroyed) response.end(`${JSON.stringify({ answer })}\n`)
    } finally {
      await rm(folderPath, { recursive: true, force: true })
    }
  }

  async function handleImage(response: ServerResponse, driveId: string): Promise<void> {
    let answer: ImageAnswer
    try {
      answer = await (await options.service()).readImage(driveId)
    } catch (error) {
      answer = serviceMissing(error)
    }
    if (!answer.ok) {
      const text =
        answer.kind === "login-needed"
          ? "The hub machine is not logged in to Google. Log in there in Settings, File storage."
          : answer.message
      sendPlaceholder(response, text)
      return
    }
    response.writeHead(200, { ...schemeResponseHeaders(answer.mimeType), "content-length": String(answer.bytes.byteLength) })
    response.end(Buffer.from(answer.bytes))
  }

  async function handleDownload(response: ServerResponse, driveId: string, name: string): Promise<void> {
    let answer: FileReadAnswer
    try {
      answer = await (await options.service()).openFile(driveId)
    } catch (error) {
      answer = serviceMissing(error)
    }
    if (!answer.ok) {
      sendAnswer(response, statusForKind(answer.kind), answer)
      return
    }
    // WHY `attachment` and the sandbox policy: Drive keeps any file, for
    // example an HTML page. Served inline from the origin of the web app,
    // such a page could run a script with the rights of the app.
    response.writeHead(200, {
      ...schemeResponseHeaders(answer.mimeType || "application/octet-stream"),
      "content-length": String(answer.size),
      "content-disposition": contentDisposition(name),
    })
    try {
      await pipeline(answer.body, response)
    } catch (error) {
      console.warn(`[desktop] a download for the iPad web app stopped: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async function handleTrash(response: ServerResponse, driveId: string, trashed: boolean): Promise<void> {
    let answer: DriveAnswer
    try {
      answer = await (await options.service()).setTrashed(driveId, trashed)
    } catch (error) {
      answer = serviceMissing(error)
    }
    sendAnswer(response, answer.ok ? 200 : statusForKind(answer.kind), answer)
  }

  return (request, response) => {
    const url = new URL(request.url ?? "/", "http://hub.invalid")
    const pathname = url.pathname
    if (!pathname.startsWith("/files/")) return false
    const fail = (error: unknown): void => {
      console.error(`[desktop] a Files request of the iPad web app failed: ${error instanceof Error ? error.message : String(error)}`)
      if (!response.headersSent) sendAnswer(response, 500, { ok: false, kind: "other", message: "The hub could not answer the Files request." })
      else response.destroy()
    }
    if (pathname === "/files/status" && request.method === "GET") {
      handleStatus(response).catch(fail)
      return true
    }
    if (pathname === "/files/upload" && request.method === "POST") {
      handleUpload(request, response, url.searchParams).catch(fail)
      return true
    }
    const image = /^\/files\/image\/([^/]+)$/.exec(pathname)
    if (image && request.method === "GET") {
      const id = decodeURIComponent(image[1] ?? "")
      if (!isDriveId(id)) {
        sendPlaceholder(response, "This image address is not valid.")
        return true
      }
      handleImage(response, id).catch(fail)
      return true
    }
    const download = /^\/files\/download\/([^/]+)$/.exec(pathname)
    if (download && request.method === "GET") {
      const id = decodeURIComponent(download[1] ?? "")
      if (!isDriveId(id)) {
        sendAnswer(response, 400, { ok: false, kind: "other", message: "The file id is not valid." })
        return true
      }
      handleDownload(response, id, url.searchParams.get("name") ?? id).catch(fail)
      return true
    }
    const trash = /^\/files\/(remove|restore)\/([^/]+)$/.exec(pathname)
    if (trash && request.method === "POST") {
      // The route reads no body. `resume` drains any body, so the
      // connection stays usable.
      request.resume()
      const id = decodeURIComponent(trash[2] ?? "")
      if (!isDriveId(id)) {
        sendAnswer(response, 400, { ok: false, kind: "other", message: "The file id is not valid." })
        return true
      }
      handleTrash(response, id, trash[1] === "remove").catch(fail)
      return true
    }
    sendJson(response, 404, { error: "No such Files route." })
    return true
  }
}
