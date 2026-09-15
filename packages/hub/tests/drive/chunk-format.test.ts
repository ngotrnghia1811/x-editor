import { describe, expect, it } from "vitest"
import { ChunkFormatError, decodeChunk, encodeChunk, type ChunkHeader } from "../../src/drive/chunk-format"

// Part 5, test 1 and test 2: the codec is pure bytes in, bytes out, with no
// Drive account involved, matching Part 2.2 of the brief.
describe("chunk format codec", () => {
  const header: ChunkHeader = {
    deviceId: "a1b2c3d4-e5f6-4789-a012-3456789abcde",
    sequence: 42n,
    timestampMs: 1234567890123n,
  }
  const payload = new Uint8Array([1, 2, 3, 4, 5])

  it("round trips an encoded header and payload back to the identical values", () => {
    const encoded = encodeChunk(header, payload)
    const decoded = decodeChunk(encoded)

    expect(decoded.formatVersion).toBe(1)
    expect(decoded.encrypted).toBe(false)
    expect(decoded.deviceId).toBe(header.deviceId)
    expect(decoded.sequence).toBe(header.sequence)
    expect(decoded.timestampMs).toBe(header.timestampMs)
    expect(Array.from(decoded.payload)).toEqual(Array.from(payload))
  })

  it("rejects a buffer shorter than the 40-byte header", () => {
    const tooShort = encodeChunk(header, payload).slice(0, 39)
    expect.assertions(1)
    try {
      decodeChunk(tooShort)
    } catch (error) {
      expect((error as ChunkFormatError).code).toBe("TOO_SHORT")
    }
  })

  it("rejects a formatVersion other than 1", () => {
    const mutated = new Uint8Array(encodeChunk(header, payload))
    mutated[0] = 2
    expect.assertions(1)
    try {
      decodeChunk(mutated)
    } catch (error) {
      expect((error as ChunkFormatError).code).toBe("UNSUPPORTED_VERSION")
    }
  })

  it("rejects a payloadLength that does not match the real remaining byte count", () => {
    const mutated = new Uint8Array(encodeChunk(header, payload))
    // Byte 36 is the low byte of the little-endian payloadLength uint32.
    mutated[36] = (mutated[36] ?? 0) + 1
    expect.assertions(1)
    try {
      decodeChunk(mutated)
    } catch (error) {
      expect((error as ChunkFormatError).code).toBe("PAYLOAD_LENGTH_MISMATCH")
    }
  })

  it("rejects a set reserved bit in the flags byte", () => {
    const mutated = new Uint8Array(encodeChunk(header, payload))
    mutated[1] = 0b0000_0010 // bit 1 of flags, reserved this round
    expect.assertions(1)
    try {
      decodeChunk(mutated)
    } catch (error) {
      expect((error as ChunkFormatError).code).toBe("RESERVED_BITS_SET")
    }
  })
})
