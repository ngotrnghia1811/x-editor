// Unit 26C-1: a test certificate authority and a leaf certificate for the
// checks of the iPad web app (the TLS listener of the hub on port 17018).
//
// WHY openssl and not mkcert: the unit tests and `pnpm verify-desktop` run
// on all three machines, and only this Mac has mkcert. macOS ships
// LibreSSL 3.3.6 (my-mini), and Ubuntu and Homebrew ship OpenSSL 3. Both
// read the configuration file below the same way.
//
// Every file goes into a new temporary folder that the caller removes. The
// key of the test CA never leaves that folder. No test touches the mkcert
// CA of the user (`mkcert -CAROOT`).

import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

function isIp(name) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(":")
}

/**
 * Makes a test CA and a leaf certificate for `names` in a new temporary
 * folder. Returns the PEM texts and the folder. `days` sets the validity
 * of the leaf. The caller must call `remove()`.
 */
export function createTestTls({ names = ["localhost", "127.0.0.1"], days = 30, openssl = "openssl" } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "x-editor-test-tls-"))
  const config = path.join(dir, "openssl.cnf")
  const altNames = names.map((name, index) => `${isIp(name) ? "IP" : "DNS"}.${index + 1} = ${name}`).join("\n")
  writeFileSync(
    config,
    [
      "[req]",
      "distinguished_name = dn",
      "prompt = no",
      "[dn]",
      "CN = x-editor test",
      "[v3_ca]",
      "basicConstraints = critical, CA:TRUE",
      "keyUsage = critical, keyCertSign, cRLSign",
      "subjectKeyIdentifier = hash",
      "[v3_leaf]",
      "basicConstraints = critical, CA:FALSE",
      "keyUsage = critical, digitalSignature, keyEncipherment",
      "extendedKeyUsage = serverAuth",
      "subjectAltName = @alt",
      "[alt]",
      altNames,
      "",
    ].join("\n"),
  )
  const run = (args) => execFileSync(openssl, args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] })
  try {
    run(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca-key.pem", "-out", "ca.pem", "-days", String(days + 1), "-subj", "/CN=x-editor test CA", "-config", config, "-extensions", "v3_ca"])
    run(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", "key.pem", "-out", "leaf.csr", "-subj", "/CN=x-editor test leaf", "-config", config])
    run(["x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca-key.pem", "-set_serial", `0x${Date.now().toString(16)}`, "-days", String(days), "-extfile", config, "-extensions", "v3_leaf", "-out", "cert.pem"])
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr) : ""
    throw new Error(`openssl could not make the test certificates: ${stderr.trim() || String(error)}`)
  }
  return {
    dir,
    caPem: readFileSync(path.join(dir, "ca.pem"), "utf-8"),
    certPem: readFileSync(path.join(dir, "cert.pem"), "utf-8"),
    keyPem: readFileSync(path.join(dir, "key.pem"), "utf-8"),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  }
}
