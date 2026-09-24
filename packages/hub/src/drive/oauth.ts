import { execFile } from "node:child_process"
import { createServer } from "node:http"
import type { Credentials } from "google-auth-library"
import { google } from "googleapis"
import { describeError } from "../error-message"

// Part 3.4 of the brief: request only the non-sensitive `drive.appdata`
// scope, so Google requires no CASA security assessment.
const SCOPES = ["https://www.googleapis.com/auth/drive.appdata"]

// Round 18 audit minor fix: the consent flow used to wait forever for
// Google's redirect. A user who closed the browser tab left the loopback
// server open and the command hanging with no message. Five minutes is
// enough time to sign in and approve, and short enough that an abandoned
// run ends on its own.
export const CONSENT_TIMEOUT_MS = 5 * 60 * 1000

export interface LoopbackConsentOptions {
  // How long to wait for Google's redirect. A test passes a short value.
  timeoutMs?: number
  // Opens the consent URL. The default starts the system browser. A test
  // passes its own function, so no browser starts during a test run.
  openUrl?: (url: string) => void
}

// Best-effort browser launch only. A failed launch must never stop the
// login flow, because the consent URL is always logged to the console
// too, so the user can open it by hand.
//
// Round 18 audit minor fix: the old code ran `exec` with the URL written
// into a shell command string. `execFile` passes the URL as one argument
// with no shell, so no character in the URL can change the command.
// WHY no Windows branch: the old Windows branch needed `cmd /c start`,
// which parses the URL as shell text again. This project targets macOS
// and Linux only, and the URL is always printed for a manual open.
function openBrowser(url: string): void {
  if (process.platform === "win32") {
    console.log("Open the URL above by hand. This command does not start a browser on Windows.")
    return
  }
  const command = process.platform === "darwin" ? "open" : "xdg-open"
  execFile(command, [url], (error) => {
    if (error) {
      console.log(`Could not open a browser automatically (${describeError(error)}). Open this URL by hand:\n${url}`)
    }
  })
}

// The loopback redirect flow Google documents for installed applications
// (Part 4.2 of the brief): bind an ephemeral port on 127.0.0.1, send the
// user to the consent screen with that port folded into the redirect URI,
// and capture the authorization code Google sends back to it.
//
// Not verified against a real Google account or a real browser, because
// this round has neither.
export async function runLoopbackConsentFlow(
  clientId: string,
  clientSecret: string,
  options: LoopbackConsentOptions = {}
): Promise<Credentials> {
  const timeoutMs = options.timeoutMs ?? CONSENT_TIMEOUT_MS
  const openUrl = options.openUrl ?? openBrowser

  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1")
      const errorParam = url.searchParams.get("error")
      const authCode = url.searchParams.get("code")

      if (errorParam) {
        clearTimeout(timer)
        res.writeHead(400, { "content-type": "text/plain" })
        res.end(`Google reported an error: ${errorParam}. You can close this tab.`)
        server.close(() => reject(new Error(`Google OAuth consent failed: ${errorParam}`)))
        return
      }
      if (!authCode) {
        res.writeHead(400, { "content-type": "text/plain" })
        res.end("Missing authorization code. You can close this tab.")
        return
      }

      clearTimeout(timer)
      res.writeHead(200, { "content-type": "text/plain" })
      res.end("x-editor received Drive access. You can close this tab.")
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      server.close(() => resolve({ code: authCode, redirectUri: `http://127.0.0.1:${port}` }))
    })

    server.on("error", (error) => {
      clearTimeout(timer)
      reject(error)
    })
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      const redirectUri = `http://127.0.0.1:${port}`
      const oauth2Client = new google.auth.OAuth2({ clientId, clientSecret, redirectUri })
      const authUrl = oauth2Client.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES })
      console.log("Open this URL to grant x-editor access to your Google Drive appDataFolder:")
      console.log(authUrl)

      timer = setTimeout(() => {
        // `closeAllConnections` ends a browser keep-alive socket, so
        // `close` does not wait for that socket before it calls back.
        server.closeAllConnections()
        server.close(() =>
          reject(
            new Error(
              `No answer from Google within ${timeoutMs / 1000} seconds, so the login stopped. ` +
                'Run "pnpm drive-login" again and approve access in the browser.'
            )
          )
        )
      }, timeoutMs)

      openUrl(authUrl)
    })
  })

  // A second client, built with the exact `redirectUri` the first one
  // used: Google's token exchange rejects a mismatch between the
  // `redirect_uri` sent here and the one used to generate the consent URL.
  const oauth2Client = new google.auth.OAuth2({ clientId, clientSecret, redirectUri })
  const { tokens } = await oauth2Client.getToken(code)

  if (!tokens.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Revoke x-editor's access at " +
        'https://myaccount.google.com/permissions and run "pnpm drive-login" again.'
    )
  }

  return tokens
}
