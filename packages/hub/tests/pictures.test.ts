import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import http from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { IMAGE_BYTE_LIMIT } from "../src/image-names"
import { inkKeyOf, isPictureKey, pictureKeyFromUrlPath, pictureKeyToUrlPath } from "../src/picture-paths"
import { createPictureStore } from "../src/pictures"
import { startHub, type Hub } from "../src/server"

// Unit 35C (Q-A 19.5): the picture routes of the hub. Every route test runs
// a real hub on an ephemeral port with a temporary data folder.
const ORIGIN = "http://127.0.0.1:5173"
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const PNG_OTHER = Buffer.concat([PNG, Buffer.from([0])])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>')

// The same vectors sit in packages/editor/tests/picture-path.test.ts. A
// change of one rule must change both lists.
const KEY_VECTORS: Array<[string, boolean]> = [
  ["fig.png", true],
  ["blog-figures/fig.png", true],
  ["blog-figures/fig (ink).png", true],
  ["blog-figures/src/a.JPG", true],
  ["Café/é.webp", true],
  ["", false],
  ["/abs/fig.png", false],
  ["../fig.png", false],
  ["a/../fig.png", false],
  ["a/./fig.png", false],
  ["a//fig.png", false],
  ["a\\fig.png", false],
  [".hidden/fig.png", false],
  ["a/.fig.png", false],
  ["a/fig.txt", false],
  ["a/fig", false],
  ["a/ fig.png", false],
  ["a/fig.png ", false],
  ["a/b\u0000.png", false],
  ["a/b\nc.png", false],
  [`${"a".repeat(201)}.png`, false],
  [`${"a/".repeat(8)}fig.png`, false],
]

// Unit 38K (Q-A 19.5, 19.6, 41.4): the ink copy of a key. The same list sits
// in packages/editor/tests/picture-path.test.ts and
// packages/desktop/tests/markdown-pictures.test.ts. A change of one rule must
// change all three lists.
const INK_VECTORS: Array<[string, string | null]> = [
  ["fig.png", "fig (ink).png"],
  ["blog-figures/fig.png", "blog-figures/fig (ink).png"],
  ["BLOGPOST/blog-figures/OComp-1.png", "BLOGPOST/blog-figures/OComp-1 (ink).png"],
  ["blog-figures/my fig (v2).png", "blog-figures/my fig (v2) (ink).png"],
  ["blog-figures/fig(ink).png", "blog-figures/fig(ink) (ink).png"],
  ["Café/é.png", "Café/é (ink).png"],
  ["blog-figures/src/Fig.PNG", "blog-figures/src/Fig (ink).png"],
  [`${"a".repeat(190)}.png`, `${"a".repeat(190)} (ink).png`],
  [`${"a".repeat(191)}.png`, null],
  // A copy shows as itself: no second copy.
  ["blog-figures/fig (ink).png", null],
  ["blog-figures/fig (ink).PNG", null],
  ["blog-figures/fig (ink) (ink).png", null],
  // Only a png has a copy.
  ["blog-figures/fig.jpg", null],
  ["blog-figures/fig.jpeg", null],
  ["blog-figures/fig.webp", null],
  ["blog-figures/fig.gif", null],
  ["blog-figures/fig.svg", null],
  ["blog-figures/fig.png.jpg", null],
  ["blog-figures/fig.pngx", null],
  ["blog-figures/fig", null],
  // A key that is no safe key, and the hidden temp file of x-pdf.
  ["", null],
  ["../fig.png", null],
  ["/abs/fig.png", null],
  ["a\\fig.png", null],
  [".hidden/fig.png", null],
  ["a/.fig.png", null],
  ["blog-figures/.x-pdf-abcdef123456.tmp", null],
  [".x-pdf-abcdef123456.tmp", null],
]

