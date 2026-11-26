import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  EXPORT_FILES_TOKEN,
  filesFolderName,
  htmlFileName,
  htmlTargetPath,
  isSafePictureName,
  MAX_HTML_BYTES,
  MAX_PICTURE_BYTES,
  MAX_PICTURE_FILES,
  rewriteFileAddresses,
  validateHtmlExportRequest,
  writeHtmlExport,
} from "../src/main/html-export"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
const PNG_OTHER = Buffer.concat([PNG, Buffer.from([0])])

// Unit 37A: the rules of "Export HTML" (`src/main/html-export.ts`). The file
// tests use temp folders only.

describe("the file name of the Save dialog", () => {
  it("is the title with .html", () => {
    expect(htmlFileName("Trip plan")).toBe("Trip plan.html")
  })

  it("replaces the characters that a file name cannot hold, and drops a leading dot", () => {
    expect(htmlFileName('a/b\\c:d*e?f"g<h>i|j')).toBe("a b c d e f g h i j.html")
    expect(htmlFileName("../../etc/passwd")).toBe("etc passwd.html")
    expect(htmlFileName("line\nbreak\u0007")).toBe("line break.html")
  })

  it("gives Untitled.html for an empty title or a value that is not text, and cuts a long title", () => {
    expect(htmlFileName("   ")).toBe("Untitled.html")
    expect(htmlFileName(42)).toBe("Untitled.html")
    expect(htmlFileName("x".repeat(500))).toBe(`${"x".repeat(120)}.html`)
  })
})

describe("the path and the folder of the page", () => {
  it("adds .html when the dialog gave no .html or .htm ending", () => {
    expect(htmlTargetPath("/tmp/post")).toBe("/tmp/post.html")
    expect(htmlTargetPath("/tmp/post.html")).toBe("/tmp/post.html")
    expect(htmlTargetPath("/tmp/Post.HTM")).toBe("/tmp/Post.HTM")
    expect(htmlTargetPath("/tmp/post.md")).toBe("/tmp/post.md.html")
  })

  it("names the folder <name> files", () => {
    expect(filesFolderName("/tmp/My post.html")).toBe("My post files")
    expect(filesFolderName("/tmp/a.b.htm")).toBe("a.b files")
    expect(filesFolderName("/tmp/.html")).toBe("Untitled files")
  })
})

describe("the picture name rule", () => {
  it("accepts a plain picture file name", () => {
    expect(isSafePictureName("fig one (ink).png")).toBe(true)
    expect(isSafePictureName("Photo.JPG")).toBe(true)
  })

  it("refuses a separator, a leading dot, control characters, a long name, and a file that is not a picture", () => {
    for (const bad of ["a/b.png", "a\\b.png", "../x.png", ".hidden.png", "a\u0000.png", "x".repeat(121) + ".png", "notes.txt", "", " a.png", "a.png ", 5]) {
      expect(isSafePictureName(bad)).toBe(false)
    }
  })
})

