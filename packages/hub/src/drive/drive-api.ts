// The seam between this project's Drive logic and the Drive account
// itself. `DriveRoomStore`, compaction, and the lease code call only
// through this interface, never through `googleapis` directly, so every
// test in this round runs against `InMemoryDriveApi` with no Google
// account (Part 4.1 of the brief).

export interface DriveFile {
  id: string
  name: string
  appProperties: Record<string, string>
}

// A conjunction of `appProperties` equality checks. `GoogleDriveApi` turns
// this into the real Drive `q` string (Part 3.2 of the brief). Keeping the
// query as data, not as a hand-written query string, means
// `InMemoryDriveApi` never has to parse Drive's query syntax to run the
// same calls in a test.
export interface DriveFileQuery {
  appProperties: Record<string, string>
}

export interface DriveApi {
  listFiles(query: DriveFileQuery): Promise<DriveFile[]>
  uploadFile(name: string, appProperties: Record<string, string>, bytes: Uint8Array): Promise<DriveFile>
  downloadFile(id: string): Promise<Uint8Array>
  deleteFile(id: string): Promise<void>
}
