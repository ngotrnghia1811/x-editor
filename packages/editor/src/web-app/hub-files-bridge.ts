import {
  HUB_LOGIN_MESSAGE,
  HUB_UNREACHABLE_MESSAGE,
  UPLOAD_LIMIT_BYTES,
  type DriveAnswer,
  type DriveErrorKind,
  type DriveFilesStatus,
  type HostFilesBridge,
  type UploadedFileInfo,
  type UploadProgress,
} from "../files/host-files-bridge"

// Unit 26C-1: the Files bridge of the iPad web app (decision 8). The iPad
// has no Google login. Each request goes to the hub of the page, and the
// machine that acts as hub runs it with its own Drive client
// (`packages/desktop/src/main/web-app/hub-file-routes.ts`):
// - upload: the file goes to the hub with `XMLHttpRequest`, because
//   `fetch` gives no upload progress in Safari. The hub answers with NDJSON
//   lines: the progress of its own Drive upload, then the result.
// - download: the bytes come from the hub, and a link with `download`
//   saves them.
// - images: `/files/image/<id>` of the hub.
// - Unit 27A, Remove and its Undo: `POST /files/remove/<id>` and
//   `POST /files/restore/<id>` of the hub move the file to the Drive trash
//   and back.
// - Log in and Log out stay on the desktop app.
// The pure parts (`readUploadLines`, `combinedProgress`, the status) have
// unit tests in `tests/web-app.test.ts`.

type UploadAnswer = DriveAnswer<{ file: UploadedFileInfo; folderId: string }>

