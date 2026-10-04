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
  assert.match(output, /^RESULT: 23 passed, 0 failed$/m)
  assert.doesNotMatch(output, /^FAIL /m)
  for (const secret of ["fake-client-secret", "fake-refresh-", "fake-access-", "fake-code-", "Bearer fake"]) {
    assert.ok(!output.includes(secret), `the output holds "${secret}"`)
  }
  assert.match(output, /deleted for good \| 404 notFound after the delete/)
  // Unit 26B-fix, F1: the second login of the same Cloud project.
  assert.match(output, /^PASS \| Second login with its own token folder: the same account, and another refresh token \| .*the two refresh tokens differ=true/m)
  assert.match(output, /^PASS \| Second login finds the same folder "x-editor files" \|/m)
  assert.match(output, /^PASS \| Second login reads the image bytes of the PNG of the first login/m)
  assert.match(output, /^PASS \| Fake server only: a login of another Cloud project sees neither the folder nor the files/m)
})

test("refuses a second token folder that is the token folder of the first login", () => {
  const result = spawnSync(process.execPath, ["scripts/verify-drive-files.mjs", "--skip-build", "--token-dir", "/tmp/xe-same", "--second-token-dir", "/tmp/xe-same"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { ...process.env, X_EDITOR_DRIVE: "0" },
    timeout: 60_000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /--second-token-dir must name another folder than the token folder of the first login/)
})
