import { withBackoff, type BackoffOptions } from "./backoff"
import type { DriveApi, DriveFile, DriveFileQuery } from "./drive-api"

// Wraps any `DriveApi` so every call retries with backoff on a retryable
// failure. This wraps `InMemoryDriveApi` in tests and `GoogleDriveApi` in
// production identically, so the retry behaviour under test is the exact
// behaviour production runs (Part 4.3 of the brief, and Part 5 tests 9
// and 10).
export function withRetryingDriveApi(api: DriveApi, options: BackoffOptions = {}): DriveApi {
  return {
    listFiles(query: DriveFileQuery): Promise<DriveFile[]> {
      return withBackoff(() => api.listFiles(query), options)
    },
    uploadFile(name: string, appProperties: Record<string, string>, bytes: Uint8Array): Promise<DriveFile> {
      return withBackoff(() => api.uploadFile(name, appProperties, bytes), options)
    },
    downloadFile(id: string): Promise<Uint8Array> {
      return withBackoff(() => api.downloadFile(id), options)
    },
    deleteFile(id: string): Promise<void> {
      return withBackoff(() => api.deleteFile(id), options)
    },
  }
}
