import { randomUUID } from "node:crypto"
import { access } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import {
  buildPortBusyMessage,
  describeError,
  listLanAddresses,
  primaryWebAppHost,
  SETUP_PAGE_PATH,
  startAnnouncing,
  startHub,
  webAppOrigins,
  webAppUrl,
  type Announcer,
  type Hub,
} from "@x-editor/hub"
import { readWebAppTls, type WebAppTlsResult } from "./web-app/web-app-tls"

// Section 2.1 of the brief (round 16): when the "Act as hub" toggle is
// on, this shape is what the renderer's connection panel shows: the
// address other machines must use, or the reason the hub could not
// start. `enabled` reflects what actually happened, not the user's raw
// click, so a failed start (for example the port is already in use)
// reports `enabled: false` even though the user just tried to turn it
// on. Section 2.3 requires exactly this: "leave the toggle off."
export interface HubToggleAddress {
  host: string
  port: number
  lanAddresses: string[]
}

// Unit 26C-1: the state of the iPad web app (the TLS listener on port
// 17018), for Settings, Hub connection:
// - "off": no certificate, so no TLS listener. `reason` says why and how
//   to make one.
// - "on": the listener runs at `url`.
// - "error": the listener did not start, for example a busy port or no
//   editor files. The hub keeps its plain port either way.
export interface WebAppState {
  status: "off" | "on" | "error"
  url: string | null
  setupUrl: string | null
  certificateExpiresAt: string | null
  reason: string | null
}

export interface HubToggleState {
  enabled: boolean
  address: HubToggleAddress | null
  error: string | null
  // Unit 26C-1: present while the hub runs with the web app options.
  webApp?: WebAppState
}

export interface StartWebAppOptions {
  // Must be a real port, not 0: the origins of the page hold the port.
  port: number
  // The folder of `cert.pem`, `key.pem`, and `ca.pem`.
  tlsDir: string
  // The built editor.
  staticDir: string
  routes?: (request: IncomingMessage, response: ServerResponse) => boolean
  // Test-only seam: a reader with a fixed clock.
  readTls?: (dir: string) => Promise<WebAppTlsResult>
}

export interface StartInProcessHubOptions {
  port: number
  dataDir: string
  // Unit 26C-1: the iPad web app. With no value, the hub has no TLS
  // listener and serves the setup page with the reason "not set up".
  webApp?: StartWebAppOptions
}

export interface InProcessHubControllerOptions {
  // Test-only seam, the same pattern as `driveTierForTests` in
  // `packages/hub/src/server.ts`. A test wraps the real `startHub` to make
  // a real hub's `close()` fail. `main/index.ts`, the one production
  // caller, never sets this.
  startHubForTests?: typeof startHub
}

const OFF_STATE: HubToggleState = { enabled: false, address: null, error: null }

function isAddrInUseError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "EADDRINUSE"
}

// Deliberately independent of `electron`: nothing here imports `app` or
// any other Electron module. `main/index.ts` resolves the real port and
// data directory (from an env var override or from `app.getPath`) and
// passes them in, which keeps this class runnable under plain Node, the
// same way `packages/hub`'s own server tests already run against a real
// `startHub` with no Electron process at all
// (`tests/in-process-hub.test.ts`).
//
// One in-process hub per running application, matching the "only one of
// the 3 machines is the hub at a time" rule ADR Decision 1 states. Holds
// both the live `Hub` handle and its UDP announcer together, so `stop()`
// below can never release one without the other.
export class InProcessHubController {
  #hub: Hub | null = null
  #announcer: Announcer | null = null
  #state: HubToggleState = OFF_STATE
  readonly #startHub: typeof startHub
  // WHY one chain for `start` and `stop`: two IPC calls can overlap, for
  // example a quick off-then-on click. With no chain, a `stop` that
  // finishes after a newer `start` overwrites the new state with "off"
  // while the new hub still runs. The chain runs each call after the
  // previous one settles.
  #pending: Promise<unknown> = Promise.resolve()

  constructor(options: InProcessHubControllerOptions = {}) {
    this.#startHub = options.startHubForTests ?? startHub
  }

  getState(): HubToggleState {
    return this.#state
  }

