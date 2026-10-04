// Unit 26B: the desktop Drive client, through the preload script of the
// desktop app (`window.xEditorHostFiles`). The shapes must match
// `packages/desktop/src/main/drive-files/drive-files-types.ts` and
// `packages/desktop/src/preload/index.ts`. They are not shared through an
// import, because the editor package has no runtime dependency on the
// desktop package. Keep the two in step by hand.
//
// In a plain browser tab the bridge is `undefined`. The Files table and
// the chips still show, and a link still opens, but an upload, a download,
// a Remove, and the bytes of an inline image need the desktop app.

export type DriveErrorKind =
  | "not-configured"
  | "login-needed"
  | "auth"
  | "quota"
  | "rate-limit"
  | "server"
  | "not-found"
  | "network"
  | "cancelled"
  | "too-large"
  | "bad-file"
  | "other"

export type DriveLoginState = "logged-out" | "logging-in" | "logged-in" | "login-expired"

export interface DriveFilesStatus {
  available: boolean
  unavailableReason: string | null
  state: DriveLoginState
  email: string | null
  protection: "safe-storage" | "file-permissions" | null
  machineName: string
  limitBytes: number
  cacheBytes: number
  message: string | null
}

export type DriveAnswer<T extends object = object> = ({ ok: true } & T) | { ok: false; kind: DriveErrorKind; message: string }

export interface UploadedFileInfo {
  driveId: string
  name: string
  size: number
  mimeType: string
  createdTime: number
}

export interface UploadProgress {
  uploadId: string
  sent: number
  total: number
}

export interface HostFilesBridge {
  getStatus(): Promise<DriveFilesStatus>
  // Returns the unsubscribe function.
  onStatusChanged(callback: (status: DriveFilesStatus) => void): () => void
  login(): Promise<DriveFilesStatus>
  cancelLogin(): Promise<void>
  logout(): Promise<DriveFilesStatus>
  upload(uploadId: string, file: File, folderId: string | null): Promise<DriveAnswer<{ file: UploadedFileInfo; folderId: string }>>
  cancelUpload(uploadId: string): Promise<void>
  onUploadProgress(callback: (progress: UploadProgress) => void): () => void
  download(driveId: string, name: string): Promise<DriveAnswer<{ path: string }>>
  setTrashed(driveId: string, trashed: boolean): Promise<DriveAnswer>
  clearCache(): Promise<DriveFilesStatus>
}

declare global {
  interface Window {
    xEditorHostFiles?: HostFilesBridge
  }
}

export function getHostFilesBridge(): HostFilesBridge | undefined {
  return typeof window === "undefined" ? undefined : window.xEditorHostFiles
}

// The limit of the desktop app, for the check before an upload starts.
export const UPLOAD_LIMIT_BYTES = 100 * 1024 * 1024

// The one sentence of the browser build for an action that needs the
// desktop app.
export const DESKTOP_ONLY_MESSAGE = "This needs the x-editor desktop app. In a browser, the Files table shows the files and opens their links only."
