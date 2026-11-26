// The Content-Security-Policy of the desktop window. It is a pure module so
// that a unit test can read the real policy (`../../tests/window-csp.test.ts`).
// `./create-window.ts` sends it with the response headers of the window.
//
// Allows the app's own local bundle plus the LAN WebSocket hub (ADR
// Decision 3). `ws:` and `wss:` cover both a plain LAN hub and a future
// TLS-fronted one. No remote script or style source is allowed, so a
// compromised dependency cannot load code from the network. `http:` stays
// out on purpose: the hub's room delete runs in the main process instead
// (round 19, L1), and `./hub-room-delete.ts` records why. Unit 26B:
// `x-editor-file:` is the scheme of the inline Drive images, which the main
// process serves (`./drive-files/drive-file-scheme.ts`). No Drive address is
// allowed: the page never loads a Drive image itself.
//
// Unit 37D, Q-A 27.1 (user choice "Allow https pictures"): the image source
// also lists `https:`, so a picture written as `![x](https://host/a.png)`
// shows in the editor, in the Web view, and in the exported page. The
// scripts, the styles, `connect-src`, and the fonts do not change, and an
// `http:` picture stays blocked.
// PRIVACY COST: opening a document now fetches each remote picture from its
// host. The host learns the IP address of the Mac and that the document is
// open. A compromised dependency could also send data to a host in the
// address of an image. The user accepted this cost.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: x-editor-file: x-editor-image: https:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
].join("; ")
