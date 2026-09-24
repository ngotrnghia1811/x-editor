import { resolveDataDir } from "../data-dir"
import { describeError } from "../error-message"
import { loadEnvFile } from "../load-env"
import { runLoopbackConsentFlow } from "./oauth"
import { saveToken, tokenFilePath } from "./token-store"

async function main(): Promise<void> {
  loadEnvFile()
  const clientId = process.env["X_EDITOR_GOOGLE_CLIENT_ID"]
  const clientSecret = process.env["X_EDITOR_GOOGLE_CLIENT_SECRET"]
  if (!clientId || !clientSecret) {
    console.error("Set X_EDITOR_GOOGLE_CLIENT_ID and X_EDITOR_GOOGLE_CLIENT_SECRET, then run this command again.")
    process.exitCode = 1
    return
  }

  const dataDir = resolveDataDir()
  const token = await runLoopbackConsentFlow(clientId, clientSecret)
  await saveToken(dataDir, token)
  console.log(`Drive access granted. Token saved to ${tokenFilePath(dataDir)}.`)
  console.log("Start the hub with X_EDITOR_DRIVE=1 to use it.")
}

// WHY this catch: with no handler, Node prints a rejected `main()` through
// `util.inspect`, every field included. A failed token exchange rejects
// with a `GaxiosError`, and its `config` holds the request body with the
// client secret and the authorization code. `describeError` prints the
// message only.
main().catch((error: unknown) => {
  console.error(`Drive login failed: ${describeError(error)}`)
  process.exitCode = 1
})
