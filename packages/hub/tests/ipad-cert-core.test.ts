import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
// Relative paths, the same reason as `install-core.test.ts`.
import {
  chooseCaroot,
  DEFAULT_CERT_NAMES,
  DEFAULT_MKCERT,
  destinationFolder,
  isInsideFolder,
  leafCertificateProblems,
  MAX_LEAF_DAYS,
  parseIpadCertArgs,
  runIpadCert,
  safeCaroot,
  type IpadCertOptions,
} from "../../../scripts/lib/ipad-cert-core.mjs"
import { createTestTls, type TestTls } from "../../../scripts/lib/test-tls.mjs"

// Unit 26C-1: the certificate tool of the iPad web app. Each run uses a
// temporary CAROOT and a temporary destination. No test reads or changes
// the CAROOT of the user (`mkcert -CAROOT`), and no test runs `mkcert
// -install`.

describe("arguments", () => {
  it("needs exactly one of --user-data-dir and --dest", () => {
    expect(parseIpadCertArgs([])).toEqual({ error: "Give exactly one of --user-data-dir and --dest." })
    expect(parseIpadCertArgs(["--dest", "/a", "--user-data-dir", "/b"])).toEqual({ error: "Give exactly one of --user-data-dir and --dest." })
    expect(parseIpadCertArgs(["--dest"])).toEqual({ error: "--dest needs a value." })
    expect(parseIpadCertArgs(["--install"])).toEqual({ error: "Unknown option: --install" })
    expect(parseIpadCertArgs(["--help"])).toEqual({ help: true })
  })

  it("writes into ipad-tls of the user data folder, or into the given folder, with the names of this Mac by default", () => {
    const byUserData = parseIpadCertArgs(["--user-data-dir", "/tmp/ud"]) as IpadCertOptions
    expect(byUserData.names).toEqual(["my-mac.local", "192.0.2.14", "localhost"])
    expect(destinationFolder(byUserData)).toBe(path.resolve("/tmp/ud/ipad-tls"))
    const byDest = parseIpadCertArgs(["--dest", "/tmp/x", "--names", "a.local, 10.0.0.2", "--caroot", "/tmp/ca", "--mkcert", "/bin/mk"]) as IpadCertOptions
    expect(byDest).toMatchObject({ names: ["a.local", "10.0.0.2"], caroot: "/tmp/ca", mkcert: "/bin/mk" })
    expect(destinationFolder(byDest)).toBe(path.resolve("/tmp/x"))
    expect(parseIpadCertArgs(["--dest", "/tmp/x", "--names", "bad name;rm"])).toMatchObject({ error: expect.stringContaining("is not a host name") })
    expect(DEFAULT_CERT_NAMES).toEqual(["my-mac.local", "192.0.2.14", "localhost"])
  })
})

describe("leaf certificate rules", () => {
  let good: TestTls
  let long: TestTls
  beforeAll(() => {
    good = createTestTls({ names: ["my-mac.local", "192.0.2.14", "localhost"], days: 820 })
    long = createTestTls({ names: ["localhost"], days: 900 })
  })
  afterAll(() => {
    good.remove()
    long.remove()
  })

  it("passes a certificate for every name, for a server, signed by the CA, under 825 days", () => {
    expect(MAX_LEAF_DAYS).toBe(825)
    expect(leafCertificateProblems({ certPem: good.certPem, keyPem: good.keyPem, caPem: good.caPem, names: DEFAULT_CERT_NAMES })).toEqual([])
  })

  it("names each problem", () => {
    expect(leafCertificateProblems({ certPem: good.certPem, keyPem: good.keyPem, caPem: good.caPem, names: ["other.local", "10.0.0.9"] })).toEqual([
      "SubjectAltName has no dns:other.local",
      "SubjectAltName has no ip address:10.0.0.9",
    ])
    expect(leafCertificateProblems({ certPem: long.certPem, keyPem: long.keyPem, caPem: long.caPem, names: ["localhost"] })[0]).toMatch(/valid for 900\.0 days, and Apple accepts 825 days or fewer/)
    expect(leafCertificateProblems({ certPem: good.certPem, keyPem: long.keyPem, caPem: long.caPem, names: ["localhost"] })).toEqual([
      "the CA did not sign the certificate",
      "the key does not belong to the certificate",
    ])
  })
})

