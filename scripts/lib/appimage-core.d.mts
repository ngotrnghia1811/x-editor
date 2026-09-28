// Hand-written declarations for `appimage-core.mjs`, for the same reason as
// `fleet-core.d.mts`: the script stays plain JavaScript, and this file lets
// `packages/hub/tests/appimage-core.test.ts` type-check.
export type CheckStatus = "PASS" | "FAIL" | "SKIP"

export interface CheckRow {
  check: string
  status: CheckStatus
  evidence: string
}

export interface AppimageArgs {
  host: string
  out: string | null
  screenshotOut: string | null
  help: boolean
}

export declare const DEFAULT_APPIMAGE_HOST: string
export declare const FORBIDDEN_HUB_PORT: number
export declare const PROBE_RESULT_PREFIX: string
export declare const QUIT_LIMIT_MS: number
export declare const APPIMAGE_USAGE_TEXT: string
export declare const APPIMAGE_REMOTE_DEPENDENCIES: Record<string, string[]>
export declare const APPIMAGE_LOCAL_DEPENDENCIES: Record<string, string[]>

export declare function parseAppimageArgs(argv: string[]): { ok: true; args: AppimageArgs } | { ok: false; error: string }

export declare function decideLaunchMode(input: { libfuse2: boolean; fuseDevice: boolean; fusermount: boolean }): { mode: "fuse" | "extract-and-run"; reason: string }
export declare function decideSandbox(input: {
  usernsRestrict: string
  usernsWorks: boolean
  sandboxMode: string | null
  sandboxOwner: string | null
}): { noSandbox: boolean; reason: string }

export declare function shellQuote(value: string): string
export declare function buildBuildScript(options: { repo: string }): string
export declare function findBuildError(output: string): string | null

export interface Artifact {
  path: string | null
  name: string | null
  bytes: number | null
  sha256: string | null
}
export declare function parseArtifactLines(values: Record<string, string>): Artifact
export declare function formatMegabytes(bytes: number): string
export declare function parseSecretFiles(stdout: string): string[]

export declare function buildLaunchProbeScript(options: { tmp: string; appImage: string }): string
export declare function buildLaunchArgs(options: { userDataDir: string; cdpPort: number; noSandbox: boolean }): string[]
export declare function buildAppEnvironment(options: { tmp: string; hubPort: number; extractAndRun: boolean }): Record<string, string>
export declare function buildLaunchScript(options: {
  tmp: string
  appImage: string
  guiExports: string
  environment: Record<string, string>
  launchArgs: string[]
  cdpPort: number
  probeArgs: string[]
}): string
export declare function buildAppimageCleanupScript(options: { tmp: string }): string

export interface ProbeArgs {
  port: number
  action: "check" | "launch" | "quit"
  packageRoot: string | null
  screenshot: string | null
  text: string
  timeoutMs: number
}
export declare function parseProbeArgs(argv: string[]): { ok: true; args: ProbeArgs } | { ok: false; error: string }

export interface DevToolsTarget {
  type?: string
  url?: string
  webSocketDebuggerUrl?: string
}
export declare function findPageTarget(targets: unknown): DevToolsTarget | null
export declare function buildTypingEvents(text: string): Array<{ type: "keyDown" | "keyUp"; key: string; text?: string; unmodifiedText?: string }>
export declare function describeConsoleError(method: string, params: unknown): string | null

export interface ErrorSourceInput {
  target: { type?: string; url?: string } | null
  context: { id?: number; origin?: string; name?: string; auxData?: { frameId?: string; isDefault?: boolean; type?: string } } | null
  contextId?: number | null
  frames: Record<string, { url?: string; parentId?: string | null }> | null
  mainFrameId: string | null
}
export interface ErrorSource {
  frameType: string
  pageUrl: string
}
export declare function errorContextId(method: string, params: unknown): number | null
export declare function errorScriptUrl(method: string, params: unknown): string | null
export declare function describeErrorSource(input: ErrorSourceInput): ErrorSource
export declare function formatErrorWithSource(text: string, source: ErrorSource, scriptUrl: string | null): string
export declare function isPackagedPageUrl(href: string, packageRoot: string): boolean

export interface ProbeResult {
  ok?: boolean
  stage?: string
  error?: string
  title?: string
  href?: string
  milkdown?: boolean
  connectionLabel?: string | null
  typed?: { text?: string; found?: boolean }
  bridge?: { present?: boolean; writeOk?: boolean; roundTrip?: boolean; restored?: boolean }
  consoleErrors?: string[]
  screenshotBytes?: number
}
export declare function parseProbeLine(stdout: string): ProbeResult | null
export declare function evaluateProbe(result: ProbeResult | null, options: { packageRoot: string }): CheckRow[]
export declare function evaluateQuit(values: Record<string, string>): CheckRow
export declare function evaluateHubPort(values: Record<string, string>, connectionLabel: string | null | undefined): CheckRow

export type LaunchMode = "fuse" | "extract-and-run"
export declare function evaluateLaunchModeProof(values: Record<string, string>, mode: LaunchMode): CheckRow
export declare function evaluateMountGone(values: Record<string, string>, mode: LaunchMode): CheckRow
export declare function parseDesktopEntry(stdout: string): Record<string, string>
export declare const EXPECTED_DESKTOP_FILE: string
export declare function evaluateDesktopEntry(fileName: string | null, entry: Record<string, string>): CheckRow
export declare function evaluateIcon(values: Record<string, string>, expectedSha256: string): CheckRow
export declare function findPackagingWarnings(output: string): string[]
export declare function evaluateAsar(values: Record<string, string>): CheckRow
