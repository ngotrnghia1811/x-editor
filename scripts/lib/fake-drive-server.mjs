// Unit 26B: a fake Google Drive server for the tests of the Files table.
// It runs on a free loopback port and answers the subset of Google that the
// desktop Drive client uses:
// - the OAuth consent page (`/o/oauth2/v2/auth`), which answers at once
//   with a redirect to the loopback server of the app, with a code,
// - the token address (`/token`) for a code (with a PKCE check) and for a
//   refresh token, and the revoke address (`/revoke`). Unit 26B-logout:
//   the client sends no revoke any more. The route stays, so the tests
//   see a revoke that comes back (`revokedCount`),
// - Drive v3: `about`, `files` list, create, get, `alt=media`, update
//   (`trashed`), and delete,
// - the resumable upload: open a session, PUT chunks, 308 with `Range`, and
//   the status question `Content-Range: bytes */<total>`.
//
// The app reaches it through `X_EDITOR_TEST_DRIVE_BASE_URL`
// (`packages/desktop/src/main/drive-files/google-endpoints.ts`). No test
// reaches googleapis.com.
//
// Unit 26B-fix, F1: the server models the access rule of the drive.file
// scope. Each file keeps its Cloud project (the OAuth client id of the
// login that made it) and that login. A token sees only the files of its
// project, with any login of the same account.
//
// WHY no log of a request body or a header: the requests carry a client
// secret and tokens. The server keeps only the method and the path of each
// request (`requests`), for the checks. Test runs use fake client values.
import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"

export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder"

function newId(prefix) {
  return `${prefix}${randomBytes(12).toString("base64url").replace(/[^A-Za-z0-9]/g, "")}`
}

function base64Url(buffer) {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on("data", (chunk) => chunks.push(chunk))
    request.on("end", () => resolve(Buffer.concat(chunks)))
    request.on("error", reject)
  })
}

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, { "content-type": "application/json; charset=UTF-8", ...headers })
  response.end(JSON.stringify(value))
}

function driveError(response, status, reason, message = reason) {
  sendJson(response, status, { error: { code: status, message, errors: [{ reason, message }] } })
}

function fileJson(file) {
  return {
    kind: "drive#file",
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    size: file.bytes ? String(file.bytes.length) : undefined,
    createdTime: new Date(file.createdTime).toISOString(),
    trashed: file.trashed,
    parents: file.parents,
  }
}

// Reads the clauses of a Drive `q` text that the app sends:
// `name = '...'`, `mimeType = '...'`, and `trashed = false`.
export function parseDriveQuery(q) {
  const name = /name\s*=\s*'((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1") ?? null
  const mimeType = /mimeType\s*=\s*'((?:[^'\\]|\\.)*)'/.exec(q)?.[1] ?? null
  const notTrashed = /trashed\s*=\s*false/.test(q)
  return { name, mimeType, notTrashed }
}