describe("runIpadCert", () => {
  let dir: string
  let tls: TestTls
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "x-editor-ipad-cert-test-"))
    tls = createTestTls({ names: ["my-mac.local", "192.0.2.14", "localhost"], days: 820 })
  })
  afterEach(async () => {
    tls.remove()
    await rm(dir, { recursive: true, force: true })
  })

  // A fake mkcert: it answers like mkcert 1.4.4 and writes the test leaf.
  function fakeExec(caroot: string, calls: string[][]) {
    return (command: string, args: string[], env: NodeJS.ProcessEnv): string => {
      calls.push([command, ...args, `CAROOT=${env["CAROOT"] ?? ""}`])
      if (args[0] === "-version") return "v1.4.4\n"
      if (args[0] === "-CAROOT") return `${caroot}\n`
      const certFile = args[args.indexOf("-cert-file") + 1] ?? ""
      const keyFile = args[args.indexOf("-key-file") + 1] ?? ""
      writeFileSync(certFile, tls.certPem)
      writeFileSync(keyFile, tls.keyPem)
      return ""
    }
  }

  it("writes cert.pem, key.pem, and ca.pem with mode 600, never runs -install, and never reads the CA key", async () => {
    const caroot = path.join(dir, "caroot")
    await import("node:fs/promises").then((fs) => fs.mkdir(caroot))
    await writeFile(path.join(caroot, "rootCA.pem"), tls.caPem)
    // An unreadable CA key: a read of it fails the run.
    await writeFile(path.join(caroot, "rootCA-key.pem"), "not for reading")
    await chmod(path.join(caroot, "rootCA-key.pem"), 0o000)
    const calls: string[][] = []
    const options = parseIpadCertArgs(["--user-data-dir", path.join(dir, "user-data"), "--caroot", caroot, "--mkcert", "/fake/mkcert"]) as IpadCertOptions
    const result = await runIpadCert(options, { exec: fakeExec(caroot, calls), repoRoot: path.join(dir, "repo") })
    const dest = path.join(dir, "user-data", "ipad-tls")
    expect(result.dest).toBe(dest)
    expect(readdirSync(dest).sort()).toEqual(["ca.pem", "cert.pem", "key.pem"])
    for (const name of ["ca.pem", "cert.pem", "key.pem"]) expect(statSync(path.join(dest, name)).mode & 0o777).toBe(0o600)
    expect(statSync(dest).mode & 0o777).toBe(0o700)
    expect(readFileSync(path.join(dest, "ca.pem"), "utf-8")).toBe(tls.caPem)
    expect(readFileSync(path.join(dest, "ca.pem"), "utf-8")).not.toContain("PRIVATE KEY")
    expect(calls.flat()).not.toContain("-install")
    expect(calls.every((call) => call.at(-1) === `CAROOT=${caroot}`)).toBe(true)
    expect(calls[2]?.slice(-4, -1)).toEqual(["my-mac.local", "192.0.2.14", "localhost"])
    expect(result.days).toBeLessThanOrEqual(825)
  })

  it("refuses a destination inside the repository and a certificate with a missing name", async () => {
    const caroot = path.join(dir, "caroot")
    await import("node:fs/promises").then((fs) => fs.mkdir(caroot))
    await writeFile(path.join(caroot, "rootCA.pem"), tls.caPem)
    const inside = parseIpadCertArgs(["--dest", path.join(dir, "repo", "certs"), "--caroot", caroot]) as IpadCertOptions
    await expect(runIpadCert(inside, { exec: fakeExec(caroot, []), repoRoot: path.join(dir, "repo") })).rejects.toThrow(/inside the repository/)
    const missing = parseIpadCertArgs(["--dest", path.join(dir, "out"), "--caroot", caroot, "--names", "localhost,other.local"]) as IpadCertOptions
    await expect(runIpadCert(missing, { exec: fakeExec(caroot, []) })).rejects.toThrow(/SubjectAltName has no dns:other.local/)
    expect(existsSync(path.join(dir, "out"))).toBe(false)
  })

  // Unit 27A: opencode sets XDG_DATA_HOME inside the repository, and mkcert
  // once made its CA there. The tool must never let mkcert write a CA into
  // the repository. Every case uses a temporary "repository" and a
  // temporary home folder.
  describe("CAROOT guard (unit 27A)", () => {
    const options = (extra: string[] = []) => parseIpadCertArgs(["--dest", path.join(dir, "out"), "--mkcert", "/fake/mkcert", ...extra]) as IpadCertOptions

    it("names the safe CAROOT of a normal Terminal on macOS and on Linux, and compares folders with no case on macOS", () => {
      expect(safeCaroot("darwin", "/Users/me")).toBe(path.join("/Users/me", "Library", "Application Support", "mkcert"))
      expect(safeCaroot("linux", "/home/me")).toBe(path.join("/home/me", ".local", "share", "mkcert"))
      expect(isInsideFolder("/Repo/A/b", "/repo/a", "darwin")).toBe(true)
      expect(isInsideFolder("/Repo/A/b", "/repo/a", "linux")).toBe(false)
      expect(isInsideFolder("/repo/ab", "/repo/a", "darwin")).toBe(false)
      expect(isInsideFolder("/repo/a", "/repo/a", "linux")).toBe(true)
    })

    it("refuses a --caroot inside the repository before mkcert runs, and names the safe folder and the command", async () => {
      const repo = path.join(dir, "repo")
      const calls: string[][] = []
      const run = runIpadCert(options(["--caroot", path.join(repo, ".opencode-workspace", "data", "mkcert")]), {
        exec: fakeExec(path.join(dir, "unused"), calls),
        repoRoot: repo,
        platform: "darwin",
        home: path.join(dir, "home"),
        env: {},
      })
      await expect(run).rejects.toThrow(/is inside the repository/)
      await expect(run).rejects.toThrow(`CAROOT="${path.join(dir, "home", "Library", "Application Support", "mkcert")}" node scripts/ipad-cert.mjs`)
      expect(calls).toEqual([])
      expect(existsSync(path.join(dir, "out"))).toBe(false)
    })

    it("refuses a CAROOT variable inside the repository, and a CAROOT that mkcert names inside it", async () => {
      const repo = path.join(dir, "repo")
      const inside = path.join(repo, "data", "mkcert")
      const calls: string[][] = []
      await expect(runIpadCert(options(), { exec: fakeExec(inside, calls), repoRoot: repo, platform: "linux", home: path.join(dir, "home"), env: { CAROOT: inside } })).rejects.toThrow(/is inside the repository/)
      expect(calls).toEqual([])
      // Linux reads XDG_DATA_HOME itself, so only the answer of mkcert names the folder.
      await expect(runIpadCert(options(), { exec: fakeExec(inside, calls), repoRoot: repo, platform: "linux", home: path.join(dir, "home"), env: { XDG_DATA_HOME: path.join(repo, "data") } })).rejects.toThrow(/is inside the repository/)
      expect(calls.map((call) => call[1])).toEqual(["-version", "-CAROOT"])
    })

    it("on macOS with XDG_DATA_HOME inside the repository and no CAROOT, passes the CAROOT of a normal Terminal to every mkcert call", async () => {
      const repo = path.join(dir, "repo")
      const home = path.join(dir, "home")
      const safe = path.join(home, "Library", "Application Support", "mkcert")
      expect(chooseCaroot({ optionCaroot: null, env: { XDG_DATA_HOME: path.join(repo, ".opencode-workspace", "data") }, platform: "darwin", home, repoRoot: repo })).toMatchObject({ caroot: safe })
      expect(chooseCaroot({ optionCaroot: null, env: { XDG_DATA_HOME: path.join(dir, "elsewhere") }, platform: "darwin", home, repoRoot: repo })).toEqual({ caroot: null, source: "mkcert -CAROOT" })
      await import("node:fs/promises").then((fs) => fs.mkdir(safe, { recursive: true }))
      await writeFile(path.join(safe, "rootCA.pem"), tls.caPem)
      const calls: string[][] = []
      const lines: string[] = []
      const result = await runIpadCert(options(), {
        exec: fakeExec(safe, calls),
        repoRoot: repo,
        platform: "darwin",
        home,
        env: { XDG_DATA_HOME: path.join(repo, ".opencode-workspace", "data") },
        log: (line) => lines.push(line),
      })
      expect(result.caroot).toBe(safe)
      expect(calls.length).toBe(3)
      expect(calls.every((call) => call.at(-1) === `CAROOT=${safe}`)).toBe(true)
      expect(lines[0]).toContain("XDG_DATA_HOME points inside the repository")
    })
  })

  // The real mkcert of this Mac, with a temporary CAROOT. The machines with
  // no mkcert skip this test.
  it.skipIf(!existsSync(DEFAULT_MKCERT))("makes a certificate for the iPad with the real mkcert and a temporary CAROOT", async () => {
    const caroot = path.join(dir, "real-caroot")
    const options = parseIpadCertArgs(["--dest", path.join(dir, "real"), "--caroot", caroot, "--names", "my-mac.local,192.0.2.14,localhost"]) as IpadCertOptions
    const result = await runIpadCert(options)
    expect(result.caroot).toBe(caroot)
    expect(result.mkcertVersion).toMatch(/^v1\.4\./)
    expect(result.days).toBeLessThanOrEqual(825)
    // The CA key stays in the temporary CAROOT, and only there.
    expect(existsSync(path.join(caroot, "rootCA-key.pem"))).toBe(true)
    expect(readdirSync(path.join(dir, "real")).sort()).toEqual(["ca.pem", "cert.pem", "key.pem"])
    const read = (name: string): string => readFileSync(path.join(dir, "real", name), "utf-8")
    expect(leafCertificateProblems({ certPem: read("cert.pem"), keyPem: read("key.pem"), caPem: read("ca.pem"), names: DEFAULT_CERT_NAMES })).toEqual([])
  })
})
