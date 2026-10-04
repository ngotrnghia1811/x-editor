// Hand-written declarations for `drive-login-core.mjs`, for the same reason
// as `install-core.d.mts`: the script stays plain JavaScript, and this file
// lets `packages/hub/tests/drive-login-core.test.ts` type-check.
export declare const LOGIN_STATUS_FILE_NAME: string
export declare const TOKEN_FILE_NAME: string
export declare const CLIENT_FILE_NAME: string
export declare const STALLED_CHECK_MS: number
export declare const LOGIN_USAGE_TEXT: string

export interface LoginArgs {
  hosts: string[]
  dir: string | null
  json: boolean
  help: boolean
}
export declare function parseLoginArgs(argv: string[], defaultHosts: string[]): { ok: true; args: LoginArgs } | { ok: false; error: string }
export declare function buildLoginStatusScript(options?: { dir?: string | null }): string
export declare function redactLoginText(text: string): string
export declare function parseStatusJson(text: string | undefined): Record<string, unknown> | null

export interface LoginRow {
  host: string
  read: boolean
  loggedIn: string
  account: string
  protection: string
  startupCheck: string
  afterUpdate: string
  client: string
  notes: string[]
}
export declare function evaluateLoginStatus(options: { host: string; values: Record<string, string>; nowMs: number }): LoginRow
export declare function formatLoginTable(rows: LoginRow[]): string
