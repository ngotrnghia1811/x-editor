// Types of `fake-drive-server.mjs`, for the TypeScript tests of
// `packages/desktop`.
export declare const DRIVE_FILE_SCOPE: string

export interface FakeDriveFile {
  id: string
  name: string
  mimeType: string
  parents: string[]
  bytes: Buffer | null
  trashed: boolean
  createdTime: number
  chunkCount?: number
  // Unit 26B-fix, F1: the OAuth client id of the login that made the file,
  // and that login.
  project: string
  ownerLogin: string
}

export interface FakeDriveFault {
  method?: string
  pathPrefix: string
  status?: number
  reason?: string
  count?: number
  drop?: boolean
}

export interface FakeDriveState {
  grantedScope: string
  email: string
  consentCount: number
  revokedCount: number
  // The faults that no request took yet.
  faults: FakeDriveFault[]
  refreshTokens: Map<string, { project: string; login: string }>
  // The logins in order: "login-1", "login-2", and so on.
  logins: string[]
  requests: Array<{ method: string | undefined; path: string }>
}

export interface FakeDriveServer {
  baseUrl: string
  port: number
  state: FakeDriveState
  failNext(fault: FakeDriveFault): void
  expireAccessTokens(): void
  setInvalidGrant(value: boolean): void
  setGrantedScope(scope: string): void
  setDenyConsent(value: boolean): void
  setPutDelay(ms: number): void
  setTrashedParentMode(mode: "reject" | "accept"): void
  files(): FakeDriveFile[]
  file(id: string): FakeDriveFile | null
  close(): Promise<void>
}

export declare function parseDriveQuery(q: string): { name: string | null; mimeType: string | null; notTrashed: boolean }
export declare function startFakeDriveServer(options?: { port?: number; grantedScope?: string; email?: string; trashedParent?: "reject" | "accept" }): Promise<FakeDriveServer>
