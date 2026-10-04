import { createHash, randomBytes } from "node:crypto"
import { createServer, type Server } from "node:http"
import { DRIVE_ERROR_MESSAGES, DriveFilesError, readErrorReason } from "./drive-errors"
import { DRIVE_FILE_SCOPE, type GoogleEndpoints } from "./google-endpoints"

// Unit 26B: the Google login of the desktop Drive client, with `fetch` and
// no Google library. Deliberately independent of `electron`, so the tests
// and `scripts/verify-drive-files.mjs` run it under plain Node.
//
// The flow is the loopback flow that Google documents for installed apps:
// 1. A server listens on 127.0.0.1 on a free port.
// 2. The system browser opens the consent page. The redirect address is
//    that server. PKCE (RFC 7636) and a random `state` protect the code.
// 3. Google sends the browser back with a code. The app trades the code
//    for an access token and a refresh token.
//
// WHY `access_type=offline` and `prompt=consent`: a desktop client cannot
// add a scope later (no incremental auth), and only a consent answer
// carries a refresh token. WHY the scope check: the user can clear the
// Drive box on the consent page. A login with no `drive.file` cannot
// upload, so the app refuses it.

export const LOGIN_TIMEOUT_MS = 5 * 60 * 1000

export interface OAuthClient {
  clientId: string
  clientSecret: string
}

// What the token file holds. `accessToken` and `expiresAt` change at each
// refresh. `email` is for Settings only.
export interface DriveToken {
  refreshToken: string
  accessToken: string | null
  // Milliseconds since 1970. 0 when no access token is known.
  expiresAt: number
  scope: string
  email: string | null
}

export interface LoopbackLoginOptions {
  client: OAuthClient
  endpoints: GoogleEndpoints
  // Opens the consent page. The app passes the system browser. A test run
  // passes a function that fetches the page of the fake server.
  openUrl: (url: string) => void | Promise<void>
  fetchImpl?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
  now?: () => number
}

function base64Url(bytes: Buffer): string {
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32))
  const challenge = base64Url(createHash("sha256").update(verifier).digest())
  return { verifier, challenge }
}

export function buildConsentUrl(endpoints: GoogleEndpoints, clientId: string, redirectUri: string, state: string, challenge: string): string {
  const url = new URL(endpoints.authUrl)
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", DRIVE_FILE_SCOPE)
  url.searchParams.set("access_type", "offline")
  url.searchParams.set("prompt", "consent")
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", challenge)
  url.searchParams.set("code_challenge_method", "S256")
  return url.toString()
}

// `true` when the space-separated `scope` text of a token answer holds
// `drive.file`.
export function hasDriveFileScope(scope: string | undefined | null): boolean {
  return typeof scope === "string" && scope.split(/\s+/).includes(DRIVE_FILE_SCOPE)
}

const PAGE_DONE = "x-editor has access to the x-editor files folder in your Google Drive. You can close this tab."
const PAGE_FAILED = "x-editor did not get access to Google Drive. You can close this tab and try again from Settings."

interface RedirectResult {
  code: string
  redirectUri: string
}

// Waits for the one redirect of the browser. Rejects on an error answer of
// Google, the time limit, or a stop through `signal`. A request with a
// wrong `state` gets a 400 and changes nothing.
function waitForRedirect(state: string, options: LoopbackLoginOptions, consentUrlFor: (redirectUri: string) => string): Promise<RedirectResult> {
  const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const server: Server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      const errorParam = url.searchParams.get("error")
      const code = url.searchParams.get("code")
      if (!errorParam && !code) {
        // A second request of the browser, for example for a favicon.
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
        response.end("Not found.")
        return
      }
      // Unit 26B-fix, F8: an answer with a wrong `state` is not the answer
      // of this login, for example a request of another local program. It
      // gets a 400, and the login goes on waiting for the real redirect
      // until the time limit. PKCE keeps a stolen code useless anyway.
      if (url.searchParams.get("state") !== state) {
        response.writeHead(400, { "content-type": "text/plain; charset=utf-8" })
        response.end("This answer does not belong to the running x-editor login.")
        console.warn("[desktop] the Google login refused a loopback request with a wrong state and goes on waiting")
        return
      }
      if (errorParam || !code) {
        response.writeHead(400, { "content-type": "text/plain; charset=utf-8" })
        response.end(PAGE_FAILED)
        finish(new DriveFilesError("auth", errorParam === "access_denied" ? "You did not allow access in the browser, so the login stopped." : `Google stopped the login: ${errorParam}.`))
        return
      }
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" })
      response.end(PAGE_DONE)
      finish(null, code)
    })

    const finish = (error: Error | null, code?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", onAbort)
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      server.closeAllConnections()
      server.close(() => {
        if (error) reject(error)
        else resolve({ code: code ?? "", redirectUri: `http://127.0.0.1:${port}` })
      })
    }
    const onAbort = (): void => finish(new DriveFilesError("cancelled", "The login stopped."))

    server.on("error", (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    if (options.signal?.aborted) {
      reject(new DriveFilesError("cancelled", "The login stopped."))
      return
    }
    options.signal?.addEventListener("abort", onAbort, { once: true })
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      timer = setTimeout(() => {
        finish(new DriveFilesError("auth", `No answer from Google within ${Math.round(timeoutMs / 1000)} seconds, so the login stopped. Try again.`))
      }, timeoutMs)
      // A browser that does not open ends the login at once, with the
      // reason, in place of a wait of five minutes.
      Promise.resolve()
        .then(() => options.openUrl(consentUrlFor(`http://127.0.0.1:${port}`)))
        .catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error)
          finish(new DriveFilesError("other", `The app could not open the Google login page: ${detail}`))
        })
    })
  })
}

