import { createPrivateKey, X509Certificate } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { certificateNames, type CertificateNames } from "@x-editor/hub"

// Unit 26C-1: the certificate of the iPad web app. `scripts/ipad-cert.mjs`
// writes three files into `<userData>/ipad-tls/` with mode 600:
// - `cert.pem`, the leaf certificate for the names of this Mac,
// - `key.pem`, the private key of the leaf,
// - `ca.pem`, the public CA certificate, for the setup page.
// The private key of the CA never comes here. Deliberately independent of
// `electron`, so `tests/web-app.test.ts` runs it under plain Node.

export const WEB_APP_TLS_FOLDER_NAME = "ipad-tls"
export const WEB_APP_CERT_FILE = "cert.pem"
export const WEB_APP_KEY_FILE = "key.pem"
export const WEB_APP_CA_FILE = "ca.pem"
// The default port of the TLS listener (decision 4 of unit 26C-1).
export const DEFAULT_WEB_APP_PORT = 17018
// The OID of the serverAuth extended key usage.
const SERVER_AUTH_OID = "1.3.6.1.5.5.7.3.1"

export interface WebAppTls {
  key: string
  cert: string
  // Null when the folder has no `ca.pem`. The web app still runs, and the
  // setup page says that the CA file is missing.
  caPem: string | null
  names: CertificateNames
  expiresAt: string
}

export type WebAppTlsResult = { ok: true; tls: WebAppTls } | { ok: false; reason: string }

// The command that makes the files, for the text of Settings.
export function certificateCommand(userDataDir: string): string {
  return `node scripts/ipad-cert.mjs --user-data-dir "${userDataDir}"`
}

async function readOptional(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf-8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

// Reads and checks the files. Never throws: each problem gives a reason
// for Settings, and the hub keeps its plain port.
export async function readWebAppTls(dir: string, now: number = Date.now(), platform: NodeJS.Platform = process.platform): Promise<WebAppTlsResult> {
  const remedy = `Make one on this Mac in the x-editor repository with: ${certificateCommand(path.dirname(dir))}`
  let cert: string | null
  let key: string | null
  let caPem: string | null
  try {
    cert = await readOptional(path.join(dir, WEB_APP_CERT_FILE))
    key = await readOptional(path.join(dir, WEB_APP_KEY_FILE))
    caPem = await readOptional(path.join(dir, WEB_APP_CA_FILE))
  } catch (error) {
    return { ok: false, reason: `The certificate files in ${dir} could not be read (${(error as NodeJS.ErrnoException).code ?? String(error)}).` }
  }
  if (cert === null || key === null) {
    return { ok: false, reason: `No certificate for the iPad web app: ${dir} has no ${cert === null ? WEB_APP_CERT_FILE : WEB_APP_KEY_FILE}. ${remedy}` }
  }
  if (platform !== "win32") {
    const mode = (await stat(path.join(dir, WEB_APP_KEY_FILE))).mode & 0o777
    if ((mode & 0o077) !== 0) {
      return { ok: false, reason: `The key file ${path.join(dir, WEB_APP_KEY_FILE)} can be read by other users (mode ${mode.toString(8)}). Run: chmod 600 "${path.join(dir, WEB_APP_KEY_FILE)}"` }
    }
  }
  let x509: X509Certificate
  try {
    x509 = new X509Certificate(cert)
  } catch {
    return { ok: false, reason: `The file ${path.join(dir, WEB_APP_CERT_FILE)} is not a certificate. ${remedy}` }
  }
  let matches = false
  try {
    matches = x509.checkPrivateKey(createPrivateKey(key))
  } catch {
    matches = false
  }
  if (!matches) return { ok: false, reason: `The key in ${dir} does not belong to the certificate. ${remedy}` }
  const validFrom = Date.parse(x509.validFrom)
  const validTo = Date.parse(x509.validTo)
  if (Number.isFinite(validFrom) && validFrom > now) return { ok: false, reason: `The certificate of the iPad web app is valid only from ${new Date(validFrom).toISOString().slice(0, 10)}. Check the clock of this Mac.` }
  if (!Number.isFinite(validTo) || validTo <= now) return { ok: false, reason: `The certificate of the iPad web app ended on ${Number.isFinite(validTo) ? new Date(validTo).toISOString().slice(0, 10) : "an unknown date"}. ${remedy}` }
  const usages = x509.keyUsage
  if (Array.isArray(usages) && !usages.includes(SERVER_AUTH_OID)) {
    return { ok: false, reason: `The certificate of the iPad web app is not for a server (no serverAuth). ${remedy}` }
  }
  const names = certificateNames(x509.subjectAltName)
  if (names.dns.length + names.ips.length === 0) return { ok: false, reason: `The certificate of the iPad web app names no host. ${remedy}` }
  return { ok: true, tls: { key, cert, caPem, names, expiresAt: new Date(validTo).toISOString() } }
}