describe("the request check", () => {
  function files(...names: string[]): { name: string; bytes: ArrayBuffer }[] {
    return names.map((name) => ({ name, bytes: new Uint8Array(PNG).buffer }))
  }

  it("accepts a page with pictures as ArrayBuffer or Uint8Array", () => {
    const checked = validateHtmlExportRequest({ title: "Post", html: "<p>x</p>", files: [...files("a.png"), { name: "b.png", bytes: new Uint8Array(PNG) }] })
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    expect(checked.request.files.map((file) => file.name)).toEqual(["a.png", "b.png"])
    expect(checked.request.files[0]?.bytes.equals(PNG)).toBe(true)
    expect(checked.request.files[1]?.bytes.equals(PNG)).toBe(true)
  })

  it("refuses a value that is not a request", () => {
    for (const value of [undefined, null, "x", 3, {}, { html: "" , files: [] }, { html: "x" }, { html: "x", files: "no" }]) {
      expect(validateHtmlExportRequest(value).ok).toBe(false)
    }
  })

  it("refuses a bad picture name or bad bytes", () => {
    expect(validateHtmlExportRequest({ html: "x", files: [{ name: "../a.png", bytes: new ArrayBuffer(1) }] }).ok).toBe(false)
    expect(validateHtmlExportRequest({ html: "x", files: [{ name: "a.png", bytes: "text" }] }).ok).toBe(false)
    expect(validateHtmlExportRequest({ html: "x", files: [{ name: "a.png" }] }).ok).toBe(false)
  })

  it("refuses two pictures with the same name, even in another case", () => {
    expect(validateHtmlExportRequest({ html: "x", files: files("a.png", "A.PNG") }).ok).toBe(false)
  })

  it("refuses a page over 8 MiB, a picture over 25 MB, too many pictures, and too many bytes", () => {
    expect(validateHtmlExportRequest({ html: "x".repeat(MAX_HTML_BYTES + 1), files: [] }).ok).toBe(false)
    expect(validateHtmlExportRequest({ html: "x".repeat(MAX_HTML_BYTES), files: [] }).ok).toBe(true)
    expect(validateHtmlExportRequest({ html: "x", files: [{ name: "a.png", bytes: new ArrayBuffer(MAX_PICTURE_BYTES + 1) }] }).ok).toBe(false)
    const many = Array.from({ length: MAX_PICTURE_FILES + 1 }, (_, index) => ({ name: `p${index}.png`, bytes: new ArrayBuffer(1) }))
    expect(validateHtmlExportRequest({ html: "x", files: many }).ok).toBe(false)
    const big = Array.from({ length: 5 }, (_, index) => ({ name: `big${index}.png`, bytes: new ArrayBuffer(MAX_PICTURE_BYTES) }))
    expect(validateHtmlExportRequest({ html: "x", files: big }).ok).toBe(false)
  })

  it("takes an empty title", () => {
    const checked = validateHtmlExportRequest({ html: "x", files: [] })
    expect(checked.ok && checked.request.title).toBe("")
  })
})

describe("the picture address rewrite", () => {
  it("is the same token as the editor page", () => {
    expect(EXPORT_FILES_TOKEN).toBe("x-editor-export-files")
  })

  it("replaces the address of each picture and no other text", () => {
    const html = `<img src="${EXPORT_FILES_TOKEN}/fig%20one.png"><img src="${EXPORT_FILES_TOKEN}/b.png"><p>src=&quot;${EXPORT_FILES_TOKEN}/b.png&quot;</p><img src="https://example.com/c.png">`
    const out = rewriteFileAddresses(html, "post files", new Map([["fig one.png", "fig one 2.png"], ["b.png", "b.png"]]))
    expect(out).toBe(`<img src="post%20files/fig%20one%202.png"><img src="post%20files/b.png"><p>src=&quot;${EXPORT_FILES_TOKEN}/b.png&quot;</p><img src="https://example.com/c.png">`)
  })

  it("does not change an address of another picture that starts with the same letters", () => {
    const html = `<img src="${EXPORT_FILES_TOKEN}/a.png"><img src="${EXPORT_FILES_TOKEN}/a.png.png">`
    const out = rewriteFileAddresses(html, "f", new Map([["a.png", "x.png"]]))
    expect(out).toBe(`<img src="f/x.png"><img src="${EXPORT_FILES_TOKEN}/a.png.png">`)
  })
})