interface TokenAnswer {
  access_token?: unknown
  refresh_token?: unknown
  expires_in?: unknown
  scope?: unknown
}

async function postForm(fetchImpl: typeof fetch, url: string, form: Record<string, string>, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal,
    })
  } catch {
    throw new DriveFilesError("network", DRIVE_ERROR_MESSAGES.network)
  }
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // The status still tells the caller what happened.
  }
  return { status: response.status, body }
}

// Runs the whole login and resolves the new token. The token answer must
// hold a refresh token and the `drive.file` scope.
export async function runLoopbackLogin(options: LoopbackLoginOptions): Promise<DriveToken> {
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const state = base64Url(randomBytes(16))
  const pkce = createPkcePair()
  const redirect = await waitForRedirect(state, options, (redirectUri) =>
    buildConsentUrl(options.endpoints, options.client.clientId, redirectUri, state, pkce.challenge),
  )
  const answer = await postForm(
    fetchImpl,
    options.endpoints.tokenUrl,
    {
      code: redirect.code,
      client_id: options.client.clientId,
      client_secret: options.client.clientSecret,
      redirect_uri: redirect.redirectUri,
      grant_type: "authorization_code",
      code_verifier: pkce.verifier,
    },
    options.signal,
  )
  if (answer.status !== 200) {
    const reason = readErrorReason(answer.body)
    throw new DriveFilesError("auth", `Google refused the login code (HTTP ${answer.status}${reason ? `, ${reason}` : ""}). Try again.`, answer.status, reason)
  }
  const token = answer.body as TokenAnswer
  if (typeof token.refresh_token !== "string" || token.refresh_token.length === 0) {
    throw new DriveFilesError(
      "auth",
      "Google did not send a refresh token. Remove the access of x-editor at https://myaccount.google.com/permissions, then log in again.",
    )
  }
  const scope = typeof token.scope === "string" ? token.scope : ""
  if (!hasDriveFileScope(scope)) {
    throw new DriveFilesError("auth", "The login did not allow access to the files of x-editor in Google Drive. Log in again, and keep the Google Drive box selected.")
  }
  return {
    refreshToken: token.refresh_token,
    accessToken: typeof token.access_token === "string" ? token.access_token : null,
    expiresAt: typeof token.expires_in === "number" ? now() + token.expires_in * 1000 : 0,
    scope,
    email: null,
  }
}

export interface RefreshedAccess {
  accessToken: string
  expiresAt: number
}

// Gets a new access token with the refresh token. Throws a
// `login-needed` error for `invalid_grant`: the refresh token does not
// work any more, for example after the user removed the access.
export async function refreshAccessToken(
  client: OAuthClient,
  endpoints: GoogleEndpoints,
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<RefreshedAccess> {
  const answer = await postForm(fetchImpl, endpoints.tokenUrl, {
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  })
  if (answer.status !== 200) {
    const reason = readErrorReason(answer.body)
    if (reason === "invalid_grant") throw new DriveFilesError("login-needed", DRIVE_ERROR_MESSAGES["login-needed"], answer.status, reason)
    if (answer.status >= 500) throw new DriveFilesError("server", DRIVE_ERROR_MESSAGES.server, answer.status, reason)
    throw new DriveFilesError("auth", DRIVE_ERROR_MESSAGES.auth, answer.status, reason)
  }
  const token = answer.body as TokenAnswer
  if (typeof token.access_token !== "string") throw new DriveFilesError("auth", DRIVE_ERROR_MESSAGES.auth, answer.status)
  return {
    accessToken: token.access_token,
    expiresAt: now() + (typeof token.expires_in === "number" ? token.expires_in : 3600) * 1000,
  }
}

// Revokes the refresh token at Google. An answer of 400 means that the
// token does not work already, which is the goal, so it counts as done.
export async function revokeToken(endpoints: GoogleEndpoints, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const answer = await postForm(fetchImpl, endpoints.revokeUrl, { token })
  if (answer.status === 200 || answer.status === 400) return
  throw new DriveFilesError(answer.status >= 500 ? "server" : "other", `Google did not revoke the token (HTTP ${answer.status}).`, answer.status)
}
