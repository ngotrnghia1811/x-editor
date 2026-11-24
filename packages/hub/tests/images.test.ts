import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { startHub, type Hub } from "../src/server"
import {
  IMAGE_BYTE_LIMIT,
  imageBytesFitName,
  imageNameOfSrc,
  imageSrcOf,
  isImageFileName,
  pickImageName,
  sanitizeImageName,
  sniffImageExtension,
} from "../src/image-names"

// Unit 35A (Q-A 14.4): the image routes of the hub. Every test runs a real
// hub on an ephemeral port with a temporary data folder.
const ORIGIN = "http://127.0.0.1:5173"
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const PNG_OTHER = Buffer.concat([PNG, Buffer.from([0])])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>')

describe("hub images", () => {
  let dataDir: string
  let hub: Hub | undefined

  async function start(): Promise<Hub> {
    hub = await startHub({ host: "127.0.0.1", port: 0, dataDir, allowedOrigins: [] })
    return hub
  }

  function base(): string {
    return `http://127.0.0.1:${hub?.port ?? 0}`
  }

  function put(name: string, body: Buffer, headers: Record<string, string> = { origin: ORIGIN }): Promise<Response> {
    return fetch(`${base()}/images/${encodeURIComponent(name)}`, { method: "PUT", headers: { "content-type": "application/octet-stream", ...headers }, body: new Uint8Array(body) })
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "x-editor-hub-images-"))
  })

  afterEach(async () => {
    await hub?.close()
    hub = undefined
    await rm(dataDir, { recursive: true, force: true })
  })

  it("creates an image with 201, reads it back, and lists it", async () => {
    await start()
    const created = await put("photo.png", PNG)
    expect(created.status).toBe(201)
    expect(await created.json()).toEqual({ name: "photo.png", created: true })
    const read = await fetch(`${base()}/images/photo.png`, { headers: { origin: ORIGIN } })
    expect(read.status).toBe(200)
    expect(read.headers.get("content-type")).toBe("image/png")
    expect(read.headers.get("x-content-type-options")).toBe("nosniff")
    expect(read.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox")
    expect(Buffer.from(await read.arrayBuffer()).equals(PNG)).toBe(true)
    const list = await fetch(`${base()}/images`, { headers: { origin: ORIGIN } })
    expect(await list.json()).toEqual({ images: [{ name: "photo.png", bytes: PNG.length }] })
    // The bytes are in the data folder, not elsewhere.
    expect((await readFile(path.join(dataDir, "images", "photo.png"))).equals(PNG)).toBe(true)
  })

  it("stores an SVG with its own type", async () => {
    await start()
    expect((await put("logo.svg", SVG)).status).toBe(201)
    const read = await fetch(`${base()}/images/logo.svg`)
    expect(read.headers.get("content-type")).toBe("image/svg+xml")
  })

  it("allows a read with no Origin header, as an img tag of an allowed page does", async () => {
    await start()
    await put("photo.png", PNG)
    expect((await fetch(`${base()}/images/photo.png`)).status).toBe(200)
  })

  it("answers 200 for the same bytes under the same name and 409 for other bytes", async () => {
    await start()
    expect((await put("photo.png", PNG)).status).toBe(201)
    const again = await put("photo.png", PNG)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ name: "photo.png", created: false })
    const other = await put("photo.png", PNG_OTHER)
    expect(other.status).toBe(409)
    // The first image is still there.
    const read = await fetch(`${base()}/images/photo.png`)
    expect(Buffer.from(await read.arrayBuffer()).equals(PNG)).toBe(true)
  })

  it("answers 403 for a foreign origin on every image route and stores nothing", async () => {
    await start()
    const foreign = { origin: "https://evil.example" }
    expect((await put("photo.png", PNG, foreign)).status).toBe(403)
    expect((await fetch(`${base()}/images`, { headers: foreign })).status).toBe(403)
    expect((await fetch(`${base()}/images/photo.png`, { headers: foreign })).status).toBe(403)
    await expect(readdir(path.join(dataDir, "images"))).rejects.toThrow()
  })

  it("answers 413 for an image over 20 MB and writes nothing", async () => {
    await start()
    const big = Buffer.alloc(IMAGE_BYTE_LIMIT + 1)
    PNG.copy(big)
    const response = await put("big.png", big)
    expect(response.status).toBe(413)
    expect((await fetch(`${base()}/images/big.png`)).status).toBe(404)
  })

  it("answers 404 for a missing image and for a name with the wrong form", async () => {
    await start()
    expect((await fetch(`${base()}/images/missing.png`)).status).toBe(404)
    expect((await fetch(`${base()}/images/..%2F..%2Fpackage.json`)).status).toBe(404)
    expect((await fetch(`${base()}/images/notes.txt`)).status).toBe(404)
  })

  it("answers 400 for a bad name, an empty body, or bytes that are no image", async () => {
    await start()
    expect((await put("notes.txt", PNG)).status).toBe(400)
    expect((await put(".hidden.png", PNG)).status).toBe(400)
    expect((await put("empty.png", Buffer.alloc(0))).status).toBe(400)
    expect((await put("fake.png", Buffer.from("hello world"))).status).toBe(400)
    expect((await put("wrong.gif", PNG)).status).toBe(400)
  })

  it("writes through a temporary file and leaves no temporary file behind", async () => {
    await start()
    await put("a.png", PNG)
    await put("b.png", PNG_OTHER.subarray(0, PNG.length))
    const names = await readdir(path.join(dataDir, "images"))
    expect(names.filter((name) => name.endsWith(".tmp"))).toEqual([])
    expect(names).toContain("a.png")
  })

  it("does not list a temporary file", async () => {
    await start()
    await put("a.png", PNG)
    const { writeFile } = await import("node:fs/promises")
    await writeFile(path.join(dataDir, "images", ".half.1.tmp"), "half")
    const list = (await (await fetch(`${base()}/images`)).json()) as { images: Array<{ name: string }> }
    expect(list.images.map((image) => image.name)).toEqual(["a.png"])
  })

  it("refuses a delete, a post, and a put on the list", async () => {
    await start()
    await put("photo.png", PNG)
    expect((await fetch(`${base()}/images/photo.png`, { method: "DELETE", headers: { origin: ORIGIN } })).status).not.toBe(200)
    expect((await fetch(`${base()}/images/photo.png`)).status).toBe(200)
    expect((await fetch(`${base()}/images`, { method: "PUT", headers: { origin: ORIGIN } })).status).toBe(405)
    expect((await fetch(`${base()}/images/photo.png`, { method: "POST", headers: { origin: ORIGIN } })).status).toBe(405)
  })

  it("answers the preflight of a PUT for an allowed origin", async () => {
    await start()
    const response = await fetch(`${base()}/images/photo.png`, {
      method: "OPTIONS",
      headers: { origin: ORIGIN, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" },
    })
    expect(response.status).toBe(204)
    expect(response.headers.get("access-control-allow-methods")).toContain("PUT")
  })
})

