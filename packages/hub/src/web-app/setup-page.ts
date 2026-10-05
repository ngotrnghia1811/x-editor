import { X509Certificate } from "node:crypto"

// Unit 26C-1: the setup page of the iPad web app. The hub serves it over
// plain HTTP on its normal port (17017) at `/ipad-setup`, and the public
// part of the CA certificate at `/ipad-setup/x-editor-ca.crt`.
//
// WHY plain HTTP on 17017: the iPad cannot trust the TLS listener (17018)
// before it has the CA certificate, so a page on 17018 cannot be the first
// step. The CA certificate is public. The private key of the CA never
// leaves the Mac, and the hub never reads it.
//
// The menu names come from Apple support articles:
// - "Install a configuration profile on your iPhone, iPad, or Apple Vision
//   Pro" (https://support.apple.com/en-us/102400): Profile Downloaded,
//   Install in the upper-right corner, the limit of 8 minutes.
// - "Trust manually installed certificate profiles in iOS, iPadOS, and
//   visionOS" (https://support.apple.com/en-us/102390): Settings, General,
//   About, Certificate Trust Settings, "Enable full trust for root
//   certificates".
// - "Turn a website into an app in Safari on iPad"
//   (https://support.apple.com/guide/ipad/open-as-web-app-ipad8f1f7a29/ipados):
//   Add to Home Screen, Open as Web App, Add. That article shows the two
//   buttons before "Add to Home Screen" as pictures only, so the names
//   "More" and "Share" below are not from Apple text.

export const SETUP_PAGE_PATH = "/ipad-setup"
export const CA_DOWNLOAD_PATH = "/ipad-setup/x-editor-ca.crt"
// WHY this type: Safari on iPadOS offers a file of this type as a
// configuration profile to install (mkcert README, "Mobile devices").
export const CA_CONTENT_TYPE = "application/x-x509-ca-cert"

export interface IpadSetupInfo {
  // The address of the web app, for example https://my-mac.local:17018,
  // or null when the web app is off.
  webAppUrl: string | null
  // The public CA certificate (PEM), or null when the folder has none.
  caPem: string | null
  // Why the web app is off, or null.
  reason: string | null
  // The end of the leaf certificate, ISO 8601, or null.
  certificateExpiresAt: string | null
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

// The common name of the CA, which iPadOS shows in Certificate Trust
// Settings, or null for a certificate that does not parse.
export function caCommonName(caPem: string): string | null {
  try {
    const subject = new X509Certificate(caPem).subject
    return /^CN=(.*)$/m.exec(subject)?.[1]?.trim() ?? null
  } catch {
    return null
  }
}

// The CA certificate in DER form for the download. WHY DER: iPadOS reads
// DER and PEM, and DER has no text that a proxy or an editor can change.
export function caCertificateDer(caPem: string): Buffer {
  return Buffer.from(new X509Certificate(caPem).raw)
}

// The SHA-256 fingerprint of the CA, for a check by eye against the output
// of `scripts/ipad-cert.mjs` on the Mac, or null.
export function caFingerprint(caPem: string): string | null {
  try {
    return new X509Certificate(caPem).fingerprint256
  } catch {
    return null
  }
}

export function setupPageHtml(info: IpadSetupInfo | null): string {
  const steps: string[] = []
  const caName = info?.caPem ? caCommonName(info.caPem) : null
  const fingerprint = info?.caPem ? caFingerprint(info.caPem) : null
  const webAppUrl = info?.webAppUrl ?? null
  const ready = webAppUrl !== null && info?.caPem !== null && info?.caPem !== undefined
  const status = ready
    ? `<p class="ok">The iPad web app is on at <strong>${escapeHtml(webAppUrl)}</strong>.${info?.certificateExpiresAt ? ` Its certificate is valid until ${escapeHtml(info.certificateExpiresAt.slice(0, 10))}.` : ""}</p>`
    : `<p class="off">The iPad web app is off. ${escapeHtml(info?.reason ?? "Turn on Act as hub in the desktop app first.")}</p>`
  if (ready) {
    steps.push(
      "Connect the iPad to the same Wi-Fi network as the Mac that acts as hub.",
      `Tap <a href="${CA_DOWNLOAD_PATH}">Download the certificate</a>.`,
      "When Safari asks to download a configuration profile, tap <strong>Allow</strong>, then tap <strong>Close</strong>.",
      "Open the <strong>Settings</strong> app.",
      "Tap <strong>Profile Downloaded</strong>, below your name. Do this within 8 minutes, because iPadOS deletes a profile that waits longer.",
      "Tap <strong>Install</strong> in the upper-right corner. Enter the passcode of the iPad.",
      "Tap <strong>Install</strong> again on each warning, then tap <strong>Done</strong>.",
      "In Settings, tap <strong>General</strong>, then <strong>About</strong>, then <strong>Certificate Trust Settings</strong>.",
      `Under "Enable full trust for root certificates", turn on the switch for ${caName ? `<strong>${escapeHtml(caName)}</strong>` : "the x-editor certificate"}. Tap <strong>Continue</strong>.`,
      `Open Safari and go to <strong>${escapeHtml(webAppUrl)}</strong>.`,
      "Wait until the editor shows your documents.",
      "Tap the <strong>More</strong> button (three dots) next to the address, then tap <strong>Share</strong>.",
      "Tap <strong>Add to Home Screen</strong>.",
      "Turn on <strong>Open as Web App</strong>, then tap <strong>Add</strong>.",
      "Open x-editor from the new Home Screen icon. Keep it open on this Wi-Fi until Settings, Offline copy, says that every document is available offline.",
    )
  }
  const list = steps.length > 0 ? `<ol>\n${steps.map((step) => `      <li>${step}</li>`).join("\n")}\n    </ol>` : ""
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>x-editor iPad setup</title>
    <style>
      body { font: 17px/1.5 -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; margin: 2rem auto; max-width: 42rem; padding: 0 1rem; color: #1d1d1f; }
      li { margin: 0.5rem 0; }
      .ok { color: #1d6b2f; }
      .off { color: #9a3412; }
      .note { color: #555; font-size: 15px; }
    </style>
  </head>
  <body>
    <h1>Set up x-editor on the iPad</h1>
    ${status}
    ${list}
    ${fingerprint ? `<p class="note">SHA-256 fingerprint of the certificate: <code>${escapeHtml(fingerprint)}</code>. It must be the same as the fingerprint that <code>scripts/ipad-cert.mjs</code> printed on the Mac.</p>` : ""}
    <p class="note">The x-editor icon opens the app with no hub too. It shows every document that it copied while it was on this Wi-Fi, and your changes sync when the iPad is back on this Wi-Fi with the hub on.</p>
    <p class="note">Any device on this Wi-Fi that trusts the certificate can open the web app, read your documents, and upload files into your Google Drive.</p>
  </body>
</html>
`
}
