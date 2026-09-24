import type { DriveApi, DriveFile, DriveFileQuery } from "../../src/drive/drive-api"

export type DriveApiMethodName = "listFiles" | "uploadFile" | "downloadFile" | "deleteFile"

export class SimulatedDriveError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = "SimulatedDriveError"
    this.status = status
  }
}

interface StoredFile {
  id: string
  name: string
  appProperties: Record<string, string>
  bytes: Uint8Array
}

function toDriveFile(file: StoredFile): DriveFile {
  return { id: file.id, name: file.name, appProperties: { ...file.appProperties } }
}

// A fake Drive account that keeps files in a `Map`, for every test in this
// round (Part 4.1 of the brief). It simulates the hazard Part 3.1
// describes instead of hiding it: Drive file names are not unique, so this
// fake keys files by a generated id and happily stores two files that
// share a `name`, exactly like the real `appDataFolder` does.
export class InMemoryDriveApi implements DriveApi {
  readonly callCounts: Record<DriveApiMethodName, number> = {
    listFiles: 0,
    uploadFile: 0,
    downloadFile: 0,
    deleteFile: 0,
  }

  private readonly files = new Map<string, StoredFile>()
  private nextId = 1
  private readonly queuedFailures: Record<DriveApiMethodName, Array<() => Error>> = {
    listFiles: [],
    uploadFile: [],
    downloadFile: [],
    deleteFile: [],
  }
  private readonly permanentFailure: Partial<Record<DriveApiMethodName, () => Error>> = {}

  // Test helper: fail the next `times` calls to `method`, then succeed
  // again. Used to prove a caller retries and then recovers (Part 5, test 9).
  queueFailure(
    method: DriveApiMethodName,
    times: number,
    makeError: () => Error = () => new SimulatedDriveError(429, `simulated ${method} rate limit`)
  ): void {
    for (let index = 0; index < times; index += 1) {
      this.queuedFailures[method].push(makeError)
    }
  }

  // Test helper: fail every future call to `method`. Used to prove a
  // caller gives up instead of retrying forever (Part 5, test 10), and to
  // prove a compaction survives a delete that never succeeds (Part 5,
  // test 6).
  failAllCalls(method: DriveApiMethodName, makeError: () => Error): void {
    this.permanentFailure[method] = makeError
  }

  private maybeFail(method: DriveApiMethodName): void {
    this.callCounts[method] += 1
    const queued = this.queuedFailures[method].shift()
    if (queued) throw queued()
    const permanent = this.permanentFailure[method]
    if (permanent) throw permanent()
  }

  async listFiles(query: DriveFileQuery): Promise<DriveFile[]> {
    this.maybeFail("listFiles")
    const entries = Object.entries(query.appProperties)
    return Array.from(this.files.values())
      .filter((file) => entries.every(([key, value]) => file.appProperties[key] === value))
      .map((file) => toDriveFile(file))
  }

  async uploadFile(name: string, appProperties: Record<string, string>, bytes: Uint8Array): Promise<DriveFile> {
    this.maybeFail("uploadFile")
    const id = `mem-${this.nextId}`
    this.nextId += 1
    // WHY: keyed by a freshly generated id, never by `name`. Two uploads
    // that happen to share a `name`, for example two devices racing (Part
    // 5, test 3), must both survive as distinct objects, exactly as the
    // real `appDataFolder` allows, because Part 3.2 states that Drive file
    // names are not unique.
    const stored: StoredFile = { id, name, appProperties: { ...appProperties }, bytes: new Uint8Array(bytes) }
    this.files.set(id, stored)
    return toDriveFile(stored)
  }

  async downloadFile(id: string): Promise<Uint8Array> {
    this.maybeFail("downloadFile")
    const file = this.files.get(id)
    if (!file) throw new Error(`InMemoryDriveApi: no file with id "${id}"`)
    return new Uint8Array(file.bytes)
  }

  async deleteFile(id: string): Promise<void> {
    this.maybeFail("deleteFile")
    this.files.delete(id)
  }
}