describe("the files that Export HTML writes", () => {
  let base = ""
  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "x-editor-html-export-"))
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  function request(html: string, ...entries: [string, Buffer][]) {
    return { title: "Post", html, files: entries.map(([name, bytes]) => ({ name, bytes })) }
  }

  it("writes the page and its pictures with relative addresses", async () => {
    const html = `<p><img src="${EXPORT_FILES_TOKEN}/fig%20one.png"></p>`
    const result = await writeHtmlExport(path.join(base, "My post.html"), request(html, ["fig one.png", PNG]))
    expect(result).toMatchObject({ fileName: "My post.html", folderName: "My post files", files: 1 })
    expect(await readFile(path.join(base, "My post.html"), "utf-8")).toBe('<p><img src="My%20post%20files/fig%20one.png"></p>')
    expect((await readFile(path.join(base, "My post files", "fig one.png"))).equals(PNG)).toBe(true)
    expect((await readdir(base)).sort()).toEqual(["My post files", "My post.html"])
  })

  it("writes only the page and makes no folder for a page with no picture", async () => {
    const result = await writeHtmlExport(path.join(base, "plain.html"), request("<p>x</p>"))
    expect(result).toMatchObject({ fileName: "plain.html", folderName: null, files: 0 })
    expect(await readdir(base)).toEqual(["plain.html"])
  })

  it("leaves no temp file", async () => {
    await writeHtmlExport(path.join(base, "p.html"), request("<img>", ["a.png", PNG]))
    expect((await readdir(path.join(base, "p files"))).filter((name) => name.endsWith(".tmp"))).toEqual([])
    expect((await readdir(base)).filter((name) => name.endsWith(".tmp"))).toEqual([])
  })

  it("keeps a same-name file with the same bytes and writes no copy", async () => {
    await mkdir(path.join(base, "p files"))
    await writeFile(path.join(base, "p files", "a.png"), PNG)
    const html = `<img src="${EXPORT_FILES_TOKEN}/a.png">`
    await writeHtmlExport(path.join(base, "p.html"), request(html, ["a.png", PNG]))
    expect(await readdir(path.join(base, "p files"))).toEqual(["a.png"])
    expect(await readFile(path.join(base, "p.html"), "utf-8")).toBe('<img src="p%20files/a.png">')
  })

  it("never replaces a different file at the name: the picture gets a free name", async () => {
    await mkdir(path.join(base, "p files"))
    await writeFile(path.join(base, "p files", "a.png"), PNG_OTHER)
    await writeFile(path.join(base, "p files", "a 2.png"), PNG_OTHER)
    const html = `<img src="${EXPORT_FILES_TOKEN}/a.png">`
    await writeHtmlExport(path.join(base, "p.html"), request(html, ["a.png", PNG]))
    expect((await readFile(path.join(base, "p files", "a.png"))).equals(PNG_OTHER)).toBe(true)
    expect((await readFile(path.join(base, "p files", "a 2.png"))).equals(PNG_OTHER)).toBe(true)
    expect((await readFile(path.join(base, "p files", "a 3.png"))).equals(PNG)).toBe(true)
    expect(await readFile(path.join(base, "p.html"), "utf-8")).toBe('<img src="p%20files/a%203.png">')
  })

  it("does not write through a link that sits at a picture name", async () => {
    const outside = path.join(base, "outside.png")
    await writeFile(outside, PNG_OTHER)
    await mkdir(path.join(base, "p files"))
    await symlink(outside, path.join(base, "p files", "a.png"))
    await writeHtmlExport(path.join(base, "p.html"), request(`<img src="${EXPORT_FILES_TOKEN}/a.png">`, ["a.png", PNG]))
    expect((await readFile(outside)).equals(PNG_OTHER)).toBe(true)
    expect((await readFile(path.join(base, "p files", "a 2.png"))).equals(PNG)).toBe(true)
  })

  it("replaces an earlier page that the Save dialog confirmed", async () => {
    await writeFile(path.join(base, "p.html"), "old")
    await writeHtmlExport(path.join(base, "p.html"), request("new"))
    expect(await readFile(path.join(base, "p.html"), "utf-8")).toBe("new")
  })

  it("stops with a message when the folder name is a file, and writes no page", async () => {
    await writeFile(path.join(base, "p files"), "x")
    await expect(writeHtmlExport(path.join(base, "p.html"), request("<img>", ["a.png", PNG]))).rejects.toThrow(/is a file/)
    expect(await readdir(base)).toEqual(["p files"])
  })
})
