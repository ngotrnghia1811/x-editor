import * as Y from "yjs"
import { describeError } from "../error-message"
import { decodeChunk, encodeChunk, type ChunkHeader, type DecodedChunk } from "./chunk-format"
import type { DriveApi, DriveFile } from "./drive-api"
import { tryAcquireLease } from "./lease"
import { withRetryingDriveApi } from "./with-retrying-drive-api"

const DEFAULT_CHUNK_THRESHOLD = 50
// Compaction of a personal document's chunk log finishes in well under a
// minute even with a few backoff retries, because Part 4.3's backoff caps
// at 32 seconds per retry. Two minutes gives headroom above that, while
// still expiring quickly enough that a hub which crashes mid-compaction
// does not block the next attempt for long. The brief does not fix this
// number, so this default is a judgement call, recorded here for whoever
// wonders why it is not, for example, 30 seconds or 10 minutes.
const DEFAULT_LEASE_DURATION_MS = 120000

export interface DriveRoomStoreOptions {
  room: string
  deviceId: string
  chunkThreshold?: number
  leaseDurationMs?: number
}

export interface CompactionResult {
  ranCompaction: boolean
  reason?: "lease-held-by-another-device"
  snapshotSequence?: bigint
  deletedCount?: number
  undeletedCount?: number
}

export interface DeleteRoomResult {
  deletedFileNames: string[]
  failedIds: string[]
}

interface DecodedFile {
  file: DriveFile
  decoded: DecodedChunk
}

function shortDeviceId(deviceId: string): string {
  return deviceId.replace(/-/g, "").slice(0, 6)
}

function paddedSequence(sequence: bigint): string {
  return sequence.toString().padStart(6, "0")
}

function maxBigInt(values: bigint[]): bigint {
  let max = 0n
  for (const value of values) {
    if (value > max) max = value
  }
  return max
}

function isNewerThanSnapshot(candidate: DecodedChunk, snapshot: DecodedChunk | undefined): boolean {
  if (!snapshot) return true
  if (candidate.deviceId !== snapshot.deviceId) return true
  return candidate.sequence > snapshot.sequence
}

// One room's append-only Drive chunk log: write chunks, restore a `Y.Doc`
// from the newest snapshot plus every chunk newer than it, and fold old
// chunks into a fresh snapshot once the room passes a chunk-count
// threshold. ADR Decision 4 and Part 3 of the brief lock this shape.
export class DriveRoomStore {
  private readonly api: DriveApi
  private readonly room: string
  private readonly deviceId: string
  private readonly chunkThreshold: number
  private readonly leaseDurationMs: number

  private sequence = 0n
  private sequenceReady: Promise<void> | null = null

  constructor(rawApi: DriveApi, options: DriveRoomStoreOptions) {
    this.api = withRetryingDriveApi(rawApi)
    this.room = options.room
    this.deviceId = options.deviceId
    this.chunkThreshold = options.chunkThreshold ?? DEFAULT_CHUNK_THRESHOLD
    this.leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS
  }

  // Caches the lookup itself, not only its result, so two `writeChunk`
  // calls that both race in before the first lookup resolves still only
  // ever issue one `listFiles` call between them.
  private ensureSequenceReady(): Promise<void> {
    if (!this.sequenceReady) {
      this.sequenceReady = (async (): Promise<void> => {
        const ownChunks = await this.api.listFiles({
          appProperties: { xeRoom: this.room, xeType: "chunk", xeDevice: this.deviceId },
        })
        const sequences = ownChunks.map((file) => BigInt(file.appProperties["xeSeq"] ?? "0"))
        this.sequence = maxBigInt(sequences)
      })()
    }
    return this.sequenceReady
  }

  async writeChunk(payload: Uint8Array): Promise<DriveFile> {
    await this.ensureSequenceReady()
    this.sequence += 1n
    const header: ChunkHeader = { deviceId: this.deviceId, sequence: this.sequence, timestampMs: BigInt(Date.now()) }
    const bytes = encodeChunk(header, payload)
    const name = `${this.room}__${shortDeviceId(this.deviceId)}__${paddedSequence(this.sequence)}.chunk`
    const file = await this.api.uploadFile(
      name,
      { xeType: "chunk", xeRoom: this.room, xeDevice: this.deviceId, xeSeq: this.sequence.toString() },
      bytes
    )
    console.log(`[hub] drive room "${this.room}" wrote chunk seq=${this.sequence.toString()} bytes=${bytes.byteLength}`)
    return file
  }