const DRIVE_ERROR_KINDS: ReadonlySet<string> = new Set([
  "not-configured",
  "login-needed",
  "auth",
  "quota",
  "rate-limit",
  "server",
  "not-found",
  "network",
  "cancelled",
  "too-large",
  "bad-file",
  "other",
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

// An answer of the hub in the shape of the desktop bridge, or a failure.
export function readDriveAnswer<T extends object>(value: unknown): DriveAnswer<T> {
  if (!isRecord(value)) return { ok: false, kind: "other", message: "The hub gave an answer that the app cannot read." }
  if (value["ok"] === true) return value as DriveAnswer<T>
  const kind = typeof value["kind"] === "string" && DRIVE_ERROR_KINDS.has(value["kind"]) ? (value["kind"] as DriveErrorKind) : "other"
  const message = typeof value["message"] === "string" ? value["message"] : "The hub could not do this."
  return { ok: false, kind, message: kind === "login-needed" || kind === "auth" ? HUB_LOGIN_MESSAGE : message }
}

export interface UploadLines {
  // The last progress line, or null.
  progress: { sent: number; total: number } | null
  // The result line, or null while the upload runs.
  answer: unknown
  // The length of the text that the lines used. The next call starts here.
  offset: number
}

// Reads the complete NDJSON lines of the upload answer from `offset` on.
export function readUploadLines(text: string, offset: number): UploadLines {
  let progress: UploadLines["progress"] = null
  let answer: unknown = null
  let position = offset
  for (;;) {
    const end = text.indexOf("\n", position)
    if (end < 0) break
    const line = text.slice(position, end).trim()
    position = end + 1
    if (line.length === 0) continue
    try {
      const value = JSON.parse(line) as unknown
      if (isRecord(value) && isRecord(value["progress"])) {
        const sent = Number(value["progress"]["sent"])
        const total = Number(value["progress"]["total"])
        if (Number.isFinite(sent) && Number.isFinite(total)) progress = { sent, total }
      } else if (isRecord(value) && "answer" in value) {
        answer = value["answer"]
      }
    } catch {
      // A broken line counts as no line.
    }
  }
  return { progress, answer, offset: position }
}

// One progress value for the two parts of the upload: the bytes to the hub,
// then the bytes from the hub to Drive. Each part is one half of the bar.
export function combinedProgress(toHub: number, toDrive: number, total: number): number {
  if (total <= 0) return 0
  const clamp = (value: number): number => Math.max(0, Math.min(total, value))
  return Math.floor((clamp(toHub) + clamp(toDrive)) / 2)
}

// The status of the hub machine, as the status of this page.
export function hubStatusForPage(value: unknown, machineName: string): DriveFilesStatus {
  if (!isRecord(value) || typeof value["state"] !== "string") return unreachableStatus(machineName)
  const status = value as unknown as DriveFilesStatus
  return {
    available: status.available === true,
    unavailableReason: typeof status.unavailableReason === "string" ? status.unavailableReason : null,
    state: status.state,
    email: typeof status.email === "string" ? status.email : null,
    protection: null,
    machineName,
    hubMachineName: typeof status.machineName === "string" ? status.machineName : "the hub machine",
    limitBytes: typeof status.limitBytes === "number" && status.limitBytes > 0 ? status.limitBytes : UPLOAD_LIMIT_BYTES,
    cacheBytes: 0,
    message: null,
  }
}

export function unreachableStatus(machineName: string): DriveFilesStatus {
  return {
    available: false,
    unavailableReason: HUB_UNREACHABLE_MESSAGE,
    state: "logged-out",
    email: null,
    protection: null,
    machineName,
    limitBytes: UPLOAD_LIMIT_BYTES,
    cacheBytes: 0,
    message: null,
  }
}

export interface HubFilesBridgeOptions {
  origin: string
  machineName: string
}

export function createHubFilesBridge(options: HubFilesBridgeOptions): HostFilesBridge {
  const { origin, machineName } = options
  const progressListeners = new Set<(progress: UploadProgress) => void>()
  const uploads = new Map<string, XMLHttpRequest>()

  async function getStatus(): Promise<DriveFilesStatus> {
    try {
      const response = await fetch(`${origin}/files/status`, { cache: "no-store" })
      if (!response.ok) return unreachableStatus(machineName)
      return hubStatusForPage(await response.json(), machineName)
    } catch {
      return unreachableStatus(machineName)
    }
  }

  function upload(uploadId: string, file: File, folderId: string | null): Promise<UploadAnswer> {
    return new Promise((resolve) => {
      const params = new URLSearchParams({ uploadId, name: file.name, type: file.type })
      if (folderId) params.set("folderId", folderId)
      const request = new XMLHttpRequest()
      uploads.set(uploadId, request)
      let toHub = 0
      let toDrive = 0
      let offset = 0
      let answer: unknown = null
      const emit = (): void => {
        const progress = { uploadId, sent: combinedProgress(toHub, toDrive, file.size), total: file.size }
        for (const listener of progressListeners) listener(progress)
      }
      const readLines = (): void => {
        const lines = readUploadLines(request.responseText, offset)
        offset = lines.offset
        if (lines.answer !== null) answer = lines.answer
        if (lines.progress) {
          toHub = file.size
          toDrive = lines.progress.sent
          emit()
        }
      }
      const finish = (value: UploadAnswer): void => {
        uploads.delete(uploadId)
        resolve(value)
      }
      request.open("POST", `${origin}/files/upload?${params.toString()}`)
      request.setRequestHeader("content-type", "application/octet-stream")
      request.upload.onprogress = (event) => {
        toHub = event.loaded
        emit()
      }
      request.onprogress = readLines
      request.onload = () => {
        readLines()
        if (answer === null) {
          // An answer of one JSON object, for a refusal before the upload.
          try {
            answer = (JSON.parse(request.responseText) as Record<string, unknown>)["answer"] ?? null
          } catch {
            answer = null
          }
        }
        finish(answer === null ? { ok: false, kind: "server", message: `The hub answered ${request.status} with no result.` } : readDriveAnswer(answer))
      }
      request.onerror = () => finish({ ok: false, kind: "network", message: HUB_UNREACHABLE_MESSAGE })
      request.onabort = () => finish({ ok: false, kind: "cancelled", message: "The upload stopped." })
      request.send(file)
    })
  }

  async function download(driveId: string, name: string): Promise<DriveAnswer<{ path: string }>> {
    let response: Response
    try {
      response = await fetch(`${origin}/files/download/${encodeURIComponent(driveId)}?name=${encodeURIComponent(name)}`, { cache: "no-store" })
    } catch {
      return { ok: false, kind: "network", message: HUB_UNREACHABLE_MESSAGE }
    }
    if (!response.ok) {
      try {
        return readDriveAnswer((await response.json() as Record<string, unknown>)["answer"])
      } catch {
        return { ok: false, kind: "server", message: `The hub answered ${response.status}.` }
      }
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = name
    link.hidden = true
    document.body.appendChild(link)
    link.click()
    link.remove()
    // WHY a delay: Safari reads the address after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return { ok: true, path: name }
  }

  // Unit 27A: the same answer shape as the desktop bridge, so
  // `files/file-remove-undo.ts` runs the same steps on the iPad.
  async function setTrashed(driveId: string, trashed: boolean): Promise<DriveAnswer> {
    let response: Response
    try {
      response = await fetch(`${origin}/files/${trashed ? "remove" : "restore"}/${encodeURIComponent(driveId)}`, { method: "POST", cache: "no-store" })
    } catch {
      return { ok: false, kind: "network", message: HUB_UNREACHABLE_MESSAGE }
    }
    try {
      return readDriveAnswer((await response.json() as Record<string, unknown>)["answer"])
    } catch {
      return { ok: false, kind: "server", message: `The hub answered ${response.status}.` }
    }
  }

  return {
    viaHub: true,
    imageUrl: (driveId) => `${origin}/files/image/${encodeURIComponent(driveId)}`,
    getStatus,
    // The hub has no push of its state to the iPad. Settings reads it again
    // each time the section shows.
    onStatusChanged: () => () => undefined,
    login: getStatus,
    cancelLogin: async () => undefined,
    logout: getStatus,
    upload,
    cancelUpload: async (uploadId) => {
      uploads.get(uploadId)?.abort()
    },
    onUploadProgress(callback) {
      progressListeners.add(callback)
      return () => progressListeners.delete(callback)
    },
    download,
    setTrashed,
    clearCache: getStatus,
  }
}
