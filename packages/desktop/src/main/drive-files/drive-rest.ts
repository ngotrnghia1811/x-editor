import { DriveFilesError, errorFromFetchFailure, errorFromResponse } from "./drive-errors"
import type { GoogleEndpoints } from "./google-endpoints"

// Unit 26B: the Drive REST calls of the desktop Drive client, with
// `fetch`. Deliberately independent of `electron`. Every call goes through
// `request`, which adds the access token and gets a new access token one
// time after a 401. The retry of a rate limit or a server error is the job
// of the caller (`withRetry` of `./drive-errors.ts`).

export const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder"
export const FILE_FIELDS = "id,name,mimeType,size,createdTime,trashed"

export interface DriveFileMeta {
  id: string
  name: string
  mimeType: string
  size: number
  // Milliseconds since 1970.
  createdTime: number
  trashed: boolean
}

export interface AccessTokenSource {
  // `forceRefresh` asks for a new access token after a 401.
  getAccessToken(forceRefresh: boolean): Promise<string>
}

// A Drive file id: letters, digits, `-`, and `_`. WHY a check: the id goes
// into a URL path, and the renderer sends it.
const DRIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/

export function isDriveId(value: unknown): value is string {
  return typeof value === "string" && DRIVE_ID_PATTERN.test(value)
}

export function readFileMeta(value: unknown): DriveFileMeta {
  const record = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>
  const id = record["id"]
  if (typeof id !== "string") throw new DriveFilesError("other", "Google Drive sent a file with no id.")
  const size = typeof record["size"] === "string" ? Number.parseInt(record["size"], 10) : typeof record["size"] === "number" ? record["size"] : 0
  const created = typeof record["createdTime"] === "string" ? Date.parse(record["createdTime"]) : Number.NaN
  return {
    id,
    name: typeof record["name"] === "string" ? record["name"] : id,
    mimeType: typeof record["mimeType"] === "string" ? record["mimeType"] : "application/octet-stream",
    size: Number.isFinite(size) ? size : 0,
    createdTime: Number.isFinite(created) ? created : Date.now(),
    trashed: record["trashed"] === true,
  }
}

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")
}

export class DriveRest {
  constructor(
    private readonly endpoints: GoogleEndpoints,
    private readonly tokens: AccessTokenSource,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  // Sends one request with the access token. After a 401, it gets a new
  // access token and sends the request one more time. Resolves the answer
  // only when it is `ok`.
  async request(url: string, init: RequestInit, what: string): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const accessToken = await this.tokens.getAccessToken(attempt > 0)
      const headers = new Headers(init.headers)
      headers.set("authorization", `Bearer ${accessToken}`)
      let response: Response
      try {
        response = await this.fetchImpl(url, { ...init, headers })
      } catch (error) {
        throw errorFromFetchFailure(error, init.signal ?? undefined)
      }
      if (response.ok) return response
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel().catch(() => undefined)
        continue
      }
      throw await errorFromResponse(response, what)
    }
    throw new DriveFilesError("auth", "Google did not accept the access token.", 401)
  }

  async about(): Promise<{ email: string | null }> {
    const response = await this.request(`${this.endpoints.driveApiUrl}/about?fields=user(emailAddress)`, { method: "GET" }, "read the account")
    const body = (await response.json()) as { user?: { emailAddress?: unknown } }
    return { email: typeof body.user?.emailAddress === "string" ? body.user.emailAddress : null }
  }

  async getFile(id: string, signal?: AbortSignal): Promise<DriveFileMeta> {
    const response = await this.request(`${this.endpoints.driveApiUrl}/files/${encodeURIComponent(id)}?fields=${FILE_FIELDS}`, { method: "GET", signal }, "read the file")
    return readFileMeta(await response.json())
  }

  // The id of a folder with this name that the app created, or null.
  // `drive.file` shows only the files of this Cloud project, so a folder
  // of the same name that the user made by hand does not count.
  async findFolder(name: string): Promise<string | null> {
    const query = `name = '${escapeQueryValue(name)}' and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false`
    const url = `${this.endpoints.driveApiUrl}/files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent("files(id,createdTime)")}&orderBy=createdTime&pageSize=10&spaces=drive`
    const response = await this.request(url, { method: "GET" }, "find the folder")
    const body = (await response.json()) as { files?: Array<{ id?: unknown; createdTime?: unknown }> }
    // The oldest folder first, then the smaller id, so two machines that
    // see the same folders pick the same one (unit 26B-fix, F7).
    const folders = (body.files ?? [])
      .filter((file): file is { id: string; createdTime?: unknown } => typeof file.id === "string")
      .map((file) => ({ id: file.id, created: typeof file.createdTime === "string" ? Date.parse(file.createdTime) : Number.NaN }))
      .map((file) => ({ id: file.id, created: Number.isFinite(file.created) ? file.created : Number.POSITIVE_INFINITY }))
      .sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    return folders[0]?.id ?? null
  }

  async createFolder(name: string): Promise<string> {
    const response = await this.request(
      `${this.endpoints.driveApiUrl}/files?fields=id`,
      { method: "POST", headers: { "content-type": "application/json; charset=UTF-8" }, body: JSON.stringify({ name, mimeType: FOLDER_MIME_TYPE }) },
      "create the folder",
    )
    return readFileMeta(await response.json()).id
  }

  // Moves a file to the Drive trash, or back out of it.
  async setTrashed(id: string, trashed: boolean): Promise<void> {
    const response = await this.request(
      `${this.endpoints.driveApiUrl}/files/${encodeURIComponent(id)}?fields=id`,
      { method: "PATCH", headers: { "content-type": "application/json; charset=UTF-8" }, body: JSON.stringify({ trashed }) },
      trashed ? "move the file to the trash" : "restore the file from the trash",
    )
    await response.body?.cancel().catch(() => undefined)
  }

  // A permanent delete. Only `scripts/verify-drive-files.mjs` uses it, to
  // remove its test files. The app moves a file to the Drive trash only.
  async deleteForever(id: string): Promise<void> {
    const response = await this.request(`${this.endpoints.driveApiUrl}/files/${encodeURIComponent(id)}`, { method: "DELETE" }, "delete the file")
    await response.body?.cancel().catch(() => undefined)
  }

  // The bytes of a file, as an answer with a body stream.
  download(id: string, signal?: AbortSignal): Promise<Response> {
    return this.request(`${this.endpoints.driveApiUrl}/files/${encodeURIComponent(id)}?alt=media`, { method: "GET", signal }, "download the file")
  }
}