  async countChunks(): Promise<number> {
    const chunks = await this.api.listFiles({ appProperties: { xeRoom: this.room, xeType: "chunk" } })
    return chunks.length
  }

  // Writes one chunk, then compacts if the room has passed the chunk
  // threshold (Part 3.3 of the brief). A failed compaction attempt is
  // logged, never thrown, because a compaction that could not run this
  // time must not stop the edit it was checking after from having been
  // written (ADR Decision 4: Drive access failures never block local
  // editing, applied here to the write that triggered the check).
  async recordUpdate(payload: Uint8Array): Promise<void> {
    await this.writeChunk(payload)
    const count = await this.countChunks()
    if (count < this.chunkThreshold) return
    try {
      await this.compact()
    } catch (error) {
      // `describeError`, never the raw object: see `../error-message.ts`.
      console.error(`[hub] drive room "${this.room}" compaction attempt failed: ${describeError(error)}`)
    }
  }

  private async downloadAndDecode(file: DriveFile): Promise<DecodedFile> {
    const bytes = await this.api.downloadFile(file.id)
    return { file, decoded: decodeChunk(bytes) }
  }

  private async loadSnapshotAndNewerChunks(): Promise<{
    snapshotFile?: DriveFile
    snapshot?: DecodedChunk
    newerChunks: DecodedFile[]
  }> {
    const [snapshotFiles, chunkFiles] = await Promise.all([
      this.api.listFiles({ appProperties: { xeRoom: this.room, xeType: "snapshot" } }),
      this.api.listFiles({ appProperties: { xeRoom: this.room, xeType: "chunk" } }),
    ])

    // Compaction always deletes the snapshot it supersedes (see `compact`
    // below), so at most one snapshot file should exist at a time. If more
    // than one somehow does, for example a previous compaction crashed
    // after the snapshot upload but before the old-snapshot delete, taking
    // the highest `xeSeq` picks the newest one. The merge below stays
    // correct either way, because re-applying an already-absorbed Yjs
    // update is a no-op.
    let snapshotFile: DriveFile | undefined
    let highestSnapshotSeq = -1n
    for (const file of snapshotFiles) {
      const seq = BigInt(file.appProperties["xeSeq"] ?? "0")
      if (seq > highestSnapshotSeq) {
        highestSnapshotSeq = seq
        snapshotFile = file
      }
    }

    const snapshot = snapshotFile ? (await this.downloadAndDecode(snapshotFile)).decoded : undefined

    const decodedChunks = await Promise.all(chunkFiles.map((file) => this.downloadAndDecode(file)))
    const newerChunks = decodedChunks
      .filter(({ decoded }) => isNewerThanSnapshot(decoded, snapshot))
      .sort((a, b) => Number(a.decoded.timestampMs - b.decoded.timestampMs))

    return { snapshotFile, snapshot, newerChunks }
  }

  // ADR Decision 4 and Part 4.4 of the brief: Yjs updates are commutative,
  // so applying the snapshot then every newer chunk, in timestamp order,
  // converges to the same document any other order would produce too.
  async restoreInto(doc: Y.Doc): Promise<void> {
    const { snapshot, newerChunks } = await this.loadSnapshotAndNewerChunks()
    if (snapshot) Y.applyUpdate(doc, snapshot.payload, "drive-restore")
    for (const { decoded } of newerChunks) {
      Y.applyUpdate(doc, decoded.payload, "drive-restore")
    }
  }

