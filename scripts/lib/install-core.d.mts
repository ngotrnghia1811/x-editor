// Hand-written declarations for `install-core.mjs`, for the same reason as
// `fleet-core.d.mts`: the script stays plain JavaScript, and this file lets
// `packages/hub/tests/install-core.test.ts` type-check.
import type { FleetStatus } from "./fleet-core.mjs"

export declare const DEFAULT_INSTALL_HOSTS: string[]
export declare const APP_ID: string
export declare const PRODUCT_NAME: string
export declare const MAC_APP_NAME: string
export declare const LINUX_APP_NAME: string
export declare const DESKTOP_FILE_NAME: string
export declare const ICON_FILE_NAME: string
export declare const BACKUP_SUFFIX: string
export declare const STAGING_SUFFIX: string
export declare const QUIT_LIMIT_SECONDS: number
export declare const INSTALL_USAGE_TEXT: string
export declare const INSTALL_PREFLIGHT_SCRIPT: string
export declare const RUNNING_PROBE_SCRIPT: string
export declare const INSTALL_PHASE_DEPENDENCIES: Record<string, string[]>

export interface InstallArgs {
  hosts: string[]
  dest: string | null
  restart: boolean
  out: string | null
  help: boolean
}
export type ParseInstallArgsResult = { ok: true; args: InstallArgs } | { ok: false; error: string }
export declare function parseInstallArgs(argv: string[]): ParseInstallArgsResult
export declare function destProblem(value: string): string | null

export interface DesktopEntryPlan {
  folderExpr: string
  fileExpr: string
  iconFolderExpr: string
  iconExpr: string
  // Unit 29A: true with no --dest, so the install can put the default app
  // for Markdown files back.
  restoreDefault: boolean
}
export interface InstallPlan {
  platform: "mac" | "linux"
  folder: string
  folderExpr: string
  appName: string
  targetExpr: string
  desktopEntry: DesktopEntryPlan | null
}
export declare function installPlan(options: { unameS: string | undefined; dest: string | null }): InstallPlan | null
export declare function buildDesktopEntryScript(options: { appImageExpr: string; iconExpr: string; fileExpr: string }): string

export interface RunningProcess {
  pid: number
  command: string
}
export declare function parseRunningLines(stdout: string): RunningProcess[]
export interface RunningDecision {
  action: "proceed" | "skip" | "restart"
  message: string
}
export declare function decideRunningAction(options: { host: string; running: RunningProcess[]; restart: boolean; dest?: string | null; appImages?: string[] }): RunningDecision
export declare function parseRunningAppImages(stdout: string): string[]
export declare function blockingRunning(running: RunningProcess[], dest: string | null, appImages?: string[]): RunningProcess[]

export declare function buildInstallBuildScript(options: { repo: string; platform: "mac" | "linux"; arch: string | null }): string
export interface BuildFacts {
  path: string | null
  bytes: number | null
  sha256: string | null
  bundleId: string | null
  name: string | null
  version: string | null
  iconSource: string | null
}
export declare function parseBuildLines(values: Record<string, string>): BuildFacts
// v1.0: one retry of the build after a network error.
export declare const NETWORK_RETRY_CODES: string[]
export declare const NETWORK_RETRY_DELAY_MS: number
export declare function networkErrorIn(output: string): string | null
export declare function buildRetryReason(options: { code: number | null; timedOut: boolean; interrupted: boolean; output: string; attempt: number }): string | null
export declare function buildInstallScript(options: { plan: InstallPlan; builtPath: string; iconSource: string }): string