describe("image name rules", () => {
  it("accepts a plain name and refuses a path, a hidden name, and a wrong extension", () => {
    expect(isImageFileName("photo.png")).toBe(true)
    expect(isImageFileName("My photo 2.JPG")).toBe(true)
    expect(isImageFileName("a/b.png")).toBe(false)
    expect(isImageFileName("a..b.png")).toBe(false)
    expect(isImageFileName("..a.png")).toBe(false)
    expect(isImageFileName(".hidden.png")).toBe(false)
    expect(isImageFileName("notes.txt")).toBe(false)
    expect(isImageFileName("png")).toBe(false)
    expect(isImageFileName(`${"a".repeat(130)}.png`)).toBe(false)
  })

  it("makes a dropped name safe and keeps a lowercase extension", () => {
    expect(sanitizeImageName("Photo.PNG")).toBe("Photo.png")
    expect(sanitizeImageName('a:b*c?"d.jpg')).toBe("a-b-c--d.jpg")
    expect(sanitizeImageName("/tmp/x/shot.webp")).toBe("shot.webp")
    expect(sanitizeImageName("")).toBe("image.png")
    expect(sanitizeImageName(".png")).toBe("image.png")
    expect(sanitizeImageName("noext", "gif")).toBe("noext.gif")
  })

  it("adds a space and a number on a clash, with case and Unicode folded", () => {
    expect(pickImageName("photo.png", [])).toBe("photo.png")
    expect(pickImageName("photo.png", ["photo.png"])).toBe("photo 2.png")
    expect(pickImageName("photo.png", ["Photo.PNG", "photo 2.png"])).toBe("photo 3.png")
    expect(pickImageName("caf\u00e9.png", ["cafe\u0301.png"])).toBe("caf\u00e9 2.png")
  })

  it("writes and reads the Markdown path with escapes", () => {
    expect(imageSrcOf("photo.png")).toBe("images/photo.png")
    expect(imageSrcOf("my photo (1).png")).toBe("images/my%20photo%20%281%29.png")
    expect(imageNameOfSrc("images/my%20photo%20%281%29.png")).toBe("my photo (1).png")
    expect(imageNameOfSrc("images/photo.png")).toBe("photo.png")
    expect(imageNameOfSrc("images/sub/photo.png")).toBe(null)
    expect(imageNameOfSrc("images/%2e%2e%2fa.png")).toBe(null)
    expect(imageNameOfSrc("https://x.example/images/a.png")).toBe(null)
    expect(imageNameOfSrc("images/%E0%A4%A.png")).toBe(null)
  })

  it("reads the kind of an image from its bytes", () => {
    expect(sniffImageExtension(PNG)).toBe("png")
    expect(sniffImageExtension(SVG)).toBe("svg")
    expect(sniffImageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg")
    expect(sniffImageExtension(Buffer.from("GIF89a"))).toBe("gif")
    expect(sniffImageExtension(Buffer.from("RIFF\0\0\0\0WEBP"))).toBe("webp")
    expect(sniffImageExtension(Buffer.from("plain text"))).toBe(null)
    expect(imageBytesFitName("a.jpeg", Buffer.from([0xff, 0xd8, 0xff]))).toBe(true)
    expect(imageBytesFitName("a.png", Buffer.from([0xff, 0xd8, 0xff]))).toBe(false)
  })
})
