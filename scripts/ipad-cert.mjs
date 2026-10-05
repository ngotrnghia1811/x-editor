#!/usr/bin/env node
// Unit 26C-1: makes the TLS certificate of the iPad web app with mkcert.
// `lib/ipad-cert-core.mjs` holds every rule and the reasons.
//
// Example for the installed app on this Mac:
//   node scripts/ipad-cert.mjs --user-data-dir "$HOME/Library/Application Support/@x-editor/desktop"
// Then turn "Act as hub" off and on in the app, or restart the app.

import path from "node:path"
import { fileURLToPath } from "node:url"
import { IPAD_CERT_USAGE, parseIpadCertArgs, runIpadCert } from "./lib/ipad-cert-core.mjs"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const parsed = parseIpadCertArgs(process.argv.slice(2))
if ("help" in parsed) {
  console.log(IPAD_CERT_USAGE)
  process.exit(0)
}
if ("error" in parsed) {
  console.error(`${parsed.error}\n\n${IPAD_CERT_USAGE}`)
  process.exit(2)
}

try {
  const result = await runIpadCert(parsed, { repoRoot: REPO_ROOT, log: (line) => console.log(line) })
  console.log(`Wrote ${result.files.join(", ")} (mode 600).`)
  console.log(`Names: ${result.names.join(", ")}`)
  console.log(`Valid until ${result.expiresAt} (${result.days} days, Apple accepts 825 days or fewer).`)
  console.log(`CA: ${result.caSubject}, SHA-256 ${result.caFingerprint256}`)
  console.log("The CA key stayed in the CAROOT folder. This tool did not run mkcert -install.")
  console.log("Next: turn Act as hub off and on in the app, then open the setup page on the iPad.")
} catch (error) {
  console.error(`ipad-cert: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
