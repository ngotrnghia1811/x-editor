import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { driveFileSchemeUrl, driveIdFromSchemeUrl, placeholderSvg, schemeResponseHeaders } from "../src/main/drive-files/drive-file-scheme"
import { backoffDelayMs, DriveFilesError, kindForStatus, readErrorReason, withRetry } from "../src/main/drive-files/drive-errors"
import { safeFileName, uniqueDownloadPath } from "../src/main/drive-files/download-target"
import { createFileCache } from "../src/main/drive-files/file-cache"
import { GOOGLE_ENDPOINTS, resolveGoogleEndpoints, TEST_DRIVE_BASE_URL_VARIABLE } from "../src/main/drive-files/google-endpoints"
import { buildConsentUrl, hasDriveFileScope } from "../src/main/drive-files/google-oauth"
import { parseOAuthClientEnv, parseOAuthClientJson, resolveOAuthClient } from "../src/main/drive-files/oauth-client-config"
import { contentRange, nextOffsetFromRange } from "../src/main/drive-files/resumable-upload"
import { loadDriveToken, saveDriveToken, type TokenCipher } from "../src/main/drive-files/token-store"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "x-editor-drive-units-"))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("Google addresses", () => {
  it("uses Google with no test variable", () => {
    expect(resolveGoogleEndpoints({})).toEqual({ ok: true, endpoints: GOOGLE_ENDPOINTS })
  })

  it("accepts only a loopback http address with a port for a test run", () => {
    const fake = resolveGoogleEndpoints({ [TEST_DRIVE_BASE_URL_VARIABLE]: "http://127.0.0.1:4555" })
    expect(fake.ok && fake.endpoints.driveUploadUrl).toBe("http://127.0.0.1:4555/upload/drive/v3")
    expect(fake.ok && fake.endpoints.test).toBe(true)
    for (const bad of ["https://evil.example:443", "http://192.0.2.5:4000", "http://127.0.0.1", "not a url"]) {
      expect(resolveGoogleEndpoints({ [TEST_DRIVE_BASE_URL_VARIABLE]: bad }).ok).toBe(false)
    }
  })

  it("asks for drive.file only, offline, with consent and PKCE", () => {
    const url = new URL(buildConsentUrl(GOOGLE_ENDPOINTS, "id", "http://127.0.0.1:5000", "state1", "challenge1"))
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/drive.file")
    expect(url.searchParams.get("access_type")).toBe("offline")
    expect(url.searchParams.get("prompt")).toBe("consent")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(hasDriveFileScope("openid https://www.googleapis.com/auth/drive.file")).toBe(true)
    expect(hasDriveFileScope("https://www.googleapis.com/auth/drive.appdata")).toBe(false)
  })
})

describe("Drive errors", () => {
  it("gives each status and reason its kind", () => {
    expect(kindForStatus(403, "storageQuotaExceeded")).toBe("quota")
    expect(kindForStatus(403, "userRateLimitExceeded")).toBe("rate-limit")
    expect(kindForStatus(403, "rateLimitExceeded")).toBe("rate-limit")
    expect(kindForStatus(429, null)).toBe("rate-limit")
    expect(kindForStatus(503, null)).toBe("server")
    expect(kindForStatus(401, "authError")).toBe("auth")
    expect(kindForStatus(404, "notFound")).toBe("not-found")
    expect(kindForStatus(403, "forbidden")).toBe("other")
    expect(readErrorReason({ error: { errors: [{ reason: "notFound" }] } })).toBe("notFound")
    expect(readErrorReason({ error: "invalid_grant" })).toBe("invalid_grant")
  })

  it("waits 2^n seconds plus a random part, at most 32 seconds", () => {
    expect(backoffDelayMs(0, () => 0)).toBe(1000)
    expect(backoffDelayMs(3, () => 0.5)).toBe(8500)
    expect(backoffDelayMs(10, () => 0)).toBe(32_000)
  })

  it("retries only a retryable failure", async () => {
    let calls = 0
    const waits: number[] = []
    const result = await withRetry(
      async () => {
        calls += 1
        if (calls < 3) throw new DriveFilesError("server", "x", 503)
        return "done"
      },
      { sleep: async (ms) => void waits.push(ms), random: () => 0 },
    )
    expect(result).toBe("done")
    expect(waits).toEqual([1000, 2000])
    let quotaCalls = 0
    await expect(
      withRetry(async () => {
        quotaCalls += 1
        throw new DriveFilesError("quota", "full", 403)
      }),
    ).rejects.toThrow("full")
    expect(quotaCalls).toBe(1)
  })
})

describe("resumable upload headers", () => {
  it("reads the Range header of a 308 answer", () => {
    expect(nextOffsetFromRange(null)).toBe(0)
    expect(nextOffsetFromRange("bytes=0-262143")).toBe(262_144)
  })

  it("writes the Content-Range of a chunk and of a status question", () => {
    expect(contentRange(0, 262_144, 600_000)).toBe("bytes 0-262143/600000")
    expect(contentRange(600_000, 0, 600_000)).toBe("bytes */600000")
  })
})

