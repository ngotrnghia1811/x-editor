import { exec } from "node:child_process"
import { createServer } from "node:http"
import type { Credentials } from "google-auth-library"
import { google } from "googleapis"

// Part 3.4 of the brief: request only the non-sensitive `drive.appdata`
// scope, so Google requires no CASA security assessment.
const SCOPES = ["https://www.googleapis.com/auth/drive.appdata"]

// Best-effort browser launch only. A failed launch must never stop the
// login flow, because the consent URL is always logged to the console
// too, so the user can open it by hand.
function openBrowser(url: string): void {
  const command =
    process.platform === "darwin"
      ? `open "${url}"`
      : process.platform === "win32"
        ? `start "" "${url}"`
        : `xdg-open "${url}"`
  exec(command, (error) => {
    if (error) {
      console.log(`Could not open a browser automatically. Open this URL by hand:\n${url}`)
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
export async function runLoopbackConsentFlow(clientId: string, clientSecret: string): Promise<Credentials> {
  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1")
      const errorParam = url.searchParams.get("error")
      const authCode = url.searchParams.get("code")

      if (errorParam) {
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

      res.writeHead(200, { "content-type": "text/plain" })
      res.end("x-editor received Drive access. You can close this tab.")
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      server.close(() => resolve({ code: authCode, redirectUri: `http://127.0.0.1:${port}` }))
    })

    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      const redirectUri = `http://127.0.0.1:${port}`
      const oauth2Client = new google.auth.OAuth2({ clientId, clientSecret, redirectUri })
      const authUrl = oauth2Client.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES })
      console.log("Open this URL to grant x-editor access to your Google Drive appDataFolder:")
      console.log(authUrl)
      openBrowser(authUrl)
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
