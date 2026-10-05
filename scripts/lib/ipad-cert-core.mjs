// Unit 26C-1: the rules of `scripts/ipad-cert.mjs`, the certificate tool of
// the iPad web app. Pure functions and one `runIpadCert` with every effect
// as an option, so `packages/hub/tests/ipad-cert-core.test.ts` runs it with
// a temporary CAROOT and a temporary destination.
//
// The trust model (ADR 0001, Decision 11):
// - mkcert makes a local CA in its CAROOT folder on this Mac, and a leaf
//   certificate for the names of this Mac, signed by that CA.
// - The tool never runs `mkcert -install`: the user chose to keep the CA
//   out of the trust store of the Mac.
// - The tool reads only the public CA certificate (`rootCA.pem`). It never
//   reads, copies, or prints the CA key (`rootCA-key.pem`).
// - The iPad trusts the CA through a profile from the setup page of the hub.

import { execFileSync } from "node:child_process"
import { X509Certificate, createPrivateKey } from "node:crypto"
import { existsSync } from "node:fs"
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// The names of this Mac (decision 3 of unit 26C-1).
export const DEFAULT_CERT_NAMES = ["my-mac.local", "192.0.2.14", "localhost"]
// The folder in the user data folder of the app that the hub reads
// (`packages/desktop/src/main/web-app/web-app-tls.ts`).
export const IPAD_TLS_FOLDER_NAME = "ipad-tls"
export const DEFAULT_MKCERT = "/opt/homebrew/bin/mkcert"
// Apple accepts a TLS server certificate with a validity of 825 days or
// fewer (https://support.apple.com/en-us/103769).
export const MAX_LEAF_DAYS = 825
const SERVER_AUTH_OID = "1.3.6.1.5.5.7.3.1"
const DAY_MS = 24 * 60 * 60 * 1000

export const IPAD_CERT_USAGE = [
  "Usage: node scripts/ipad-cert.mjs (--user-data-dir <folder> | --dest <folder>) [options]",
  "",
  "Makes the TLS certificate of the iPad web app with mkcert, and writes",
  "cert.pem, key.pem, and ca.pem (the public CA certificate) with mode 600.",
  "It never runs mkcert -install, and it never reads the CA key.",
  "",
  "Options:",
  "  --user-data-dir <folder>  The user data folder of the app. The files go into <folder>/ipad-tls.",
  "  --dest <folder>           The folder of the files.",
  `  --names <a,b,c>           The names of the hub. Default: ${DEFAULT_CERT_NAMES.join(",")}.`,
  `  --mkcert <path>           The mkcert program. Default: ${DEFAULT_MKCERT}, or mkcert on the PATH.`,
  "  --caroot <folder>         The CAROOT of mkcert. Default: the CAROOT of mkcert on this Mac.",
  "  --help                    Show this text.",
].join("\n")

/**
 * Reads the arguments. Returns `{ help: true }`, `{ error }`, or the options.
 */
export function parseIpadCertArgs(argv) {
  const options = { dest: null, userDataDir: null, names: [...DEFAULT_CERT_NAMES], mkcert: null, caroot: null }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = () => {
      const next = argv[index + 1]
      index += 1
      return next
    }
    if (arg === "--help" || arg === "-h") return { help: true }
    if (arg === "--dest" || arg === "--user-data-dir" || arg === "--names" || arg === "--mkcert" || arg === "--caroot") {
      const next = value()
      if (next === undefined || next.startsWith("--") || next.trim() === "") return { error: `${arg} needs a value.` }
      if (arg === "--dest") options.dest = next
      else if (arg === "--user-data-dir") options.userDataDir = next
      else if (arg === "--mkcert") options.mkcert = next
      else if (arg === "--caroot") options.caroot = next
      else options.names = next.split(",").map((name) => name.trim()).filter((name) => name.length > 0)
      continue
    }
    return { error: `Unknown option: ${arg}` }
  }
  if ((options.dest === null) === (options.userDataDir === null)) return { error: "Give exactly one of --user-data-dir and --dest." }
  if (options.names.length === 0) return { error: "--names needs at least one name." }
  for (const name of options.names) {
    if (!/^[A-Za-z0-9.:-]+$/.test(name)) return { error: `The name ${JSON.stringify(name)} is not a host name or an IP address.` }
  }
  return options
}

export function destinationFolder(options) {
  return path.resolve(options.dest ?? path.join(options.userDataDir, IPAD_TLS_FOLDER_NAME))
}

function isIp(name) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(":")
}

/**
 * The problems of a leaf certificate for the iPad, or an empty list. The
 * rules: it names each host, it is for a server, it is signed by the CA,
 * the key belongs to it, and it is valid for `MAX_LEAF_DAYS` or fewer.
 */
