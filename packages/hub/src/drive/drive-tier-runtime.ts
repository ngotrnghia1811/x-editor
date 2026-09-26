import type { Credentials } from "google-auth-library"
import { describeError } from "../error-message"
import { ensureDeviceId } from "./device-id"
import { DriveRoomStore } from "./drive-room-store"
import { loadToken, saveToken, tokenFilePath } from "./token-store"

export interface DriveTierCredentials {
  clientId: string
  clientSecret: string
}

export interface DriveTierRuntime {
  readonly deviceId: string
  makeRoomStore(room: string): DriveRoomStore
}

// Bootstraps the Drive tier once per hub process. Returns `null` instead
// of throwing when Drive cannot start, after logging exactly why, so a hub
// launched with `X_EDITOR_DRIVE=1` but no saved token still serves every
// room from its local file tier (Part 4.4's "Drive is OFF by default"
// resilience, carried through to "misconfigured", not only "unset").
export async function createDriveTierRuntime(
  credentials: DriveTierCredentials,
  dataDir: string
): Promise<DriveTierRuntime | null> {
  const token = await loadToken(dataDir)
  if (!token) {
    console.error(
      `[hub] X_EDITOR_DRIVE=1 but no saved Google token was found at ${tokenFilePath(dataDir)}. ` +
        'Continuing with local storage only. Run "pnpm drive-login" and restart the hub.'
    )
    return null
  }

  const deviceId = await ensureDeviceId(dataDir)
  // Unit 23A: the Google client libraries load here, only when the Drive
  // tier starts. WHY: Drive is off unless X_EDITOR_DRIVE=1, and a static
  // import loaded them at every hub start, in the desktop app too.
  const [{ OAuth2Client }, { GoogleDriveApi }] = await Promise.all([import("google-auth-library"), import("./google-drive-api")])
  const oauth2Client = new OAuth2Client({
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
  })
  oauth2Client.setCredentials(token)
  oauth2Client.on("tokens", (fresh: Credentials) => {
    // WHY: a Drive request that finds its access token expired refreshes
    // silently using the stored `refresh_token`, and fires this event with
    // the new `access_token` and `expiry_date`. Persisting it here means
    // the next hub start reuses a still-valid access token instead of
    // paying a network round trip before its first Drive call.
    void saveToken(dataDir, { ...token, ...fresh }).catch((error: unknown) => {
      // `describeError`, never the raw object: see `../error-message.ts`.
      console.error(`[hub] failed to persist a refreshed Google Drive token: ${describeError(error)}`)
    })
  })

  const driveApi = new GoogleDriveApi(oauth2Client)

  return {
    deviceId,
    makeRoomStore(room: string): DriveRoomStore {
      return new DriveRoomStore(driveApi, { room, deviceId })
    },
  }
}
