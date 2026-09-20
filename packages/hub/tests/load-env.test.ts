import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadEnvFile } from "../src/load-env"

// Part 2.3 of the brief: the `.env` loader as a pure function, exercised
// against a temporary directory so the real repository `.env` is never
// read. Every variable name below is unique to this file, so cleanup in
// `afterEach` cannot mask a leftover value from another test file.
describe("loadEnvFile", () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "x-editor-load-env-"))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
    delete process.env["X_EDITOR_TEST_LOAD_ENV_A"]
    delete process.env["X_EDITOR_TEST_LOAD_ENV_B"]
    delete process.env["X_EDITOR_TEST_LOAD_ENV_EQUALS"]
  })

  it("loads two variables from a .env file", async () => {
    const envPath = path.join(dir, ".env")
    await writeFile(envPath, "X_EDITOR_TEST_LOAD_ENV_A=one\nX_EDITOR_TEST_LOAD_ENV_B=two\n")

    loadEnvFile(envPath)

    expect(process.env["X_EDITOR_TEST_LOAD_ENV_A"]).toBe("one")
    expect(process.env["X_EDITOR_TEST_LOAD_ENV_B"]).toBe("two")
  })

  it("keeps a variable already set in the environment", async () => {
    process.env["X_EDITOR_TEST_LOAD_ENV_A"] = "from-shell"
    const envPath = path.join(dir, ".env")
    await writeFile(envPath, "X_EDITOR_TEST_LOAD_ENV_A=from-file\n")

    loadEnvFile(envPath)

    expect(process.env["X_EDITOR_TEST_LOAD_ENV_A"]).toBe("from-shell")
  })

  it("returns cleanly when the file does not exist", () => {
    const missingPath = path.join(dir, "does-not-exist.env")
    expect(() => loadEnvFile(missingPath)).not.toThrow()
  })

  it("ignores a comment line and a blank line", async () => {
    const envPath = path.join(dir, ".env")
    await writeFile(envPath, "# a comment\n\nX_EDITOR_TEST_LOAD_ENV_A=one\n")

    loadEnvFile(envPath)

    expect(process.env["X_EDITOR_TEST_LOAD_ENV_A"]).toBe("one")
  })

  it("parses a value that contains an equals sign", async () => {
    const envPath = path.join(dir, ".env")
    await writeFile(envPath, "X_EDITOR_TEST_LOAD_ENV_EQUALS=a=b=c\n")

    loadEnvFile(envPath)

    expect(process.env["X_EDITOR_TEST_LOAD_ENV_EQUALS"]).toBe("a=b=c")
  })
})
