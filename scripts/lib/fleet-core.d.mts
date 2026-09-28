// Hand-written declarations for `fleet-core.mjs`, for the same reason as
// `../check-node-version.d.mts`: the script stays plain JavaScript, and this
// file lets `packages/hub/tests/fleet-core.test.ts` type-check with no
// `allowJs` in that package's TypeScript configuration.
export type FleetStatus = "PASS" | "FAIL" | "SKIP" | "WARN"
export type FleetPhase = "preflight" | "toolchain" | "sync" | "install" | "unit" | "livesync" | "desktop" | "cleanup"

export interface FleetArgs {
  hosts: string[]
  bootstrap: boolean
  repoPath: string
  skipUnit: boolean
  skipDesktop: boolean
  out: string | null
  help: boolean
}

export type ParseFleetArgsResult = { ok: true; args: FleetArgs } | { ok: false; error: string }

export declare const LOCAL_HOST: string
export declare const DEFAULT_FLEET_HOSTS: string[]
export declare const DEFAULT_REPO_PATH: string
export declare const NVM_VERSION: string
export declare const BOOTSTRAP_NODE_MAJOR: number
export declare const PHASES: string[]
export declare const REMOTE_PHASE_DEPENDENCIES: Record<string, string[]>
export declare const LOCAL_PHASE_DEPENDENCIES: Record<string, string[]>
export declare const USAGE_TEXT: string
export declare const REMOTE_PREAMBLE: string
export declare const TOOLCHAIN_PROBE_SCRIPT: string
export declare const GUI_ENVIRONMENT_KEYS: string[]

export declare function parseFleetArgs(argv: string[]): ParseFleetArgsResult
export declare function redactSecrets(text: string): string
export declare function describeFailure(error: unknown): string
export declare function quoteForShell(value: string): string
export declare function remotePathExpr(remotePath: string, suffix?: string): string
export declare function parseKeyValueLines(text: string): Record<string, string>
export declare function pickGuiEnvironment(showEnvironmentOutput: string): Record<string, string>
export declare function buildEnvExports(environment: Record<string, string>): string

export declare function isVersionAtLeast(version: string, minimum: string): boolean
export declare function majorVersion(version: string): number

export interface ToolchainProbe {
  nodePath: string | null
  nodeVersion: string | null
  pnpmPath: string | null
  pnpmVersion: string | null
  corepackPath: string | null
  npmPath: string | null
  hasNvm: boolean
}
export declare function parseToolchainProbe(stdout: string): ToolchainProbe

export interface ToolchainAssessment {
  nodeOk: boolean
  pnpmOk: boolean
  needNode: boolean
  needPnpm: boolean
  pnpmMajorMatches: boolean
}
export declare function assessToolchain(probe: ToolchainProbe, minimumNode: string, localPnpmVersion: string): ToolchainAssessment

export interface MissingToolchain {
  needNode: boolean
  needPnpm: boolean
  pnpmVersion: string
}
export declare function buildInstallGuidance(missing: MissingToolchain): string
export declare function buildBootstrapScript(missing: MissingToolchain): string
export declare function parseInstalledLines(stdout: string): string[]

export declare function buildSyncScript(options: { repoPath: string; bundlePath: string; branch: string; originUrl: string }): string

export interface SyncOutput {
  action: string | null
  remoteHead: string | null
  remoteBranch: string | null
  remoteOrigin: string | null
  dirtyEntries: string[]
  localOnlyCommits: string[]
  exitCode: number | null
}
export declare function parseSyncOutput(stdout: string, exitCode: number | null): SyncOutput
export declare function uncommittedCodePaths(porcelain: string): string[]
export declare function buildRemoteCleanupScript(options: { tmp: string; runId: string }): string
export declare function buildRemoteSyncClientScript(options: { repoExpr: string; clientArgs: string[] }): string

export declare function stripAnsi(text: string): string

export interface VitestPackageSummary {
  name: string
  passed: number
  failed: number
  skipped: number
  total: number
}
export interface VitestSummary {
  packages: VitestPackageSummary[]
  totals: { passed: number; failed: number; total: number }
}
export declare function parseVitestSummary(output: string): VitestSummary
export declare function formatVitestSummary(summary: VitestSummary): string

export interface VerifyDesktopOutput {
  passed: number | null
  failed: number | null
  resultLine: string | null
  reportPath: string | null
}
export declare function parseVerifyDesktopOutput(output: string): VerifyDesktopOutput
export declare function findGuiAccessError(output: string): string | null

export declare function chooseHubAddress(seenAddress: string | null | undefined, lanAddress: string): string

export interface ChainHop {
  host: string
  writeMarker: string | null
  waitFor: string[]
  fresh: boolean
}
export declare function planSequentialChain(writers: Array<{ host: string; marker: string }>): ChainHop[]
export declare function checkConvergence(
  finalTexts: Record<string, string>,
  markers: string[],
): { identical: boolean; missing: string[]; allPresent: boolean }

export interface HostTracker {
  host: string
  record(phase: string, status: FleetStatus): void
  outcome(phase: string): FleetStatus | null
  blockedReason(phase: string): string | null
}
export declare function createHostTracker(host: string, dependencies: Record<string, string[]>): HostTracker

export type ProcessRunState = "finished" | "interrupted" | "not-started"
export declare const NOT_STARTED_EVIDENCE: string
export declare const INTERRUPTED_EVIDENCE: string
export declare function checkRunState(processStates: ProcessRunState[]): ProcessRunState
export declare function resolveCheckRow(row: {
  status: FleetStatus
  evidence: string
  processStates: ProcessRunState[]
}): { status: FleetStatus; evidence: string }
export declare function reasonNotToStart(options: { stopped: boolean; blockedReason: string | null }): string | null

export interface FleetRow {
  host: string
  phase: string
  check: string
  status: FleetStatus
  evidence: string
}
export interface FleetTotals {
  passed: number
  failed: number
  skipped: number
  // v1.0: the WARN rows. `formatResultLine` names them only when there is one.
  warnings?: number
}
export declare function summarizeRows(rows: FleetRow[]): FleetTotals
export declare function formatResultLine(totals: FleetTotals): string
export declare function formatResultsTable(rows: FleetRow[]): string
export declare function folderTimestamp(date: Date): string
export declare function formatSeconds(ms: number): string

export interface FleetSummaryInput {
  startedAt: string
  finishedAt: string
  commit: string
  branch: string
  lanAddress: string | null
  hosts: Record<string, Record<string, unknown>>
  rows: FleetRow[]
  liveSync: { hops: string[] } | null
  installs: string[]
  logDir: string
  notes: string[]
}
export interface FleetSummary extends FleetSummaryInput {
  durationMs: number
  totals: FleetTotals
  resultLine: string
}
export declare function buildSummary(input: FleetSummaryInput): FleetSummary
export declare function formatSummaryText(summary: FleetSummary): string
