// Unit 26B: proves `scripts/verify-drive-files.mjs` against the fake Drive
// server, with no Google account. Run: node --test scripts/test/verify-drive-files.test.mjs
// The desktop build must exist (`pnpm --filter @x-editor/desktop build`).
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

test("the real Drive check passes against the fake Drive server and prints no secret", () => {
  const result = spawnSync(process.execPath, ["scripts/verify-drive-files.mjs", "--fake", "--skip-build"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { ...process.env, X_EDITOR_DRIVE: "0" },
    timeout: 120_000,
  })
  const output = `${result.stdout}\n${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /^RESULT: 16 passed, 0 failed$/m)
  assert.doesNotMatch(output, /^FAIL /m)
  for (const secret of ["fake-client-secret", "fake-refresh-", "fake-access-", "fake-code-", "Bearer fake"]) {
    assert.ok(!output.includes(secret), `the output holds "${secret}"`)
  }
  assert.match(output, /deleted for good \| 404 notFound after the delete/)
})
