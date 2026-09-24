import net from "node:net"
import { describe, expect, it } from "vitest"
import { CONSENT_TIMEOUT_MS, runLoopbackConsentFlow } from "../../src/drive/oauth"

function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)))
  })
}

// Round 18 audit minor fix: an abandoned consent flow must end on its own,
// close its loopback server, and say why. This runs the real flow, with
// its real loopback server, up to the point where Google must answer.
// The test captures the consent URL instead of starting a browser, and no
// request ever reaches Google.
describe("runLoopbackConsentFlow timeout", () => {
  it("defaults to five minutes", () => {
    expect(CONSENT_TIMEOUT_MS).toBe(300000)
  })

  it("closes the loopback server and rejects with a clear message when no redirect arrives", async () => {
    let consentUrl = ""
    const flow = runLoopbackConsentFlow("test-client-id.apps.googleusercontent.com", "test-client-secret", {
      timeoutMs: 200,
      openUrl: (url) => {
        consentUrl = url
      },
    })

    await expect(flow).rejects.toThrow(
      'No answer from Google within 0.2 seconds, so the login stopped. Run "pnpm drive-login" again and approve access in the browser.'
    )

    // The consent URL names the loopback port in its `redirect_uri`. The
    // port must be free again, which proves the server closed.
    const redirectUri = new URL(consentUrl).searchParams.get("redirect_uri")
    expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const port = Number(new URL(redirectUri as string).port)
    expect(await canBind(port)).toBe(true)
  })
})
