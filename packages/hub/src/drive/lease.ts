import type { DriveApi } from "./drive-api"

const LEASE_TYPE = "lease"

// Best effort only, never a real lock. Drive v3 exposes no `etag` on the
// `File` resource and no conditional-write precondition (ADR Decision 4),
// so nothing stops two devices from both listing leases, both seeing none,
// and both uploading their own lease file at the same instant. This
// function only shrinks that unsafe window from "always" to "the gap
// between the list call and the upload call below". Treat a lease as a
// courtesy that avoids the common case, not as a correctness guarantee. A
// duplicate compaction stays safe regardless, because compaction only ever
// adds a new snapshot and deletes objects already folded into it. It never
// corrupts state (Part 3.3 of the brief requires this comment explicitly).
export async function tryAcquireLease(
  api: DriveApi,
  room: string,
  deviceId: string,
  durationMs: number
): Promise<boolean> {
  const now = Date.now()
  const existing = await api.listFiles({ appProperties: { xeRoom: room, xeType: LEASE_TYPE } })

  const activeForeignLease = existing.find((lease) => {
    const owner = lease.appProperties["xeDevice"]
    const expiresAt = Number.parseInt(lease.appProperties["xeExpiresAt"] ?? "0", 10)
    return owner !== deviceId && expiresAt > now
  })
  if (activeForeignLease) return false

  const expiresAt = now + durationMs
  await api.uploadFile(
    `${room}__lease__${deviceId}.lease`,
    { xeType: LEASE_TYPE, xeRoom: room, xeDevice: deviceId, xeExpiresAt: expiresAt.toString() },
    new TextEncoder().encode(JSON.stringify({ deviceId, expiresAt }))
  )
  return true
}
