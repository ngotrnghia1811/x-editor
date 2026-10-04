import type { DriveErrorKind } from "./drive-errors"
import type { TokenProtection } from "./token-store"

// Unit 26B: the values that go between the main process and the renderer.
// The shapes must match `packages/editor/src/files/host-files-bridge.ts`.
// They are not shared through an import, because the editor package has
// no runtime dependency on the desktop package. Keep the two in step by
// hand.

export const UPLOAD_LIMIT_BYTES = 100 * 1024 * 1024
export const DRIVE_FOLDER_NAME = "x-editor files"

export type DriveLoginState = "logged-out" | "logging-in" | "logged-in" | "login-expired"

export interface DriveFilesStatus {
  // `false` when the app has no OAuth client or a wrong test address.
  available: boolean
  unavailableReason: string | null
  state: DriveLoginState
  email: string | null
  protection: TokenProtection | null
  machineName: string
  limitBytes: number
  cacheBytes: number
  // The result of the last login or logout, for Settings.
  message: string | null
}

export type DriveAnswer<T extends object = object> = ({ ok: true } & T) | { ok: false; kind: DriveErrorKind; message: string }

export interface UploadedFileInfo {
  driveId: string
  name: string
  size: number
  mimeType: string
  // Milliseconds since 1970.
  createdTime: number
}

export interface UploadProgress {
  uploadId: string
  sent: number
  total: number
}