export async function startFakeDriveServer(options = {}) {
  const state = {
    grantedScope: options.grantedScope ?? DRIVE_FILE_SCOPE,
    email: options.email ?? "test.user@example.com",
    denyConsent: false,
    invalidGrant: false,
    codes: new Map(),
    // Unit 26B-fix, F1: each refresh token and each access token belongs to
    // one login (`login-<n>`) of one OAuth client, that is one Cloud project.
    refreshTokens: new Map(),
    accessTokens: new Map(),
    logins: [],
    files: new Map(),
    sessions: new Map(),
    faults: [],
    requests: [],
    consentCount: 0,
    revokedCount: 0,
    putDelayMs: 0,
    trashedParent: options.trashedParent ?? "reject",
  }
  let baseUrl = ""
  // Each new file gets a later createdTime than the last one, so the order
  // "oldest first" of a list never depends on a tie in one millisecond.
  let lastCreatedTime = 0
  function nextCreatedTime() {
    lastCreatedTime = Math.max(Date.now(), lastCreatedTime + 1)
    return lastCreatedTime
  }

  function takeFault(method, path) {
    const index = state.faults.findIndex((fault) => (!fault.method || fault.method === method) && path.startsWith(fault.pathPrefix))
    if (index < 0) return null
    const fault = state.faults[index]
    fault.count -= 1
    if (fault.count <= 0) state.faults.splice(index, 1)
    return fault
  }

  // The login and the project of the access token of a request, or null.
  function authorized(request) {
    const header = request.headers["authorization"] ?? ""
    const match = /^Bearer (.+)$/.exec(header)
    if (!match) return null
    const entry = state.accessTokens.get(match[1])
    return entry !== undefined && entry.expiresAt > Date.now() ? entry : null
  }

  function issueAccessToken(owner) {
    const token = newId("fake-access-")
    state.accessTokens.set(token, { expiresAt: Date.now() + 3600_000, project: owner.project, login: owner.login })
    return token
  }

  // Unit 26B-fix, F1: the access rule of the drive.file scope. A token sees
  // only the files that its Cloud project made, with any login of the
  // account. A file of another project answers 404, the way Drive does.
  function visibleTo(file, caller) {
    return file.project === caller.project
  }

  async function handleOAuth(request, response, url) {
    if (url.pathname === "/o/oauth2/v2/auth") {
      const redirectUri = url.searchParams.get("redirect_uri") ?? ""
      const stateParam = url.searchParams.get("state") ?? ""
      if (!url.searchParams.get("client_id") || !/^http:\/\/127\.0\.0\.1:\d+/.test(redirectUri)) {
        response.writeHead(400, { "content-type": "text/plain" })
        response.end("bad consent request")
        return
      }
      state.consentCount += 1
      const target = new URL(redirectUri)
      if (state.denyConsent) {
        target.searchParams.set("error", "access_denied")
      } else {
        const code = newId("fake-code-")
        state.codes.set(code, { redirectUri, challenge: url.searchParams.get("code_challenge"), scope: state.grantedScope, project: url.searchParams.get("client_id") })
        target.searchParams.set("code", code)
        target.searchParams.set("scope", state.grantedScope)
      }
      target.searchParams.set("state", stateParam)
      response.writeHead(302, { location: target.toString() })
      response.end()
      return
    }
    const form = new URLSearchParams((await readBody(request)).toString("utf8"))
    if (url.pathname === "/token") {
      if (!form.get("client_id") || !form.get("client_secret")) return sendJson(response, 401, { error: "invalid_client" })
      if (form.get("grant_type") === "authorization_code") {
        const entry = state.codes.get(form.get("code") ?? "")
        state.codes.delete(form.get("code") ?? "")
        const verifier = form.get("code_verifier") ?? ""
        const challenge = base64Url(createHash("sha256").update(verifier).digest())
        if (!entry || entry.redirectUri !== form.get("redirect_uri") || entry.challenge !== challenge || entry.project !== form.get("client_id")) return sendJson(response, 400, { error: "invalid_grant" })
        const refreshToken = newId("fake-refresh-")
        const owner = { project: entry.project, login: `login-${state.logins.length + 1}` }
        state.logins.push(owner.login)
        state.refreshTokens.set(refreshToken, owner)
        return sendJson(response, 200, { access_token: issueAccessToken(owner), expires_in: 3599, refresh_token: refreshToken, scope: entry.scope, token_type: "Bearer" })
      }
      if (form.get("grant_type") === "refresh_token") {
        const owner = state.refreshTokens.get(form.get("refresh_token") ?? "")
        if (state.invalidGrant || !owner || owner.project !== form.get("client_id")) {
          return sendJson(response, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." })
        }
        return sendJson(response, 200, { access_token: issueAccessToken(owner), expires_in: 3599, scope: state.grantedScope, token_type: "Bearer" })
      }
      return sendJson(response, 400, { error: "unsupported_grant_type" })
    }
    if (url.pathname === "/revoke") {
      const token = form.get("token") ?? ""
      if (!state.refreshTokens.delete(token)) return sendJson(response, 400, { error: "invalid_token" })
      state.revokedCount += 1
      return sendJson(response, 200, {})
    }
    response.writeHead(404)
    response.end()
  }

  // Unit 26B-fix, F6: what an upload into a folder in the Drive trash does.
  // The behavior of real Drive is Not verified, so the server models both:
  // - "reject" (the default): 404 notFound, as for a deleted folder,
  // - "accept": the file goes into the folder, and it shows as trashed,
  //   the way Drive shows each file of a folder in the trash.
  function parentsExist(parents, caller) {
    return (parents ?? []).every((id) => {
      const parent = state.files.get(id)
      return parent && visibleTo(parent, caller) && (!parent.trashed || state.trashedParent === "accept") && parent.mimeType === FOLDER_MIME_TYPE
    })
  }

  function inTrashedFolder(parents) {
    return (parents ?? []).some((id) => state.files.get(id)?.trashed === true)
  }

  async function handleDrive(request, response, url, caller) {
    const path = url.pathname.slice("/drive/v3".length)
    if (path === "/about" && request.method === "GET") return sendJson(response, 200, { user: { emailAddress: state.email } })
    if (path === "/files" && request.method === "GET") {
      const query = parseDriveQuery(url.searchParams.get("q") ?? "")
      const files = [...state.files.values()]
        .filter((file) => visibleTo(file, caller) && (query.name === null || file.name === query.name) && (query.mimeType === null || file.mimeType === query.mimeType) && (!query.notTrashed || !file.trashed))
        .sort((a, b) => a.createdTime - b.createdTime)
      return sendJson(response, 200, { files: files.map(fileJson) })
    }
    if (path === "/files" && request.method === "POST") {
      const body = JSON.parse((await readBody(request)).toString("utf8") || "{}")
      const file = { id: newId("fakefolder"), name: body.name ?? "Untitled", mimeType: body.mimeType ?? "application/octet-stream", parents: body.parents ?? [], bytes: null, trashed: false, createdTime: nextCreatedTime(), project: caller.project, ownerLogin: caller.login }
      state.files.set(file.id, file)
      return sendJson(response, 200, fileJson(file))
    }
    const match = /^\/files\/([A-Za-z0-9_-]+)$/.exec(path)
    if (!match) return driveError(response, 404, "notFound")
    const file = state.files.get(match[1])
    if (!file || !visibleTo(file, caller)) return driveError(response, 404, "notFound", `File not found: ${match[1]}.`)
    if (request.method === "GET" && url.searchParams.get("alt") === "media") {
      response.writeHead(200, { "content-type": file.mimeType, "content-length": String(file.bytes?.length ?? 0) })
      response.end(file.bytes ?? Buffer.alloc(0))
      return
    }
    if (request.method === "GET") return sendJson(response, 200, fileJson(file))
    if (request.method === "PATCH") {
      const body = JSON.parse((await readBody(request)).toString("utf8") || "{}")
      if (typeof body.trashed === "boolean") file.trashed = body.trashed
      if (typeof body.name === "string") file.name = body.name
      return sendJson(response, 200, fileJson(file))
    }
    if (request.method === "DELETE") {
      state.files.delete(file.id)
      response.writeHead(204)
      response.end()
      return
    }
    return driveError(response, 405, "methodNotAllowed")
  }

  async function handleUpload(request, response, url, caller) {
    if (request.method === "POST" && url.searchParams.get("uploadType") === "resumable") {
      const metadata = JSON.parse((await readBody(request)).toString("utf8") || "{}")
      if (!parentsExist(metadata.parents, caller)) return driveError(response, 404, "notFound", "File not found: the parent folder.")
      const total = Number.parseInt(request.headers["x-upload-content-length"] ?? "-1", 10)
      const id = newId("session")
      state.sessions.set(id, { metadata, mimeType: request.headers["x-upload-content-type"] ?? metadata.mimeType ?? "application/octet-stream", total, chunks: [], offset: 0, project: caller.project, ownerLogin: caller.login })
      response.writeHead(200, { location: `${baseUrl}/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` })
      response.end()
      return
    }
    const uploadId = url.searchParams.get("upload_id") ?? ""
    const session = state.sessions.get(uploadId)
    if (request.method === "DELETE") {
      state.sessions.delete(uploadId)
      response.writeHead(499)
      response.end()
      return
    }
    if (request.method !== "PUT" || !session) return driveError(response, 404, "notFound", "No such upload session.")
    const body = await readBody(request)
    if (state.putDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.putDelayMs))
    const range = /^bytes (\*|(\d+)-(\d+))\/(\d+)$/.exec(request.headers["content-range"] ?? "")
    if (!range) return driveError(response, 400, "badContentRange")
    const total = Number.parseInt(range[4], 10)
    if (range[1] !== "*") {
      const first = Number.parseInt(range[2], 10)
      const last = Number.parseInt(range[3], 10)
      if (first !== session.offset || last - first + 1 !== body.length) return driveError(response, 400, "badContentRange")
      session.chunks.push(body)
      session.offset += body.length
      session.chunkCount = (session.chunkCount ?? 0) + 1
    }
    if (session.offset >= total) {
      const file = {
        id: newId("fakefile"),
        name: session.metadata.name ?? "Untitled",
        mimeType: session.mimeType,
        parents: session.metadata.parents ?? [],
        bytes: Buffer.concat(session.chunks),
        trashed: inTrashedFolder(session.metadata.parents),
        createdTime: nextCreatedTime(),
        chunkCount: session.chunkCount ?? 0,
        project: session.project,
        ownerLogin: session.ownerLogin,
      }
      state.files.set(file.id, file)
      state.sessions.delete(uploadId)
      return sendJson(response, 200, fileJson(file))
    }
    response.writeHead(308, session.offset > 0 ? { range: `bytes=0-${session.offset - 1}` } : {})
    response.end()
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    state.requests.push({ method: request.method, path: url.pathname })
    const fault = takeFault(request.method, url.pathname)
    if (fault) {
      if (fault.drop) {
        request.socket.destroy()
        return
      }
      // A fault of a PUT still takes the bytes of the chunk away, the way
      // a real network loses them, so the client must ask for the state.
      readBody(request).then(() => {
        if (fault.status === 403 || fault.status === 429) driveError(response, fault.status, fault.reason ?? "rateLimitExceeded")
        else driveError(response, fault.status, fault.reason ?? "backendError")
      })
      return
    }
    const run = async () => {
      if (url.pathname.startsWith("/o/oauth2/") || url.pathname === "/token" || url.pathname === "/revoke") return handleOAuth(request, response, url)
      const caller = authorized(request)
      if (!caller) return driveError(response, 401, "authError", "Invalid Credentials")
      if (url.pathname.startsWith("/drive/v3/")) return handleDrive(request, response, url, caller)
      if (url.pathname.startsWith("/upload/drive/v3/")) return handleUpload(request, response, url, caller)
      response.writeHead(404)
      response.end()
    }
    run().catch((error) => {
      if (!response.headersSent) driveError(response, 500, "internalError", error instanceof Error ? error.message : String(error))
    })
  })

  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(options.port ?? 0, "127.0.0.1", resolve)
  })
  const address = server.address()
  const port = typeof address === "object" && address !== null ? address.port : 0
  baseUrl = `http://127.0.0.1:${port}`

  return {
    baseUrl,
    port,
    state,
    // Adds a fault for the next `count` requests whose path starts with
    // `pathPrefix`: an HTTP error `status` with `reason`, or `drop: true`
    // for a closed connection with no answer.
    failNext(fault) {
      state.faults.push({ count: 1, ...fault })
    },
    // Ends every access token, so the next Drive call gets a 401.
    expireAccessTokens() {
      for (const entry of state.accessTokens.values()) entry.expiresAt = 0
    },
    setInvalidGrant(value) {
      state.invalidGrant = value
    },
    setGrantedScope(scope) {
      state.grantedScope = scope
    },
    setDenyConsent(value) {
      state.denyConsent = value
    },
    // Slows each chunk of a resumable upload, so a check can see the
    // progress between 0 and 100 percent.
    setPutDelay(ms) {
      state.putDelayMs = ms
    },
    // "reject" or "accept": see `parentsExist`.
    setTrashedParentMode(mode) {
      state.trashedParent = mode
    },
    files() {
      return [...state.files.values()]
    },
    file(id) {
      return state.files.get(id) ?? null
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
    },
  }
}
