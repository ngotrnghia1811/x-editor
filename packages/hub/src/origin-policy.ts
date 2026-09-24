// Audit Major 1 (round 18): the hub binds 0.0.0.0 and some room names are
// easy to guess (`default`, `__index`). With no check, any web page open in
// the user's browser can open a WebSocket to the hub, or send
// `DELETE /rooms/:name` to it. A browser always sends an `Origin` header on
// a WebSocket upgrade and on a cross-origin request, and page script cannot
// change that header. The origin is therefore the one signal that tells the
// editor apart from an unrelated page.

// WHY exactly these three names: `pnpm dev` serves the editor from
// loopback on every machine, and a browser writes a loopback origin with
// one of these three host names. Other addresses in 127.0.0.0/8 are not
// included, because no documented flow uses them.
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"])

// WHY the exact-string comparison with `url.origin`: a browser always sends
// the serialized origin, lower case, with no path, no user name, and no
// trailing slash. Any other shape did not come from a browser, so this
// function refuses it instead of guessing what the sender meant.
function isLoopbackHttpOrigin(origin: string): boolean {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== "http:") return false
  if (url.origin !== origin) return false
  return LOOPBACK_HOSTNAMES.has(url.hostname)
}

// Returns `true` when the hub must serve a request that carries `origin`.
// `origin` is the raw `Origin` header, or `undefined` when the request has
// none. `extraAllowed` is the parsed `X_EDITOR_ALLOWED_ORIGINS` list
// (`hub-config.ts`, `readAllowedOrigins`).
export function isAllowedOrigin(origin: string | undefined, extraAllowed: readonly string[]): boolean {
  // Rule 1, no header: a non-browser client (Node `ws`, the hub tests,
  // `scripts/remote-sync-client.mjs`) sends no `Origin` header. A browser
  // always sends one on a WebSocket upgrade, so a web page cannot use this
  // path.
  if (origin === undefined) return true

  // Rule 2, the operator list: an exact match against
  // `X_EDITOR_ALLOWED_ORIGINS`. This rule runs first, so the operator can
  // also allow a value that rule 3 refuses, for example the string "null".
  if (extraAllowed.includes(origin)) return true

  // Rule 3, the packaged desktop app: Electron loads the editor from
  // `file://`. A real Electron 44.4.3 probe (`scripts/verify-desktop.mjs`,
  // the origin check) records `Origin: file://` on the WebSocket upgrade.
  // A web page cannot produce this value, because a browser blocks a web
  // page from loading a `file://` document.
  //
  // WHY the string "null" is NOT allowed by default: every web page can
  // create a sandboxed iframe, and a sandboxed iframe sends `Origin: null`.
  // Allowing "null" lets any web page past this check. No client of this
  // project sends "null" today. Add "null" to `X_EDITOR_ALLOWED_ORIGINS`
  // if a client ever needs it.
  if (origin === "file://") return true

  // Rule 4, the development server: an `http:` page on a loopback host,
  // with any port.
  return isLoopbackHttpOrigin(origin)
}
