import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { InMemoryDriveApi } from "../../src/drive/in-memory-drive-api"
import { tryAcquireLease } from "../../src/drive/lease"

// Part 5, test 7 and test 8: the lease is best effort, never a real lock
// (the WHY comment Part 3.3 requires lives at `../../src/drive/lease.ts`),
// but it must still block the common case of two devices compacting the
// same room moments apart, and it must not block once the first device's
// lease has expired.
describe("compaction lease", () => {
  it("blocks a second device while the first device's lease is fresh", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceA = randomUUID()
    const deviceB = randomUUID()

    const acquiredByA = await tryAcquireLease(api, room, deviceA, 60000)
    expect(acquiredByA).toBe(true)

    const acquiredByB = await tryAcquireLease(api, room, deviceB, 60000)
    expect(acquiredByB).toBe(false)
  })

  it("lets a second device proceed once the first device's lease has expired", async () => {
    const api = new InMemoryDriveApi()
    const room = randomUUID()
    const deviceA = randomUUID()
    const deviceB = randomUUID()

    const expiredAt = Date.now() - 1000
    await api.uploadFile(
      `${room}__lease__${deviceA}.lease`,
      { xeType: "lease", xeRoom: room, xeDevice: deviceA, xeExpiresAt: expiredAt.toString() },
      new Uint8Array()
    )

    const acquiredByB = await tryAcquireLease(api, room, deviceB, 60000)
    expect(acquiredByB).toBe(true)
  })
})