describe("picture key rules", () => {
  it.each(KEY_VECTORS)("isPictureKey(%j) is %s", (key, expected) => {
    expect(isPictureKey(key)).toBe(expected)
  })

  it.each(INK_VECTORS)("inkKeyOf(%j) is %j", (key, expected) => {
    expect(inkKeyOf(key)).toBe(expected)
  })

  it("gives a copy that is a safe key, in the folder of the original", () => {
    for (const [, ink] of INK_VECTORS) {
      if (ink === null) continue
      expect(isPictureKey(ink)).toBe(true)
    }
  })

  it("builds a URL path with one encoded part for each folder", () => {
    expect(pictureKeyToUrlPath("blog-figures/fig (ink).png")).toBe("blog-figures/fig%20(ink).png")
    expect(pictureKeyToUrlPath("a b/c%d.png")).toBe("a%20b/c%25d.png")
  })

  it("reads a URL path back and refuses an encoded slash, a bad escape and an unsafe key", () => {
    expect(pictureKeyFromUrlPath("blog-figures/fig%20(ink).png")).toBe("blog-figures/fig (ink).png")
    expect(pictureKeyFromUrlPath("blog-figures%2Ffig.png")).toBe(null)
    expect(pictureKeyFromUrlPath("blog-figures%5Cfig.png")).toBe(null)
    expect(pictureKeyFromUrlPath("%2e%2e/fig.png")).toBe(null)
    expect(pictureKeyFromUrlPath("a/%E0%A4%A.png")).toBe(null)
    expect(pictureKeyFromUrlPath("")).toBe(null)
    expect(pictureKeyFromUrlPath("a/fig.txt")).toBe(null)
  })
})