describe("OAuth client file", () => {
  it("reads the file of install-fleet and the file of the Google console", () => {
    expect(parseOAuthClientJson('{"client_id":"a","client_secret":"b"}')).toEqual({ clientId: "a", clientSecret: "b" })
    expect(parseOAuthClientJson('{"installed":{"client_id":"a","client_secret":"b"}}')).toEqual({ clientId: "a", clientSecret: "b" })
    expect(parseOAuthClientJson('{"client_id":"a"}')).toBeNull()
    expect(parseOAuthClientJson("not json")).toBeNull()
  })

  it("reads only the two values of a .env text", () => {
    expect(parseOAuthClientEnv("X_EDITOR_DRIVE=1\nX_EDITOR_GOOGLE_CLIENT_ID=a\nX_EDITOR_GOOGLE_CLIENT_SECRET=b\n")).toEqual({ clientId: "a", clientSecret: "b" })
    expect(parseOAuthClientEnv("X_EDITOR_DRIVE=1\n")).toBeNull()
  })

  it("takes the environment first, then the userData file, then the .env of the repository", async () => {
    const userDataDir = path.join(dir, "user-data")
    const envPath = path.join(dir, ".env")
    await writeFile(envPath, "X_EDITOR_GOOGLE_CLIENT_ID=repo\nX_EDITOR_GOOGLE_CLIENT_SECRET=repo-secret\n")
    const fromRepo = await resolveOAuthClient({ env: {}, userDataDir, repositoryEnvPath: envPath })
    expect(fromRepo.ok && fromRepo.source).toBe("repository-env")
    // An installed app never reads the .env file.
    expect((await resolveOAuthClient({ env: {}, userDataDir, repositoryEnvPath: null })).ok).toBe(false)
    await import("node:fs/promises").then((fs) => fs.mkdir(userDataDir, { recursive: true }))
    await writeFile(path.join(userDataDir, "google-oauth-client.json"), '{"client_id":"file","client_secret":"file-secret"}')
    const fromFile = await resolveOAuthClient({ env: {}, userDataDir, repositoryEnvPath: envPath })
    expect(fromFile.ok && fromFile.client.clientId).toBe("file")
    const fromEnv = await resolveOAuthClient({
      env: { X_EDITOR_GOOGLE_CLIENT_ID: "env", X_EDITOR_GOOGLE_CLIENT_SECRET: "env-secret" },
      userDataDir,
      repositoryEnvPath: envPath,
    })
    expect(fromEnv.ok && fromEnv.source).toBe("environment")
  })
})

describe("token file", () => {
  const token = { refreshToken: "r1", accessToken: "a1", expiresAt: 5, scope: "https://www.googleapis.com/auth/drive.file", email: "u@example.com" }

  it("keeps an encrypted token with mode 600, and the encrypted file holds no token text", async () => {
    const cipher: TokenCipher = {
      protection: "safe-storage",
      encrypt: (text) => Buffer.from(text, "utf8").reverse(),
      decrypt: (data) => Buffer.from(data).reverse().toString("utf8"),
    }
    await saveDriveToken(dir, token, cipher)
    const filePath = path.join(dir, "google-drive-token.json")
    expect((await stat(filePath)).mode & 0o777).toBe(0o600)
    expect(await readFile(filePath, "utf8")).not.toContain("r1")
    expect(await loadDriveToken(dir, cipher)).toEqual({ kind: "token", token, protection: "safe-storage" })
  })

  it("names an encrypted token that this system cannot decrypt", async () => {
    const cipher: TokenCipher = { protection: "safe-storage", encrypt: (text) => Buffer.from(text), decrypt: () => { throw new Error("denied") } }
    await saveDriveToken(dir, token, cipher)
    expect((await loadDriveToken(dir, cipher)).kind).toBe("unreadable")
    expect((await loadDriveToken(path.join(dir, "none"), cipher)).kind).toBe("none")
  })
})

describe("download names and the image scheme", () => {
  it("makes a safe name and the first free name", async () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd")
    expect(safeFileName("...")).toBe("download")
    const taken = new Set([path.join(dir, "a.txt"), path.join(dir, "a (1).txt")])
    expect(await uniqueDownloadPath(dir, "a.txt", async (candidate) => taken.has(candidate))).toBe(path.join(dir, "a (2).txt"))
    expect(await uniqueDownloadPath(dir, "README", async () => false)).toBe(path.join(dir, "README"))
  })

  // Unit 26B-fix, F9: an SVG from Drive can hold a script. The headers
  // keep any answer of the scheme from running one, even when a page
  // opens the address as a document.
  it("sends a Content-Security-Policy with sandbox and nosniff with each answer of the scheme", () => {
    expect(schemeResponseHeaders("image/svg+xml")).toEqual({
      "content-type": "image/svg+xml",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    })
    expect(schemeResponseHeaders("image/png")["content-security-policy"]).toBe("default-src 'none'; sandbox")
  })

  it("reads the Drive id of a scheme address only", () => {
    expect(driveIdFromSchemeUrl(driveFileSchemeUrl("abc_DEF-123"))).toBe("abc_DEF-123")
    expect(driveIdFromSchemeUrl("x-editor-file://drive/a%2Fb")).toBeNull()
    expect(driveIdFromSchemeUrl("x-editor-file://other/abc")).toBeNull()
    expect(driveIdFromSchemeUrl("https://drive/abc")).toBeNull()
    expect(placeholderSvg("a < b")).toContain("a &lt; b")
  })
})

describe("file cache", () => {
  it("removes the entries that the app used longest ago when the total is too large", async () => {
    const cache = createFileCache(path.join(dir, "cache"), 10)
    await cache.put("first", new Uint8Array(6), "image/png")
    await new Promise((resolve) => setTimeout(resolve, 20))
    await cache.put("second", new Uint8Array(6), "image/png")
    expect(await cache.get("first")).toBeNull()
    expect((await cache.get("second"))?.mimeType).toBe("image/png")
    expect(await cache.sizeBytes()).toBe(6)
    expect(await cache.get("../escape")).toBeNull()
    await cache.clear()
    expect(await cache.sizeBytes()).toBe(0)
  })
})