  #serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#pending.then(task)
    this.#pending = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  start(options: StartInProcessHubOptions): Promise<HubToggleState> {
    return this.#serialize(() => this.#startNow(options))
  }

  stop(): Promise<HubToggleState> {
    return this.#serialize(() => this.#stopNow())
  }

  async #startNow(options: StartInProcessHubOptions): Promise<HubToggleState> {
    if (this.#hub) return this.#state

    let hub: Hub
    try {
      hub = await this.#startHub({ host: "0.0.0.0", port: options.port, dataDir: options.dataDir, drive: null })
    } catch (error) {
      if (!isAddrInUseError(error)) throw error
      // WHY no PID lookup here, unlike the CLI path in
      // `packages/hub/src/index.ts`: that path shells out to `lsof` and
      // `ps`, both of which can be absent or blocked in a sandboxed
      // desktop process. `buildPortBusyMessage` already degrades to "the
      // process holding this port could not be identified" when `pid` is
      // `null`, so this reuses the exact message shape section 2.3 of
      // the brief requires, with no new failure mode of its own.
      this.#state = { enabled: false, address: null, error: buildPortBusyMessage(options.port, null, null) }
      return this.#state
    }

    const announcer = startAnnouncing({ hubId: randomUUID(), wsPort: hub.port, addresses: listLanAddresses() })

    this.#hub = hub
    this.#announcer = announcer
    const webApp = options.webApp ? await this.#startWebApp(hub, options.webApp) : undefined
    this.#state = {
      enabled: true,
      address: { host: hub.host, port: hub.port, lanAddresses: listLanAddresses() },
      error: null,
      ...(webApp ? { webApp } : {}),
    }
    return this.#state
  }

  // Unit 26C-1: starts the TLS listener of the iPad web app on the running
  // hub. Never throws: a missing certificate, missing editor files, or a
  // busy port give a state with the reason, and the plain port keeps
  // working (work item 1).
  async #startWebApp(hub: Hub, options: StartWebAppOptions): Promise<WebAppState> {
    const lan = listLanAddresses()
    const setupHost = (host: string): string => `http://${host.includes(":") ? `[${host}]` : host}:${hub.port}${SETUP_PAGE_PATH}`
    const read = await (options.readTls ?? readWebAppTls)(options.tlsDir)
    if (!read.ok) {
      hub.setIpadSetup({ webAppUrl: null, caPem: null, reason: read.reason, certificateExpiresAt: null })
      return { status: "off", url: null, setupUrl: setupHost(lan[0] ?? "127.0.0.1"), certificateExpiresAt: null, reason: read.reason }
    }
    const { tls } = read
    const host = primaryWebAppHost(tls.names) ?? lan[0] ?? "127.0.0.1"
    const url = webAppUrl(host, options.port)
    const setupUrl = setupHost(host)
    const fail = (reason: string): WebAppState => {
      console.error(`[desktop] ${reason}`)
      hub.setIpadSetup({ webAppUrl: null, caPem: tls.caPem, reason, certificateExpiresAt: tls.expiresAt })
      return { status: "error", url: null, setupUrl, certificateExpiresAt: tls.expiresAt, reason }
    }
    try {
      await access(path.join(options.staticDir, "index.html"))
    } catch {
      return fail(`The iPad web app is off: the editor files are missing in ${options.staticDir}. Install the app again.`)
    }
    try {
      await hub.startWebApp({ port: options.port, key: tls.key, cert: tls.cert, staticDir: options.staticDir, origins: webAppOrigins(tls.names, options.port), routes: options.routes })
    } catch (error) {
      if (isAddrInUseError(error)) {
        return fail(`The iPad web app is off: port ${options.port} is in use by another program. Desktops still connect on port ${hub.port}. Quit the other program, then turn Act as hub off and on.`)
      }
      return fail(`The iPad web app is off: its listener did not start. ${describeError(error)}`)
    }
    const reason = tls.caPem === null ? "The certificate folder has no ca.pem, so the setup page cannot give the CA certificate to the iPad." : null
    hub.setIpadSetup({ webAppUrl: url, caPem: tls.caPem, reason, certificateExpiresAt: tls.expiresAt })
    console.log(`[desktop] the iPad web app runs at ${url}, setup page ${setupUrl}`)
    return { status: "on", url, setupUrl, certificateExpiresAt: tls.expiresAt, reason }
  }

  // Audit Major 3 (round 18): this method never throws, and it always
  // leaves the controller in the "off" state. A step that fails adds its
  // reason to `error`, so the checkbox shows why, and the caller (the IPC
  // handler and the `before-quit` handler in `main/index.ts`) always
  // receives a state it can render and persist.
  async #stopNow(): Promise<HubToggleState> {
    const announcer = this.#announcer
    const hub = this.#hub
    // WHY both handles are cleared before the first `await`: a failed
    // close must not leave a handle that makes a later `start()` return
    // early with a hub that no longer serves anything.
    this.#announcer = null
    this.#hub = null

    const failures: string[] = []
    if (announcer) {
      try {
        announcer.stop()
      } catch (error) {
        failures.push(`The LAN announcement did not stop: ${describeError(error)}.`)
      }
    }
    if (hub) {
      try {
        // The round-15 SIGTERM fix (`packages/hub/src/server.ts`'s
        // `close()`): flush every room, then release every socket and
        // port handle. Awaited, so the port is verifiably free by the time
        // this method returns, matching Part 4, check 9 of the brief.
        await hub.close()
      } catch (error) {
        failures.push(`The hub did not close cleanly: ${describeError(error)}.`)
      }
    }

    if (failures.length === 0) {
      this.#state = OFF_STATE
    } else {
      const error = `The hub is off, but it stopped with an error. ${failures.join(" ")} If the port stays busy, restart the application.`
      console.error(`[desktop] ${error}`)
      this.#state = { enabled: false, address: null, error }
    }
    return this.#state
  }
}
