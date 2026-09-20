#!/usr/bin/env node
import { pathToFileURL } from "node:url"

// WHY 20.19.0, not the 20.12.0 that first comes to mind: Ubuntu 24.04
// ships Node.js 18.19.1 by default, and `pnpm dev` fails on it with
// `SyntaxError: The requested module 'node:util' does not provide an
// export named 'styleText'`, thrown from `rolldown@1.2.8`, the bundler
// behind the editor's Vite dev server. `node:util`'s `styleText` export
// was added in Node 20.12.0 (nodejs.org's v20.12.0 release notes), but
// the installed `rolldown@1.2.8` package's own `package.json` declares
// `"engines": { "node": "^20.19.0 || >=22.12.0" }`, a stricter floor
// inside the 20.x line. 20.19.0 satisfies both checks at once.
export const MINIMUM_NODE_VERSION = "20.19.0"

function parseVersion(version) {
  // Node ships pre-release strings too, for example an alpha build under
  // the new one-release-per-year schedule ("27.0.0-alpha.1"). Stripping
  // everything from the first "-" onward keeps the numeric comparison
  // below working on those the same as on a normal release.
  const core = version.split("-")[0] ?? version
  const parts = core.split(".").map((part) => Number.parseInt(part, 10))
  return {
    major: parts[0] ?? 0,
    minor: parts[1] ?? 0,
    patch: parts[2] ?? 0,
  }
}

// Pure by design: it reads nothing from `process`, so a test can call it
// directly with any two version strings (Part 6, test 2 of the brief).
export function isNodeVersionSupported(version, minimum) {
  const actual = parseVersion(version)
  const required = parseVersion(minimum)
  if (actual.major !== required.major) return actual.major > required.major
  if (actual.minor !== required.minor) return actual.minor > required.minor
  return actual.patch >= required.patch
}

export function buildUpgradeMessage(foundVersion) {
  return [
    `x-editor needs Node.js ${MINIMUM_NODE_VERSION} or newer. Found ${foundVersion}.`,
    "",
    "Ubuntu 24.04 ships Node.js 18.19.1 by default. That is the exact",
    "version this project has failed on. Upgrade with one of these two",
    "methods, then run this command again.",
    "",
    "NodeSource, for one pinned system version:",
    "  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -",
    "  sudo apt-get install -y nodejs",
    "",
    "nvm, to switch between Node versions per project:",
    "  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash",
    "  nvm install 24",
    "  nvm use 24",
  ].join("\n")
}

function main() {
  const found = process.versions.node
  if (isNodeVersionSupported(found, MINIMUM_NODE_VERSION)) return
  console.error(buildUpgradeMessage(found))
  process.exitCode = 1
}

// Runs `main` only when this file is executed directly (`node
// scripts/check-node-version.mjs`, or the `preinstall` hook that runs the
// same command), never when a test imports `isNodeVersionSupported` for
// direct assertions. Comparing resolved URLs, not `require.main`, is what
// makes this check work under this project's ESM-only packages
// (`"type": "module"` in every `package.json` here).
const isDirectRun = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) main()