describe("hub pictures", () => {
  let dataDir: string
  let hub: Hub | undefined

  async function start(): Promise<Hub> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [] })
    return hub
  }

  function base(): string {
    return `http://127.0.0.1:${hub?.port ?? 0}`
  }

  function put(key: string, body: Buffer, headers: Record<string, string> = { origin: ORIGIN }): Promise<Response> {
    return fetch(`${base()}/pictures/${pictureKeyToUrlPath(key)}`, { method: "PUT", headers: { "content-type": "application/octet-stream", ...headers }, body: new Uint8Array(body) })
  }

  // WHY raw http: fetch removes `..` parts from a URL before it sends it.
  // The hub must refuse the raw form too.
  function rawRequest(method: string, rawPath: string, body?: Buffer): Promise<number> {
    return new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port: hub?.port ?? 0, method, path: rawPath, headers: { origin: ORIGIN } }, (response) => {
        response.resume()
        response.on("end", () => resolve(response.statusCode ?? 0))
      })
      request.on("error", reject)
      request.end(body)
    })
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-pictures-"))
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  it("creates a picture in a subfolder with 201, reads it back, and lists it with its hash", async () => {
    await start()
    const created = await put("blog-figures/fig (ink).png", PNG)
    expect(created.status).toBe(201)
    const createdBody = (await created.json()) as { path: string; created: boolean; replaced: boolean; sha256: string }
    expect(createdBody).toMatchObject({ path: "blog-figures/fig (ink).png", created: true, replaced: false })
    expect(createdBody.sha256).toMatch(/^[0-9a-f]{64}$/)
    const read = await fetch(`${base()}/pictures/blog-figures/fig%20(ink).png`, { headers: { origin: ORIGIN } })
    expect(read.status).toBe(200)
    expect(read.headers.get("content-type")).toBe("image/png")
    expect(read.headers.get("x-content-type-options")).toBe("nosniff")
    expect(read.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox")
    expect(read.headers.get("x-picture-sha256")).toBe(createdBody.sha256)
    expect(read.headers.get("etag")).toBe(`"${createdBody.sha256}"`)
    expect(Buffer.from(await read.arrayBuffer()).equals(PNG)).toBe(true)
    const list = (await (await fetch(`${base()}/pictures`, { headers: { origin: ORIGIN } })).json()) as { pictures: Array<{ path: string; bytes: number; sha256: string }> }
    expect(list.pictures).toHaveLength(1)
    expect(list.pictures[0]).toMatchObject({ path: "blog-figures/fig (ink).png", bytes: PNG.length, sha256: createdBody.sha256 })
    // The bytes are in the data folder under the same relative path.
    expect((await readFile(path.join(dataDir, "pictures", "blog-figures", "fig (ink).png"))).equals(PNG)).toBe(true)
  })

  it("stores an SVG with its own type", async () => {
    await start()
    expect((await put("a/b/logo.svg", SVG)).status).toBe(201)
    expect((await fetch(`${base()}/pictures/a/b/logo.svg`)).headers.get("content-type")).toBe("image/svg+xml")
  })

  it("allows a read with no Origin header, as an img tag of an allowed page does", async () => {
    await start()
    await put("a/fig.png", PNG)
    expect((await fetch(`${base()}/pictures/a/fig.png`)).status).toBe(200)
  })

  it("answers 200 for the same bytes and REPLACES the picture for other bytes", async () => {
    await start()
    expect((await put("a/fig.png", PNG)).status).toBe(201)
    const same = await put("a/fig.png", PNG)
    expect(same.status).toBe(200)
    expect(await same.json()).toMatchObject({ created: false, replaced: false })
    const other = await put("a/fig.png", PNG_OTHER)
    expect(other.status).toBe(200)
    expect(await other.json()).toMatchObject({ created: false, replaced: true })
    const read = await fetch(`${base()}/pictures/a/fig.png`)
    expect(Buffer.from(await read.arrayBuffer()).equals(PNG_OTHER)).toBe(true)
  })

  it("changes the hash in the list when a picture is replaced", async () => {
    await start()
    await put("a/fig.png", PNG)
    const first = (await (await fetch(`${base()}/pictures`)).json()) as { pictures: Array<{ sha256: string }> }
    await put("a/fig.png", PNG_OTHER)
    const second = (await (await fetch(`${base()}/pictures`)).json()) as { pictures: Array<{ sha256: string }> }
    expect(second.pictures[0]?.sha256).not.toBe(first.pictures[0]?.sha256)
  })

  it("answers 403 for a foreign origin on every picture route and stores nothing", async () => {
    await start()
    const foreign = { origin: "https://evil.example" }
    expect((await put("a/fig.png", PNG, foreign)).status).toBe(403)
    expect((await fetch(`${base()}/pictures`, { headers: foreign })).status).toBe(403)
    expect((await fetch(`${base()}/pictures/a/fig.png`, { headers: foreign })).status).toBe(403)
    await expect(readdir(path.join(dataDir, "pictures"))).rejects.toThrow()
  })

  it("answers 413 for a picture over 20 MB and writes nothing", async () => {
    await start()
    const big = Buffer.alloc(IMAGE_BYTE_LIMIT + 1)
    PNG.copy(big)
    expect((await put("a/big.png", big)).status).toBe(413)
    expect((await fetch(`${base()}/pictures/a/big.png`)).status).toBe(404)
  })

  it("answers 404 for a missing picture and for a path of the wrong form", async () => {
    await start()
    expect((await fetch(`${base()}/pictures/a/missing.png`)).status).toBe(404)
    expect((await fetch(`${base()}/pictures/a/notes.txt`)).status).toBe(404)
    expect((await fetch(`${base()}/pictures/a%2Fb.png`)).status).toBe(404)
  })

  it("refuses a path that leaves the folder and writes nothing outside it", async () => {
    await start()
    expect(await rawRequest("PUT", "/pictures/../escape.png", PNG)).toBe(404)
    expect(await rawRequest("PUT", "/pictures/%2e%2e/escape.png", PNG)).toBe(404)
    expect(await rawRequest("PUT", "/pictures/a/../../escape.png", PNG)).toBe(404)
    expect(await rawRequest("PUT", "/pictures/a%2F..%2F..%2Fescape.png", PNG)).toBe(404)
    expect(await rawRequest("PUT", "/pictures//abs.png", PNG)).toBe(404)
    expect(await rawRequest("GET", "/pictures/../package.json")).toBe(404)
    await expect(readFile(path.join(dataDir, "escape.png"))).rejects.toThrow()
    await expect(readFile(path.join(path.dirname(dataDir), "escape.png"))).rejects.toThrow()
    await expect(readdir(path.join(dataDir, "pictures"))).rejects.toThrow()
  })

  it("answers 404 for a wrong extension and 400 for an empty body or bytes that are no image", async () => {
    await start()
    expect((await put("a/notes.txt", PNG)).status).toBe(404)
    expect((await put("a/empty.png", Buffer.alloc(0))).status).toBe(400)
    expect((await put("a/fake.png", Buffer.from("hello world"))).status).toBe(400)
    expect((await put("a/wrong.gif", PNG)).status).toBe(400)
  })

  it("writes through a temporary file and leaves no temporary file behind", async () => {
    await start()
    await put("a/fig.png", PNG)
    await put("a/fig.png", PNG_OTHER)
    const names = await readdir(path.join(dataDir, "pictures", "a"))
    expect(names.filter((name) => name.endsWith(".tmp"))).toEqual([])
    expect(names).toEqual(["fig.png"])
  })

  it("does not list a temporary file or a hidden file", async () => {
    await start()
    await put("a/fig.png", PNG)
    await writeFile(path.join(dataDir, "pictures", "a", ".half.1.tmp"), "half")
    await writeFile(path.join(dataDir, "pictures", "a", "notes.txt"), "text")
    const list = (await (await fetch(`${base()}/pictures`)).json()) as { pictures: Array<{ path: string }> }
    expect(list.pictures.map((picture) => picture.path)).toEqual(["a/fig.png"])
  })

  it("answers 409 when a file blocks the folder of a picture", async () => {
    await start()
    await put("a.png", PNG)
    expect((await put("a.png/inner.png", PNG)).status).toBe(409)
  })

  it("does not follow a link inside the picture folder", async () => {
    await start()
    await put("a/fig.png", PNG)
    await writeFile(path.join(dataDir, "secret.png"), PNG_OTHER)
    await symlink(path.join(dataDir, "secret.png"), path.join(dataDir, "pictures", "a", "link.png"))
    expect((await fetch(`${base()}/pictures/a/link.png`)).status).toBe(404)
    const list = (await (await fetch(`${base()}/pictures`)).json()) as { pictures: Array<{ path: string }> }
    expect(list.pictures.map((picture) => picture.path)).toEqual(["a/fig.png"])
  })

  it("refuses a delete and a post, and a put on the list", async () => {
    await start()
    await put("a/fig.png", PNG)
    expect((await fetch(`${base()}/pictures/a/fig.png`, { method: "DELETE", headers: { origin: ORIGIN } })).status).not.toBe(200)
    expect((await fetch(`${base()}/pictures/a/fig.png`)).status).toBe(200)
    expect((await fetch(`${base()}/pictures`, { method: "PUT", headers: { origin: ORIGIN } })).status).toBe(405)
    expect((await fetch(`${base()}/pictures/a/fig.png`, { method: "POST", headers: { origin: ORIGIN } })).status).toBe(405)
  })

  it("keeps the 35A image routes as they were", async () => {
    await start()
    const created = await fetch(`${base()}/images/photo.png`, { method: "PUT", headers: { origin: ORIGIN }, body: new Uint8Array(PNG) })
    expect(created.status).toBe(201)
    const list = (await (await fetch(`${base()}/pictures`)).json()) as { pictures: unknown[] }
    expect(list.pictures).toEqual([])
  })
})