export interface InstallRow {
  check: string
  status: FleetStatus
  evidence: string
}
export declare function evaluateInstall(values: Record<string, string>, build: BuildFacts, plan: InstallPlan): InstallRow
export declare function evaluateBackup(values: Record<string, string>): InstallRow
export declare function evaluateDesktopEntryInstall(stdout: string, values: Record<string, string>, options: { expectedIconSha256: string | null }): InstallRow
// Unit 29A: the default app for Markdown files on Ubuntu.
export declare const MARKDOWN_MIME_TYPE: string
export declare const MIME_DEFAULT_CHECK: string
export declare function buildMimeDefaultBeforeScript(): string
export declare function buildMimeDefaultAfterScript(options: { restore: boolean }): string
export declare function evaluateMimeDefault(values: Record<string, string>): InstallRow
export declare function sandboxNote(values: Record<string, string>, host: string): string | null
export declare function appRunSandboxFallback(options: { entryOk: boolean; values: Record<string, string> }): string | null
export declare function buildQuitScript(options: { pids: number[] }): string
export declare function buildStartScript(options: { plan: InstallPlan; guiExports: string }): string
export declare function buildInstallCleanupScript(options: { tmp: string; targetExpr: string | null }): string

// Unit 25A: the launch check after each install.
export declare const REAL_HUB_PORT: number
export declare const LAUNCH_FOLDER_NAME: string
export declare const LAUNCH_PID_FILE_NAME: string
export declare const LOGIN_STATUS_FILE_NAME: string
export declare const SLOW_QUIT_LOG_MS: number
export declare const APP_LOG_COPY_MAX_BYTES: number
export declare const APP_LOG_COPY_PREFIX: string
export declare const APP_LOG_COPY_LINES: string[]
export declare function readAppLogCopy(stdout: string): string | null
export declare const LAUNCH_QUIT_LIMIT_MS: number
export declare const QUIT_SAMPLE_SECONDS: number
export declare const QUIT_SAMPLE_COMMAND: string
export declare const QUIT_SAMPLE_MAX_BYTES: number
export declare const QUIT_SAMPLE_COPY_PREFIX: string
export declare const QUIT_SAMPLE_FILE_NAME: string
export declare function launchQuitWaitLines(platform: string): string[]
export declare function readQuitSampleCopy(stdout: string): string | null
export declare const LAUNCH_CHECKS: { start: string; console: string; hub: string; client: string; sandbox: string; quit: string }
export declare function buildLaunchCheckScript(options: { plan: InstallPlan; tmp: string; guiExports?: string; clientDirExpr?: string | null }): string
export declare function evaluateClientRow(options: { stdout: string; values: Record<string, string>; clientExpected?: boolean }): { check: string; status: FleetStatus; evidence: string }
export declare function launchCheckNames(platform: "mac" | "linux"): string[]
export declare function isPackagedEditorUrl(href: unknown): boolean
export interface RendererSandbox {
  pid: number
  seccomp: string
  pidns: string
  userns: string
}
export declare function readRendererSandbox(stdout: string, values: Record<string, string>): { renderers: RendererSandbox[]; sandboxedCount: number }
export declare function evaluateLaunchCheck(options: {
  stdout: string
  values: Record<string, string>
  probe: Record<string, unknown> | null
  platform: "mac" | "linux"
  clientExpected?: boolean
}): InstallRow[]

// Unit 26B: the Google OAuth client file of File storage.
export declare const OAUTH_CLIENT_FILE_NAME: string
export declare const USER_DATA_FOLDER_NAME: string
export declare const TEST_USER_DATA_FOLDER_NAME: string
export declare const OAUTH_CLIENT_CHECK: string
export interface OAuthClientValues {
  clientId: string
  clientSecret: string
}
export declare function oauthClientFromEnvText(text: string): OAuthClientValues | null
export declare function buildOAuthClientJson(client: OAuthClientValues): string
export declare function oauthClientDirExpr(options: { platform: "mac" | "linux"; dest: string | null }): string
export declare function buildOAuthClientInstallScript(options: { dirExpr: string }): string
export declare function evaluateOAuthClientInstall(values: Record<string, string>, expectedBytes: number): { check: string; status: FleetStatus; evidence: string }
