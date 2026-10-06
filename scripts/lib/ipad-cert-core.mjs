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
  "  --caroot <folder>         The CAROOT of mkcert. Default: the CAROOT variable, or the CAROOT of mkcert on this Mac.",
  "",
  "The tool refuses a CAROOT inside the repository. On macOS, when XDG_DATA_HOME",
  "points inside the repository and no CAROOT is set, it uses",
  `${JSON.stringify("$HOME/Library/Application Support/mkcert")}, the CAROOT of a normal Terminal.`,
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

/**
 * The CAROOT folder that keeps the CA key out of any repository: the
 * default of mkcert for a normal Terminal on each system.
 */
export function safeCaroot(platform, home) {
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "mkcert")
  return path.join(home, ".local", "share", "mkcert")
}

/**
 * `true` when `child` is `parent` or a folder inside it. On macOS the file
 * system ignores case, so the compare does too.
 */
export function isInsideFolder(child, parent, platform = process.platform) {
  const fold = (value) => (platform === "darwin" ? value.toLowerCase() : value)
  const inner = fold(path.resolve(child))
  const outer = fold(path.resolve(parent))
  return inner === outer || inner.startsWith(outer + path.sep)
}

/**
 * Unit 27A: the CAROOT to pass to mkcert, before mkcert runs. Returns
 * `{ caroot, source }`, where `caroot` is null when mkcert keeps its own
 * default. WHY: opencode sets XDG_DATA_HOME to a folder inside the
 * repository, and mkcert then made its CA (with the CA key) there.
 */
export function chooseCaroot({ optionCaroot, env, platform, home, repoRoot }) {
  if (optionCaroot) return { caroot: path.resolve(optionCaroot), source: "--caroot" }
  if (env.CAROOT) return { caroot: path.resolve(env.CAROOT), source: "the CAROOT variable" }
  if (platform === "darwin" && repoRoot && env.XDG_DATA_HOME && isInsideFolder(env.XDG_DATA_HOME, repoRoot, platform)) {
    return { caroot: safeCaroot(platform, home), source: "XDG_DATA_HOME points inside the repository, so the tool uses the CAROOT of a normal Terminal" }
  }
  return { caroot: null, source: "mkcert -CAROOT" }
}

/** The message of a refused CAROOT inside the repository. */
export function carootInRepoMessage(caroot, repoRoot, platform, home) {
  const safe = safeCaroot(platform, home)
  return [
    `The mkcert CA folder (CAROOT) ${caroot} is inside the repository ${path.resolve(repoRoot)}, and a CA key there can reach a commit. The tool did not run mkcert.`,
    `Keep the CA in ${safe}. Run the tool again with that folder, for example:`,
    `  CAROOT="${safe}" node scripts/ipad-cert.mjs --user-data-dir "$HOME/Library/Application Support/@x-editor/desktop"`,
  ].join("\n")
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
export async function runIpadCert(
  options,
  { env = process.env, exec = defaultExec, now = Date.now(), repoRoot = null, log = () => {}, platform = process.platform, home = os.homedir() } = {},
) {
  const dest = destinationFolder(options)
  if (repoRoot) {
    const root = path.resolve(repoRoot)
    if (dest === root || dest.startsWith(root + path.sep)) throw new Error(`The destination ${dest} is inside the repository. Use a folder outside it, so no key file can reach a commit.`)
  }
  // Unit 27A: the CAROOT check comes before any run of mkcert that can
  // write. `mkcert -version` and `mkcert -CAROOT` only print.
  const chosen = chooseCaroot({ optionCaroot: options.caroot, env, platform, home, repoRoot })
  if (repoRoot && chosen.caroot && isInsideFolder(chosen.caroot, repoRoot, platform)) throw new Error(carootInRepoMessage(chosen.caroot, repoRoot, platform, home))
  const mkcert = options.mkcert ?? (existsSync(DEFAULT_MKCERT) ? DEFAULT_MKCERT : "mkcert")
  const mkcertEnv = { ...env, ...(chosen.caroot ? { CAROOT: chosen.caroot } : {}) }
  if (chosen.caroot && chosen.source !== "--caroot" && chosen.source !== "the CAROOT variable") log(`${chosen.source}: CAROOT=${chosen.caroot}`)
  let version
  try {
    version = exec(mkcert, ["-version"], mkcertEnv).trim()
  } catch (error) {
    throw new Error(`mkcert did not run (${mkcert}): ${error instanceof Error ? error.message : String(error)}. Install it with: brew install mkcert`)
  }
  const caroot = exec(mkcert, ["-CAROOT"], mkcertEnv).trim()
  if (!caroot) throw new Error("mkcert named no CAROOT folder.")
  // The folder that mkcert itself names, for example from XDG_DATA_HOME on
  // Linux. The tool stops before mkcert makes a CA there.
  if (repoRoot && isInsideFolder(caroot, repoRoot, platform)) throw new Error(carootInRepoMessage(caroot, repoRoot, platform, home))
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
