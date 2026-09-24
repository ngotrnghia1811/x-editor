// Hand-written declarations for `remote-sync-result.mjs`, matching the
// exact purpose `check-node-version.d.mts` already serves for
// `check-node-version.mjs`: this script stays plain, dependency-free
// JavaScript, loaded by a relative path from `scripts/remote-sync-client.mjs`
// (which runs under `tsx`, never `tsc`) and from
// `packages/hub/tests/remote-sync-result.test.ts`. This file exists only
// so that test's `tsc --noEmit` type-checks cleanly, without adding
// `allowJs` to `packages/hub`'s TypeScript configuration project-wide.
export interface RemoteSyncSuccess {
  ok: true
  room: string
  hubUrl: string
  insertedText: string
  textBeforeInsert: string
  finalConnectionState: string
  tookMs: number
  finalText?: string
  waitedFor?: string[]
  syncMs?: number
  waitMs?: number
}

export interface RemoteSyncFailure {
  ok: false
  error: string
  finalConnectionState: string | null
}

export declare function formatSuccessLine(result: Omit<RemoteSyncSuccess, "ok">): string
export declare function formatFailureLine(result: { error: string; finalConnectionState?: string | null }): string
export declare function parseResultLine(line: string): RemoteSyncSuccess | RemoteSyncFailure
export declare function findAndParseResultLine(stdout: string): RemoteSyncSuccess | RemoteSyncFailure
