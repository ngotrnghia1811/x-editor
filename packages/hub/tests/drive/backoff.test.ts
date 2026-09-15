import { describe, expect, it } from "vitest"
import { BackoffExhaustedError } from "../../src/drive/backoff"
import { InMemoryDriveApi, SimulatedDriveError } from "../../src/drive/in-memory-drive-api"
import { withRetryingDriveApi } from "../../src/drive/with-retrying-drive-api"

// Part 5, test 9 and test 10. `sleep` is stubbed to resolve immediately, so
// this test proves the retry count, not real wall-clock backoff delays.
const instantSleep = async (): Promise<void> => {}

describe("drive backoff", () => {
  it("retries a 429 twice and then succeeds on the third attempt", async () => {
    const fake = new InMemoryDriveApi()
    fake.queueFailure("uploadFile", 2, () => new SimulatedDriveError(429, "rate limited"))
    const retrying = withRetryingDriveApi(fake, { sleep: instantSleep })

    const file = await retrying.uploadFile("chunk.bin", {}, new Uint8Array([1, 2, 3]))

    expect(file.name).toBe("chunk.bin")
    expect(fake.callCounts.uploadFile).toBe(3)
  })

  it("gives up after 5 attempts on a 429 that never stops", async () => {
    const fake = new InMemoryDriveApi()
    fake.failAllCalls("uploadFile", () => new SimulatedDriveError(429, "rate limited"))
    const retrying = withRetryingDriveApi(fake, { sleep: instantSleep })

    await expect(retrying.uploadFile("chunk.bin", {}, new Uint8Array([1]))).rejects.toThrow(BackoffExhaustedError)
    expect(fake.callCounts.uploadFile).toBe(5)
  })
})