  // Part 3.3's algorithm, in the order it specifies: merge, write the new
  // snapshot, and only after that upload succeeds, delete the superseded
  // objects. A per-file delete failure is caught and never turned into a
  // thrown error, because the new snapshot is already durable by that
  // point, and a correct restore never depends on the deletes succeeding
  // (Part 5, test 6).
  async compact(): Promise<CompactionResult> {
    const leaseAcquired = await tryAcquireLease(this.api, this.room, this.deviceId, this.leaseDurationMs)
    if (!leaseAcquired) {
      console.log(`[hub] drive room "${this.room}" compaction skipped, another device holds the lease`)
      return { ranCompaction: false, reason: "lease-held-by-another-device" }
    }

    const { snapshotFile, snapshot, newerChunks } = await this.loadSnapshotAndNewerChunks()

    const doc = new Y.Doc()
    if (snapshot) Y.applyUpdate(doc, snapshot.payload)
    for (const { decoded } of newerChunks) Y.applyUpdate(doc, decoded.payload)
    const mergedPayload = Y.encodeStateAsUpdate(doc)

    const ownNewerSequences = newerChunks
      .filter(({ decoded }) => decoded.deviceId === this.deviceId)
      .map(({ decoded }) => decoded.sequence)
    const highestSeq = ownNewerSequences.length > 0 ? maxBigInt(ownNewerSequences) : (snapshot?.sequence ?? 0n)

    const snapshotHeader: ChunkHeader = {
      deviceId: this.deviceId,
      sequence: highestSeq,
      timestampMs: BigInt(Date.now()),
    }
    const snapshotBytes = encodeChunk(snapshotHeader, mergedPayload)
    const snapshotName = `${this.room}__snapshot__${paddedSequence(highestSeq)}.snapshot`

    // This upload is the durability point. Nothing below runs unless it
    // resolves, so a crash or a thrown error before this line leaves every
    // existing chunk and the old snapshot exactly as they were (Part 3.3:
    // "Never delete a chunk before the replacement snapshot exists").
    await this.api.uploadFile(
      snapshotName,
      { xeType: "snapshot", xeRoom: this.room, xeDevice: this.deviceId, xeSeq: highestSeq.toString() },
      snapshotBytes
    )
    console.log(`[hub] drive room "${this.room}" compaction wrote 1 snapshot, ${snapshotBytes.byteLength} bytes`)

    const toDelete = newerChunks.filter(({ decoded }) => decoded.deviceId === this.deviceId).map(({ file }) => file)
    if (snapshotFile) toDelete.push(snapshotFile)

    const deleteResults = await Promise.allSettled(toDelete.map((file) => this.api.deleteFile(file.id)))
    const failedDeletes = deleteResults.filter((result) => result.status === "rejected").length
    if (failedDeletes > 0) {
      console.error(
        `[hub] drive room "${this.room}" compaction left ${failedDeletes} superseded object(s) undeleted. ` +
          "They are safe to ignore, because the new snapshot already covers their data."
      )
    }

    return {
      ranCompaction: true,
      snapshotSequence: highestSeq,
      deletedCount: toDelete.length - failedDeletes,
      undeletedCount: failedDeletes,
    }
  }

  // Removes every Drive object this room ever created: every chunk,
  // every snapshot, and every lease file `compact()` itself never
  // deletes on its own. The query names `xeRoom` ALONE, with no
  // `xeType` filter, for exactly that last reason. This is the shared
  // implementation behind both `server.ts`'s automatic cleanup when a
  // document is deleted and the `pnpm drive-verify --clean-room` CLI
  // flag, so both stay correct together if the file-naming scheme ever
  // grows a new `xeType`. Mirrors the query shape `drive-verify-cli.ts`'s
  // own `cleanupRoom` already used for its own temporary verify room.
  async deleteRoom(): Promise<DeleteRoomResult> {
    const files = await this.api.listFiles({ appProperties: { xeRoom: this.room } })
    const results = await Promise.allSettled(files.map((file) => this.api.deleteFile(file.id)))

    const deletedFileNames: string[] = []
    const failedIds: string[] = []
    results.forEach((result, index) => {
      const file = files[index]
      if (!file) return
      if (result.status === "fulfilled") {
        deletedFileNames.push(file.name)
      } else {
        failedIds.push(file.id)
      }
    })

    return { deletedFileNames, failedIds }
  }
}