export function leafCertificateProblems({ certPem, keyPem, caPem, names, now = Date.now() }) {
  const problems = []
  let leaf
  let ca
  try {
    leaf = new X509Certificate(certPem)
    ca = new X509Certificate(caPem)
  } catch (error) {
    return [`a certificate does not parse: ${error instanceof Error ? error.message : String(error)}`]
  }
  const san = (leaf.subjectAltName ?? "").split(",").map((part) => part.trim().toLowerCase())
  for (const name of names) {
    const wanted = `${isIp(name) ? "ip address" : "dns"}:${name.toLowerCase()}`
    if (!san.includes(wanted)) problems.push(`SubjectAltName has no ${wanted}`)
  }
  if (!Array.isArray(leaf.keyUsage) || !leaf.keyUsage.includes(SERVER_AUTH_OID)) problems.push("the extended key usage has no serverAuth")
  if (!leaf.checkIssued(ca) || !leaf.verify(ca.publicKey)) problems.push("the CA did not sign the certificate")
  try {
    if (!leaf.checkPrivateKey(createPrivateKey(keyPem))) problems.push("the key does not belong to the certificate")
  } catch {
    problems.push("the key does not parse")
  }
  const from = Date.parse(leaf.validFrom)
  const to = Date.parse(leaf.validTo)
  const days = (to - from) / DAY_MS
  if (!(days > 0) || days > MAX_LEAF_DAYS) problems.push(`the certificate is valid for ${days.toFixed(1)} days, and Apple accepts ${MAX_LEAF_DAYS} days or fewer`)
  if (to <= now) problems.push("the certificate ended already")
  return problems
}

async function writePrivateFile(folder, name, text) {
  const target = path.join(folder, name)
  const partial = `${target}.partial`
  await writeFile(partial, text, { mode: 0o600 })
  await chmod(partial, 0o600)
  await rename(partial, target)
  await chmod(target, 0o600)
}

function defaultExec(command, args, env) {
  return execFileSync(command, args, { env, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] })
}

/**
 * Makes the certificate and writes the three files. Returns the facts for
 * the summary. Throws an `Error` with a plain message for each failure.
 * `repoRoot`: the tool refuses a destination inside the repository, so no
 * key file can reach a commit.
 */
export async function runIpadCert(options, { env = process.env, exec = defaultExec, now = Date.now(), repoRoot = null, log = () => {} } = {}) {
  const dest = destinationFolder(options)
  if (repoRoot) {
    const root = path.resolve(repoRoot)
    if (dest === root || dest.startsWith(root + path.sep)) throw new Error(`The destination ${dest} is inside the repository. Use a folder outside it, so no key file can reach a commit.`)
  }
  const mkcert = options.mkcert ?? (existsSync(DEFAULT_MKCERT) ? DEFAULT_MKCERT : "mkcert")
  const mkcertEnv = { ...env, ...(options.caroot ? { CAROOT: path.resolve(options.caroot) } : {}) }
  let version
  try {
    version = exec(mkcert, ["-version"], mkcertEnv).trim()
  } catch (error) {
    throw new Error(`mkcert did not run (${mkcert}): ${error instanceof Error ? error.message : String(error)}. Install it with: brew install mkcert`)
  }
  const caroot = exec(mkcert, ["-CAROOT"], mkcertEnv).trim()
  if (!caroot) throw new Error("mkcert named no CAROOT folder.")
  log(`mkcert ${version}, CAROOT ${caroot}`)

  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-ipad-cert-"))
  try {
    await chmod(work, 0o700)
    const certFile = path.join(work, "cert.pem")
    const keyFile = path.join(work, "key.pem")
    // No `-install`: the CA stays out of the trust store of this Mac.
    try {
      exec(mkcert, ["-cert-file", certFile, "-key-file", keyFile, ...options.names], mkcertEnv)
    } catch (error) {
      const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr).trim() : ""
      throw new Error(`mkcert could not make the certificate: ${stderr || (error instanceof Error ? error.message : String(error))}`)
    }
    const certPem = await readFile(certFile, "utf-8")
    const keyPem = await readFile(keyFile, "utf-8")
    // The public CA certificate only. The CA key stays where it is.
    const caPem = await readFile(path.join(caroot, "rootCA.pem"), "utf-8")
    const problems = leafCertificateProblems({ certPem, keyPem, caPem, names: options.names, now })
    if (problems.length > 0) throw new Error(`The new certificate is not fit for the iPad: ${problems.join("; ")}.`)

    await mkdir(dest, { recursive: true, mode: 0o700 })
    await chmod(dest, 0o700)
    await writePrivateFile(dest, "cert.pem", certPem)
    await writePrivateFile(dest, "key.pem", keyPem)
    await writePrivateFile(dest, "ca.pem", caPem)

    const leaf = new X509Certificate(certPem)
    const ca = new X509Certificate(caPem)
    const from = Date.parse(leaf.validFrom)
    const to = Date.parse(leaf.validTo)
    return {
      dest,
      caroot,
      mkcertVersion: version,
      names: options.names,
      expiresAt: new Date(to).toISOString(),
      days: Math.round(((to - from) / DAY_MS) * 10) / 10,
      caSubject: ca.subject.replace(/\n/g, ", "),
      caFingerprint256: ca.fingerprint256,
      files: ["cert.pem", "key.pem", "ca.pem"].map((name) => path.join(dest, name)),
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
