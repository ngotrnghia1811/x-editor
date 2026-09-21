// Parses the UDP announcement `packages/hub/src/discovery.ts`'s
// `startAnnouncing` sends. Read that file's real packet shape before you
// change this one: `encodeAnnouncePayload` there sends
// `JSON.stringify({ app: "x-editor", hubId, wsPort, addresses })`, and
// this file is the one and only place in the desktop package that turns
// those bytes back into a typed value. A browser has no UDP API at all,
// so this parser exists only here, in the Electron main process, never
// in `packages/editor`.

export interface DiscoveredHub {
  hubId: string
  wsPort: number
  addresses: string[]
}

// Matches `packages/hub/src/discovery.ts`'s exported `ANNOUNCE_APP_ID`.
// Duplicated as a literal, not imported, because the desktop package only
// takes `@x-editor/hub` as a workspace dependency for its OWN tests (to
// reach the real encoder in `discovery-packet.test.ts`), never as a
// runtime dependency of the packaged app.
const EXPECTED_APP_ID = "x-editor"

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string")
}

// Returns `null` for anything that does not match the expected shape,
// rather than throwing, because this runs on every packet a shared LAN
// broadcast address delivers, including packets from unrelated software
// on the same network segment that happens to also use port 21027.
export function parseAnnouncePacket(buffer: Buffer | Uint8Array): DiscoveredHub | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(buffer).toString("utf8"))
  } catch {
    return null
  }

  if (typeof parsed !== "object" || parsed === null) return null
  const record = parsed as Record<string, unknown>

  if (record["app"] !== EXPECTED_APP_ID) return null
  if (typeof record["hubId"] !== "string") return null
  if (typeof record["wsPort"] !== "number") return null
  if (!isStringArray(record["addresses"])) return null

  return {
    hubId: record["hubId"],
    wsPort: record["wsPort"],
    addresses: record["addresses"],
  }
}
