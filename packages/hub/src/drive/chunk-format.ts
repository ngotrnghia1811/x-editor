// The wire format for one object this hub writes to the Google Drive
// `appDataFolder`, either an update chunk or a compaction snapshot. ADR
// Decision 4 and Part 2 of the brief lock this exact 40-byte header. The
// `formatVersion` check is why a future format change stays safe: an old
// hub reading a new format rejects it instead of misreading it, and a new
// hub can add a compatibility branch for an old format instead of crashing.
//
// This module reads and writes bytes only. It imports nothing that talks
// to a network, so every test in this round runs against it with no
// Google account.

const HEADER_SIZE = 40
const FORMAT_VERSION = 1
const FLAG_ENCRYPTED = 0b0000_0001
// Bits 1 to 7 of the flags byte, and the whole 16-bit `reserved` field,
// must stay zero this round (Part 2.1 of the brief). `decodeChunk` rejects
// any buffer that sets one of them, so a future format that starts using
// those bits cannot be silently misread as this one.
const FLAGS_RESERVED_MASK = 0b1111_1110

export type ChunkFormatErrorCode =
  | "TOO_SHORT"
  | "UNSUPPORTED_VERSION"
  | "PAYLOAD_LENGTH_MISMATCH"
  | "RESERVED_BITS_SET"
  | "INVALID_DEVICE_ID"

export class ChunkFormatError extends Error {
  readonly code: ChunkFormatErrorCode

  constructor(code: ChunkFormatErrorCode, message: string) {
    super(message)
    this.name = "ChunkFormatError"
    this.code = code
  }
}

export interface ChunkHeader {
  /** Hyphenated UUID v4 string, for example "a1b2c3d4-e5f6-4789-a012-3456789abcde". */
  deviceId: string
  /** Monotonic per device. The first chunk a device writes uses 1n. */
  sequence: bigint
  /** `Date.now()` at write time. */
  timestampMs: bigint
  /** Bit 0 of the flags byte. The hub always writes `false` this round. */
  encrypted?: boolean
}

export interface DecodedChunk {
  formatVersion: number
  encrypted: boolean
  deviceId: string
  sequence: bigint
  timestampMs: bigint
  payload: Uint8Array
}

function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "")
  if (hex.length !== 32 || !/^[0-9a-f]{32}$/i.test(hex)) {
    throw new ChunkFormatError("INVALID_DEVICE_ID", `deviceId must be a UUID. Got: ${uuid}`)
  }
  return new Uint8Array(Buffer.from(hex, "hex"))
}

function bytesToUuid(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes).toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export function encodeChunk(header: ChunkHeader, payload: Uint8Array): Uint8Array {
  const deviceBytes = uuidToBytes(header.deviceId)
  const buffer = Buffer.alloc(HEADER_SIZE + payload.byteLength)

  buffer.writeUInt8(FORMAT_VERSION, 0)
  buffer.writeUInt8(header.encrypted === true ? FLAG_ENCRYPTED : 0, 1)
  buffer.writeUInt16LE(0, 2)
  Buffer.from(deviceBytes).copy(buffer, 4)
  buffer.writeBigUInt64LE(header.sequence, 20)
  buffer.writeBigUInt64LE(header.timestampMs, 28)
  buffer.writeUInt32LE(payload.byteLength, 36)
  Buffer.from(payload).copy(buffer, HEADER_SIZE)

  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
}

export function decodeChunk(bytes: Uint8Array): DecodedChunk {
  if (bytes.byteLength < HEADER_SIZE) {
    throw new ChunkFormatError(
      "TOO_SHORT",
      `A chunk must be at least ${HEADER_SIZE} bytes. Got ${bytes.byteLength} bytes.`
    )
  }

  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const formatVersion = buffer.readUInt8(0)
  if (formatVersion !== FORMAT_VERSION) {
    throw new ChunkFormatError(
      "UNSUPPORTED_VERSION",
      `This hub only reads chunk formatVersion ${FORMAT_VERSION}. Got ${formatVersion}.`
    )
  }

  const flags = buffer.readUInt8(1)
  const reserved = buffer.readUInt16LE(2)
  if ((flags & FLAGS_RESERVED_MASK) !== 0 || reserved !== 0) {
    throw new ChunkFormatError(
      "RESERVED_BITS_SET",
      `A reserved bit is set (flags=${flags.toString(2)}, reserved=${reserved}). ` +
        "This hub only understands version 1 with every reserved bit cleared."
    )
  }

  const deviceId = bytesToUuid(buffer.subarray(4, 20))
  const sequence = buffer.readBigUInt64LE(20)
  const timestampMs = buffer.readBigUInt64LE(28)
  const payloadLength = buffer.readUInt32LE(36)
  const actualPayloadLength = buffer.byteLength - HEADER_SIZE

  if (payloadLength !== actualPayloadLength) {
    throw new ChunkFormatError(
      "PAYLOAD_LENGTH_MISMATCH",
      `The header says the payload is ${payloadLength} bytes, but the buffer carries ${actualPayloadLength} bytes.`
    )
  }

  const payloadBuffer = buffer.subarray(HEADER_SIZE)
  return {
    formatVersion,
    encrypted: (flags & FLAG_ENCRYPTED) !== 0,
    deviceId,
    sequence,
    timestampMs,
    payload: new Uint8Array(payloadBuffer.buffer, payloadBuffer.byteOffset, payloadBuffer.byteLength),
  }
}
