import { randomUUID } from "node:crypto"
import {
  buildPortBusyMessage,
  describeError,
  listLanAddresses,
  startAnnouncing,
  startHub,
  type Announcer,
  type Hub,
} from "@x-editor/hub"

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

export interface HubToggleState {
  enabled: boolean
  address: HubToggleAddress | null
  error: string | null
}

export interface StartInProcessHubOptions {
  port: number
  dataDir: string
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
    this.#state = {
      enabled: true,
      address: { host: hub.host, port: hub.port, lanAddresses: listLanAddresses() },
      error: null,
    }
    return this.#state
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
