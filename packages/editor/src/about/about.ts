import type { ConnectionState } from "@x-editor/sync"
import { version } from "../../package.json"
import { describeConnectionStatus } from "../collab/connection-status"

// v1.0: the version of the app, from `packages/editor/package.json`. Vite
// puts only this one value of the file into the bundle. Every package of
// the workspace carries the same version.
export const APP_VERSION: string = version

// v1.0: the lines of the read-only "About x-editor" palette list. This
// module holds no DOM code, so `tests/about.test.ts` checks each line
// under plain Node.
export function aboutLines(options: { version: string; hubUrl: string | null; state: ConnectionState }): string[] {
  const hub =
    options.hubUrl === null
      ? "Hub: none. Your documents stay on this machine."
      : `Hub: ${options.hubUrl}, ${describeConnectionStatus(options.state, 0).label.toLowerCase()}`
  return [`x-editor ${options.version}`, hub]
}
