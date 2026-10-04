// Unit 26B: the Google addresses of the desktop Drive client. Deliberately
// independent of `electron`, so `tests/drive-files-*.test.ts` and
// `scripts/verify-drive-files.mjs` load it under plain Node.
//
// WHY a test base URL: every check of this unit runs against a fake Drive
// server on a loopback port (`scripts/lib/fake-drive-server.mjs`). The
// variable below points every Google address at that server. No test can
// reach googleapis.com.

export const TEST_DRIVE_BASE_URL_VARIABLE = "X_EDITOR_TEST_DRIVE_BASE_URL"

// The one scope of the desktop Drive client. `drive.file` covers only the
// files that this Cloud project created or that the user opened with it.
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"

export interface GoogleEndpoints {
  authUrl: string
  tokenUrl: string
  revokeUrl: string
  // The Drive API root, with no slash at the end, for example
  // `https://www.googleapis.com/drive/v3`.
  driveApiUrl: string
  // The root of the upload API, for example
  // `https://www.googleapis.com/upload/drive/v3`.
  driveUploadUrl: string
  // `true` when the addresses point at a fake Drive server.
  test: boolean
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  driveApiUrl: "https://www.googleapis.com/drive/v3",
  driveUploadUrl: "https://www.googleapis.com/upload/drive/v3",
  test: false,
}

// The addresses of a fake Drive server at `baseUrl`. The paths match
// `scripts/lib/fake-drive-server.mjs`.
export function fakeEndpoints(baseUrl: string): GoogleEndpoints {
  const root = baseUrl.replace(/\/+$/, "")
  return {
    authUrl: `${root}/o/oauth2/v2/auth`,
    tokenUrl: `${root}/token`,
    revokeUrl: `${root}/revoke`,
    driveApiUrl: `${root}/drive/v3`,
    driveUploadUrl: `${root}/upload/drive/v3`,
    test: true,
  }
}

export type EndpointsResult = { ok: true; endpoints: GoogleEndpoints } | { ok: false; error: string }

// The real Google addresses, or the fake server of a test run. WHY only a
// loopback `http:` address: the variable sends the OAuth client and the
// token to that server. A wrong value must never send them to another
// machine.
export function resolveGoogleEndpoints(env: Record<string, string | undefined>): EndpointsResult {
  const raw = env[TEST_DRIVE_BASE_URL_VARIABLE]
  if (raw === undefined || raw.trim() === "") return { ok: true, endpoints: GOOGLE_ENDPOINTS }
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return { ok: false, error: `${TEST_DRIVE_BASE_URL_VARIABLE} is not a valid address.` }
  }
  const loopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost"
  if (parsed.protocol !== "http:" || !loopback || parsed.port === "") {
    return { ok: false, error: `${TEST_DRIVE_BASE_URL_VARIABLE} must be an http address on 127.0.0.1 or localhost with a port.` }
  }
  return { ok: true, endpoints: fakeEndpoints(`${parsed.origin}${parsed.pathname}`) }
}