describe("picture store", () => {
  let dataDir: string

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-picture-store-"))
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it("refuses an unsafe key itself, before any disk access", async () => {
    const store = createPictureStore(dataDir)
    expect((await store.write("../x.png", PNG)).status).toBe(400)
    expect((await store.write("/x.png", PNG)).status).toBe(400)
    expect((await store.read("../x.png")).status).toBe(404)
    await expect(readdir(path.join(dataDir, "pictures"))).rejects.toThrow()
  })

  it("lists nothing for a data folder with no pictures", async () => {
    const store = createPictureStore(dataDir)
    expect(await store.list()).toEqual({ status: 200, body: { pictures: [] } })
  })

  it("keeps a list hash when the file is the same and updates it when the file changes", async () => {
    const store = createPictureStore(dataDir)
    await store.write("a/fig.png", PNG)
    await mkdir(path.join(dataDir, "pictures", "a"), { recursive: true })
    const first = ((await store.list()).body as { pictures: Array<{ sha256: string }> }).pictures[0]?.sha256
    const again = ((await store.list()).body as { pictures: Array<{ sha256: string }> }).pictures[0]?.sha256
    expect(again).toBe(first)
    await store.write("a/fig.png", PNG_OTHER)
    const changed = ((await store.list()).body as { pictures: Array<{ sha256: string }> }).pictures[0]?.sha256
    expect(changed).not.toBe(first)
  })
})
