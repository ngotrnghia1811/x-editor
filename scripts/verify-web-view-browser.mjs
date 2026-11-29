#!/usr/bin/env node
// Unit 37A: a real browser check of the Web view mode and Export HTML, in the
// plain web build and in the iPad web app, with no Electron. It builds the
// hub and the editor, and starts in this process, on free ports, never 17017
// or 17018:
// - a test hub (`packages/hub/dist`) with Drive off, and its TLS listener
//   with a test certificate from openssl (`lib/test-tls.mjs`). This is the
//   origin of the web app and of the pictures (`/pictures/<key>`), like the
//   iPad web app.
// Chromium rows (headless): the real case is modelled in temp data. A post
// in the group BLOGPOST has pictures `blog-figures/<name>.png` that exist
// only at the top, so the 35D root fallback shows them. The Web mode shows
// the post as a web page: headings, a table, code, a quote, lists, colors,
// a toggle as `<details>`, columns side by side (and stacked when narrow),
// pictures with a caption, width, alignment, and a link. Script tags, event
// attributes, and `javascript:` links in the text never run. A typed line
// shows after a switch, and a line of a second client shows with no switch.
// Export HTML downloads one page whose pictures are inside it, and the page
// opens in a second browser with the pictures, the columns, and a dark
// scheme. WebKit rows, iPad Pro 11 profile over https with touch: the same
// post shows as a web page with pictures, and the Export HTML button
// downloads the page.
//
// WHY `ignoreHTTPSErrors`: the same reason as `verify-ipad-browser.mjs`. The
// test CA stays out of the system trust store.
//
// Usage: node scripts/verify-web-view-browser.mjs [--skip-build] [--out <dir>]
// Prints one line per check and a RESULT line. Exit code 1 on a failure.
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import { chromium, devices, webkit } from "playwright"
import { createTestTls } from "./lib/test-tls.mjs"
import { setDocumentTheme } from "./lib/toolbar-controls.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, "..")
const EDITOR_DIR = path.join(REPO_ROOT, "packages/editor")
const HUB_DIR = path.join(REPO_ROOT, "packages/hub")
const TIMEOUT_MS = 20000
const REAL_PORTS = new Set([17017, 17018])
const DEVICE = "iPad Pro 11"
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const END_OF_DOC = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End"
const MODE_LABEL = { editor: "Editor", source: "Source", side: "Side by side", web: "Web" }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hubRequire = createRequire(path.join(HUB_DIR, "package.json"))

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : null
      server.close(() => (port && !REAL_PORTS.has(port) ? resolve(port) : reject(new Error(`no usable free port (${port})`))))
    })
  })
}

async function waitUntil(check, timeoutMs = TIMEOUT_MS) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) return null
    await sleep(150)
  }
}

const roomOf = (page) => page.evaluate(() => new URL(location.href).searchParams.get("room"))
const editor = (page) => page.locator("#editor-root .milkdown .ProseMirror").first()

async function waitSynced(page) {
  return page
    .waitForFunction(() => document.querySelector(".x-connection-label")?.textContent === "Synced", undefined, { timeout: TIMEOUT_MS })
    .then(
      () => true,
      () => false,
    )
}

async function importDocument(page, name, markdown) {
  const before = await roomOf(page)
  await page.locator(".x-file-transfer-input").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(markdown) })
  await page.waitForFunction((previous) => new URL(location.href).searchParams.get("room") !== previous, before, { timeout: TIMEOUT_MS })
  await editor(page).waitFor({ timeout: TIMEOUT_MS })
  await sleep(800)
  return roomOf(page)
}

function paletteRows(page) {
  return page.evaluate(() => [...document.querySelectorAll(".x-palette-option")].map((row) => row.querySelector(".x-palette-option-label")?.textContent ?? ""))
}

async function runPalette(page, text) {
  await page.keyboard.press(`${MOD}+Shift+p`)
  await page.locator(".x-palette-backdrop:not([hidden])").waitFor({ timeout: 5000 })
  await page.locator(".x-palette-input").fill(`>${text}`)
  await sleep(250)
  const rows = await paletteRows(page)
  const index = rows.indexOf(text)
  if (index < 0) {
    await page.keyboard.press("Escape")
    return { ran: false, rows }
  }
  await page.locator(".x-palette-option").nth(index).click()
  await sleep(300)
  return { ran: true, rows }
}

const viewMode = (page) => page.evaluate(() => document.querySelector("#document-row")?.getAttribute("data-view-mode") ?? null)

async function setMode(page, mode) {
  const box = await page.getByRole("radio", { name: MODE_LABEL[mode], exact: true }).boundingBox()
  if (!box) throw new Error(`no switch part for ${mode}`)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    if (await waitUntil(async () => ((await viewMode(page)) === mode ? true : null), 1500)) break
  }
  await sleep(400)
  return viewMode(page)
}

// A real PNG of one color, `width` by `height` pixels.
function makePng(width, height, [red, green, blue]) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([head, body, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = red
    row[2 + x * 3] = green
    row[3 + x * 3] = blue
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])
}

// The facts of the Web view: what it shows, where, and what it must not hold.
function webFacts(page) {
  return page.evaluate(() => {
    const root = document.querySelector("#web-root")
    const article = root?.querySelector(".x-web-page")
    if (!root || !article) return null
    const box = (element) => {
      const rect = element.getBoundingClientRect()
      return { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
    }
    const columnsOf = (row) => [...row.querySelectorAll(":scope > .x-web-column")].map((column) => ({ ...box(column), text: column.textContent.trim().replace(/\s+/g, " ") }))
    return {
      visible: getComputedStyle(root).display !== "none",
      editorColumnShown: getComputedStyle(document.querySelector("#editor-column")).display !== "none",
      sourceShown: getComputedStyle(document.querySelector("#source-root")).display !== "none",
      text: article.textContent ?? "",
      article: box(article),
      headings: [...article.querySelectorAll("h1, h2, h3")].map((heading) => `${heading.tagName.toLowerCase()}:${heading.textContent}:${heading.id}`),
      pictures: [...article.querySelectorAll("img")].map((image) => ({
        src: image.getAttribute("src") ?? "",
        alt: image.getAttribute("alt") ?? "",
        naturalWidth: image.naturalWidth,
        shownWidth: Math.round(image.getBoundingClientRect().width),
        inFigure: image.closest("figure") !== null,
        inLink: image.closest("a")?.getAttribute("href") ?? null,
        align: image.closest("figure")?.getAttribute("data-align") ?? null,
      })),
      captions: [...article.querySelectorAll("figcaption")].map((caption) => caption.textContent),
      layouts: [...article.querySelectorAll(".x-web-columns")].map((row) => ({ display: getComputedStyle(row).display, columns: columnsOf(row), separator: getComputedStyle(row.querySelector(":scope > .x-web-column + .x-web-column") ?? row).borderLeftWidth })),
      details: [...article.querySelectorAll("details")].map((details) => ({ open: details.open, summary: details.querySelector("summary")?.textContent ?? "", height: Math.round(details.getBoundingClientRect().height), bodyText: [...details.children].filter((child) => child.tagName !== "SUMMARY").map((child) => child.textContent).join(" ").trim() })),
      // Unit 38J: a fold whose title is a heading, as <details><summary><h2>.
      headingFolds: [...article.querySelectorAll("details > summary > :is(h1, h2, h3, h4, h5, h6)")].map((heading) => {
        const summary = heading.parentElement
        const body = article.querySelector("p")
        return {
          tag: heading.tagName.toLowerCase(),
          text: heading.textContent,
          id: heading.id,
          display: getComputedStyle(heading).display,
          ratio: Math.round((Number.parseFloat(getComputedStyle(heading).fontSize) / Number.parseFloat(getComputedStyle(body ?? article).fontSize)) * 100) / 100,
          sameLine: Math.abs(heading.getBoundingClientRect().top - summary.getBoundingClientRect().top) < 12,
          summaryHeight: Math.round(summary.getBoundingClientRect().height),
        }
      }),
      tableRows: article.querySelectorAll("table tr").length,
      codeText: article.querySelector("pre code")?.textContent ?? "",
      quote: article.querySelector("blockquote")?.textContent ?? "",
      listItems: article.querySelectorAll("li").length,
      taskBoxes: [...article.querySelectorAll('input[type="checkbox"]')].map((box) => ({ checked: box.checked, disabled: box.disabled })),
      redColor: (() => {
        const span = article.querySelector('[data-text-color="red"]')
        return span ? getComputedStyle(span).color : null
      })(),
      mark: article.querySelector("mark")?.textContent ?? null,
      links: [...article.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? ""),
      scripts: article.querySelectorAll("script, iframe, object, embed").length,
      eventAttributes: [...article.querySelectorAll("*")].flatMap((element) => [...element.attributes].filter((attribute) => attribute.name.startsWith("on")).map((attribute) => attribute.name)),
      pwned: window.__pwned ?? null,
      background: getComputedStyle(root).backgroundColor,
      color: getComputedStyle(article).color,
    }
  })
}

// Unit 37D: the facts of the math in a page (the Web view or the exported
// file). `root` is the element that holds the page.
function mathFacts(page, rootSelector) {
  return page.evaluate(async (selector) => {
    const article = document.querySelector(selector)
    if (!article) return null
    await document.fonts.ready
    const box = (element) => {
      const rect = element.getBoundingClientRect()
      return { width: Math.round(rect.width), height: Math.round(rect.height) }
    }
    const inline = article.querySelector("p .x-web-math .katex")
    const block = article.querySelector(".x-web-math-block .katex-display .katex")
    const loaded = (family) => [...document.fonts].some((face) => face.family.replace(/["']/g, "") === family && face.status === "loaded")
    return {
      count: article.querySelectorAll(".katex").length,
      inline: inline ? { ...box(inline), family: getComputedStyle(inline).fontFamily, hasHtml: inline.querySelector(".katex-html") !== null, hasSuperscript: inline.querySelector(".msupsub") !== null } : null,
      block: block ? { ...box(block), hasFraction: block.querySelector(".mfrac") !== null, hasRoot: block.querySelector(".sqrt") !== null } : null,
      errors: [...article.querySelectorAll(".x-web-math-error")].map((element) => element.textContent ?? ""),
      // Q-A 28.3: each formula wrapper has role math and its LaTeX source as the label. A bad formula has neither.
      labels: [...article.querySelectorAll('[role="math"]')].map((element) => [element.tagName.toLowerCase(), element.className, element.getAttribute("aria-label")]),
      wrappers: article.querySelectorAll(".x-web-math, .x-web-math-block").length,
      errorLabels: article.querySelectorAll(".x-web-math-error[role], .x-web-math-error[aria-label]").length,
      moneyText: (article.textContent ?? "").includes("costs $5 and $10 stays text"),
      rawFormula: (article.textContent ?? "").includes("$x^2"),
      mainLoaded: loaded("KaTeX_Main"),
      mathLoaded: loaded("KaTeX_Math"),
      pwned: window.__pwned ?? null,
      dangerous: article.querySelectorAll(".katex a, .katex [href], .katex script, .katex iframe, .katex img, .katex foreignObject").length,
      eventAttributes: [...article.querySelectorAll(".katex, .katex *")].flatMap((element) => [...element.attributes].filter((attribute) => attribute.name.startsWith("on")).map((attribute) => attribute.name)),
    }
  }, rootSelector)
}

// The label of a formula holds its LaTeX source as text (Q-A 28.3), so a check
// for `javascript:` in the exported page strips each label first.
function withoutLabels(text) {
  return text.replace(/ aria-label="[^"]*"/g, "")
}

// The labels that BLOG_DOC must give: inline, block, and the \href formula.
const EXPECTED_LABELS = [
  ["span", "x-web-math", "x^2 + y^2 = z^2"],
  ["div", "x-web-math-block", "\\frac{a}{b} + \\sqrt{c}"],
  ["span", "x-web-math", "\\href{javascript:window.__pwned=4}{click}"],
]

const rows = []

const PIC_ONE = makePng(200, 80, [220, 30, 30])
const PIC_TWO = makePng(150, 60, [30, 180, 30])
const PIC_INK = makePng(90, 40, [30, 30, 220])
const PIC_REMOTE = makePng(33, 22, [200, 200, 30])

// Unit 37D, Q-A 28.1 (user choice "Allow https pictures"): a remote https
// picture loads in the editor, in the Web view, and in the exported page. An
// http picture never goes out as http. WHY `.test`: the top-level domain
// `.test` never resolves, so a route of the context answers each request and
// no request reaches the internet. `hits` records each request that passes the
// CSP of the page.
//
// WHY the http picture is not asserted as blocked: Chromium and WebKit upgrade
// a plain http picture of an https page to https BEFORE the CSP check (mixed
// content upgrade), so the page asks for `https://...` and shows the picture
// when the host answers over https. The rule that these rows can prove is
// that no request leaves as http. The CSP rule itself is proved with a
// loopback address, which the browser does not upgrade: the CSP blocks it and
// the page reports an `img-src` violation.
const REMOTE_HOST = "remote-pictures.test"
const REMOTE_PICTURE_URL = `https://${REMOTE_HOST}/remote.png`
const INSECURE_PICTURE_URL = `http://${REMOTE_HOST}/insecure.png`
const BLOCKED_SCRIPT_URL = `https://${REMOTE_HOST}/blocked.js`
const PROBE_HTTPS_URL = `https://${REMOTE_HOST}/probe.png`
const PROBE_HTTP_URL = "http://127.0.0.1:9/plain.png"

// WHY a cache header: WebKit asks the network again for a routed address that
// the page shows a second time (editor, then Web mode), and the route does not
// answer that second request. A cached answer needs no second request.
async function routeRemote(context, hits) {
  await context.route(new RegExp(`^https?://${REMOTE_HOST.replace(/\./g, "\\.")}/`), (route) => {
    const url = route.request().url()
    hits.push(url)
    if (url.endsWith(".js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: "window.__remoteScript = 1" })
    return route.fulfill({ status: 200, contentType: "image/png", headers: { "cache-control": "public, max-age=3600, immutable" }, body: PIC_REMOTE })
  })
}

// The CSP of the page for images (Q-A 28.1): an https picture loads and raises
// no violation, a plain http picture on a loopback address is blocked and
// raises one for `img-src`.
async function imageCspFacts(page) {
  return page.evaluate(
    async ({ httpsUrl, httpUrl }) => {
      const violations = []
      const listen = (event) => violations.push(`${event.violatedDirective}|${event.blockedURI}`)
      document.addEventListener("securitypolicyviolation", listen)
      const load = (src) =>
        new Promise((resolve) => {
          const image = new Image()
          image.onload = () => resolve(image.naturalWidth)
          image.onerror = () => resolve(0)
          image.src = src
        })
      const [httpsWidth, httpWidth] = await Promise.all([load(httpsUrl), load(httpUrl)])
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.removeEventListener("securitypolicyviolation", listen)
      return { httpsWidth, httpWidth, violations }
    },
    { httpsUrl: PROBE_HTTPS_URL, httpUrl: PROBE_HTTP_URL },
  )
}

// True when the CSP report names the http picture and no https picture.
function imageCspHolds(facts) {
  return (
    facts.httpsWidth === 33 &&
    facts.httpWidth === 0 &&
    facts.violations.some((entry) => entry === `img-src|${PROBE_HTTP_URL}` || entry === `img-src-elem|${PROBE_HTTP_URL}`) &&
    !facts.violations.some((entry) => entry.includes(REMOTE_HOST))
  )
}

// A script that the CSP must stop: one inline script and one script from a
// remote host. Neither may run, and the page reports a violation for each.
async function scriptFacts(page) {
  return page.evaluate(async (blockedUrl) => {
    const violations = []
    const listen = (event) => violations.push(`${event.violatedDirective}|${event.blockedURI}`)
    document.addEventListener("securitypolicyviolation", listen)
    const inline = document.createElement("script")
    inline.textContent = "window.__cspInline = 1"
    document.head.append(inline)
    const external = document.createElement("script")
    external.src = blockedUrl
    document.head.append(external)
    await new Promise((resolve) => setTimeout(resolve, 800))
    document.removeEventListener("securitypolicyviolation", listen)
    inline.remove()
    external.remove()
    return { inline: window.__cspInline ?? null, remote: window.__remoteScript ?? null, violations }
  }, BLOCKED_SCRIPT_URL)
}

const BLOG_DOC = [
  "# Blog post title",
  "",
  "Intro with **bold**, *italic*, ~~strike~~, ==marked==, `inline code`, and a [site link](https://example.com/page).",
  "",
  '<span style="color: red">Red words</span> and <span style="background-color: yellow">yellow back</span>.',
  "",
  "## Pictures",
  "",
  '![Figure one](blog-figures/fig-one.png "First figure caption")',
  "",
  '<img src="blog-figures/fig-two.png" alt="two" width="150" align="center" title="Centered caption">',
  "",
  "![ink](<blog-figures/fig (ink).png>)",
  "",
  "[![linked](blog-figures/fig-one.png)](https://example.com/target)",
  "",
  `![remote](${REMOTE_PICTURE_URL})`,
  "",
  `![insecure](${INSECURE_PICTURE_URL})`,
  "",
  "![gone](blog-figures/gone.png)",
  "",
  "## Columns",
  "",
  "<!-- columns -->",
  "",
  "### Left",
  "",
  "Left text",
  "",
  "<!-- column 40% -->",
  "",
  "### Right",
  "",
  "Right text",
  "",
  "<!-- /columns -->",
  "",
  "## Toggle",
  "",
  "<details>",
  "<summary>Open me</summary>",
  "",
  "Hidden text",
  "",
  "</details>",
  "",
  "<details>",
  "<summary><h2>Fold with a heading</h2></summary>",
  "",
  "Text under the heading fold",
  "",
  "</details>",
  "",
  "## Lists and table",
  "",
  "- one",
  "- two",
  "  - nested",
  "",
  "1. first",
  "2. second",
  "",
  "- [x] done task",
  "- [ ] open task",
  "",
  "| Name | Count |",
  "| :--- | ---: |",
  "| a | 1 |",
  "| b | 2 |",
  "",
  "> A quote line",
  "",
  "```js",
  "const answer = 42",
  "```",
  "",
  "## Math",
  "",
  "Inline math $x^2 + y^2 = z^2$ sits in a line, and money costs $5 and $10 stays text.",
  "",
  "$$",
  "\\frac{a}{b} + \\sqrt{c}",
  "$$",
  "",
  "A bad formula $\\frac{$ shows its error.",
  "",
  "A link formula $\\href{javascript:window.__pwned=4}{click}$ never links.",
  "",
  "## Safety",
  "",
  "<script>window.__pwned = 1</script>",
  "",
  '<img src="x" onerror="window.__pwned = 2">',
  "",
  "[bad link](javascript:window.__pwned=3)",
  "",
  "[anchor](#pictures)",
  "",
].join("\n")

async function main() {
  const add = (check, passed, evidence) => {
    rows.push({ check, passed })
    console.log(`${passed ? "PASS" : "FAIL"} | ${check} | ${evidence}`)
  }
  if (process.env.X_EDITOR_DRIVE === "1") throw new Error("X_EDITOR_DRIVE=1 is set. This check runs with Drive off only.")
  process.env.X_EDITOR_DRIVE = "0"
  if (!process.argv.includes("--skip-build")) {
    for (const filter of ["@x-editor/hub", "@x-editor/editor"]) {
      const build = spawnSync("pnpm", ["--filter", filter, "build"], { cwd: REPO_ROOT, stdio: "inherit" })
      if (build.status !== 0) throw new Error(`the build of ${filter} failed`)
    }
  }
  const outIndex = process.argv.indexOf("--out")
  const outDir = outIndex >= 0 && process.argv[outIndex + 1] ? path.resolve(process.argv[outIndex + 1]) : await mkdtemp(path.join(os.tmpdir(), "x-editor-web-view-shots-"))
  await mkdir(outDir, { recursive: true })
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })

  const { startHub } = hubRequire("./dist/lib.js")
  const work = await mkdtemp(path.join(os.tmpdir(), "x-editor-verify-web-view-"))
  const tls = createTestTls({ names: ["localhost", "127.0.0.1"] })
  let hub = null
  const browsers = []
  try {
    const hubPort = await freePort()
    const webPort = await freePort()
    hub = await startHub({ host: "127.0.0.1", port: hubPort, dataDir: path.join(work, "hub-data"), drive: null, allowedOrigins: [] })
    const webOrigin = `https://localhost:${webPort}`
    await hub.startWebApp({ port: webPort, host: "127.0.0.1", key: tls.keyPem, cert: tls.certPem, staticDir: path.join(EDITOR_DIR, "dist"), origins: [webOrigin] })
    const hubHttp = `http://127.0.0.1:${hubPort}`
    console.log(`Test hub ${hubHttp} and ${webOrigin} (X_EDITOR_DRIVE=0), data in ${work}. Output in ${outDir}`)

    // The pictures of the real case: only the top-level blog-figures/ holds
    // them, and the post sits in a group, so the 35D root fallback shows them.
    const put = (key, bytes) => fetch(`${hubHttp}/pictures/${key}`, { method: "PUT", body: bytes })
    const puts = await Promise.all([put("blog-figures/fig-one.png", PIC_ONE), put("blog-figures/fig-two.png", PIC_TWO), put("blog-figures/fig (ink).png", PIC_INK)])

    // 1. Chromium over https, the web app served by the hub.
    const chromiumBrowser = await chromium.launch()
    browsers.push(chromiumBrowser)
    const context = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ignoreHTTPSErrors: true })
    // WHY routes: the post has a remote picture and a link, and this check has no network.
    await context.route("https://example.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>target</p>" }))
    const remoteHits = []
    await routeRemote(context, remoteHits)
    const page = await context.newPage()
    const consoleErrors = []
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text())
    })
    page.on("pageerror", (error) => consoleErrors.push(`${String(error)} (after row ${rows.length})`))
    const failedA = []
    page.on("response", (response) => {
      if (response.status() >= 400) failedA.push(`${response.status()} ${new URL(response.url()).pathname}`)
    })
    await page.goto(`${webOrigin}/`)
    await editor(page).waitFor({ timeout: TIMEOUT_MS })
    const synced = await waitSynced(page)
    await runPalette(page, "New group")
    await page.locator(".x-palette-input").fill("BLOGPOST")
    await page.keyboard.press("Enter")
    await sleep(500)
    const room = await importDocument(page, "Blog post.md", BLOG_DOC)
    const moved = await runPalette(page, "Move to group: BLOGPOST")
    await sleep(800)

    // A. The switch has four parts on one row at 1200 px.
    await page.setViewportSize({ width: 1200, height: 900 })
    await sleep(300)
    const switchFacts = await page.evaluate(() => {
      const options = [...document.querySelectorAll(".x-view-switch-option")].map((option) => option.getBoundingClientRect())
      const toolbar = document.querySelector(".x-toolbar")?.getBoundingClientRect()
      const firstButton = document.querySelector(".x-toolbar-button")?.getBoundingClientRect()
      return { labels: [...document.querySelectorAll(".x-view-switch-option")].map((option) => option.getAttribute("aria-label")), tops: options.map((box) => Math.round(box.top)), right: Math.round(Math.max(...options.map((box) => box.right))), toolbarHeight: Math.round(toolbar?.height ?? 0), buttonHeight: Math.round(firstButton?.height ?? 0), buttonTop: Math.round(firstButton?.top ?? -1), overflow: [...document.querySelectorAll(".x-view-switch-option")].map((option) => option.scrollWidth - option.clientWidth), toolbarWidth: Math.round(toolbar?.width ?? 0), second: [...(document.querySelector(".x-toolbar")?.querySelectorAll(":scope > *, :scope > * > *") ?? [])].filter((element) => Math.round(element.getBoundingClientRect().top) > Math.round(firstButton?.top ?? 0) + 4).map((element) => `${element.className || element.tagName}|${Math.round(element.getBoundingClientRect().left)}|${Math.round(element.getBoundingClientRect().top)}`).slice(0, 12) }
    })
    add(
      "The view switch has four parts, Editor, Source, Side by side, and Web, and the toolbar stays one row in a window of 1200 px",
      synced && puts.every((response) => response.status === 201) && moved.ran && JSON.stringify(switchFacts.labels) === JSON.stringify(["Editor", "Source", "Side by side", "Web"]) && new Set(switchFacts.tops).size === 1 && switchFacts.tops[0] === switchFacts.buttonTop && switchFacts.right <= 1200 && switchFacts.toolbarHeight < switchFacts.buttonHeight * 2 && switchFacts.overflow.every((extra) => extra <= 0),
      JSON.stringify({ synced, puts: puts.map((response) => response.status), moved: moved.ran, switchFacts }),
    )
    await page.setViewportSize({ width: 1280, height: 900 })
    await sleep(300)

    // A2. Unit 37D (Q-A 28.1): in the Editor mode a remote https picture loads, no picture goes out as http, the CSP blocks a plain http picture, and a script (inline or from a remote host) never runs.
    const editorPictures = () => page.evaluate(() => [...document.querySelectorAll(".milkdown img")].map((image) => ({ alt: image.getAttribute("alt"), src: image.getAttribute("src"), naturalWidth: image.naturalWidth })))
    const editorLoaded = await waitUntil(async () => {
      const found = await editorPictures()
      return found.some((picture) => picture.src === REMOTE_PICTURE_URL && picture.naturalWidth > 0) ? found : null
    })
    const editorFound = editorLoaded ?? (await editorPictures())
    const editorScripts = await scriptFacts(page)
    const editorImageCsp = await imageCspFacts(page)
    add(
      "Editor mode: a remote https picture loads (the CSP lists https: for images), no picture goes out as http, and an inline script and a script from a remote host never run",
      editorLoaded !== null &&
        editorFound.some((picture) => picture.src === REMOTE_PICTURE_URL && picture.naturalWidth === 33) &&
        remoteHits.includes(REMOTE_PICTURE_URL) &&
        !remoteHits.some((url) => url.startsWith("http://")) &&
        editorScripts.inline === null &&
        editorScripts.remote === null &&
        !remoteHits.some((url) => url.endsWith(".js")) &&
        editorScripts.violations.length === 2,
      JSON.stringify({ editorFound, remoteHits, editorScripts }),
    )
    add(
      "The CSP of the web app for images: an https picture loads with no violation, and a plain http picture (a loopback address, which the browser does not upgrade) is blocked with an img-src violation",
      imageCspHolds(editorImageCsp),
      JSON.stringify(editorImageCsp),
    )

    // B. The Web mode shows the post as a web page.
    const webMode = await setMode(page, "web")
    const ready = await waitUntil(async () => {
      const facts = await webFacts(page)
      return facts && facts.pictures.length >= 7 && facts.pictures.filter((picture) => !picture.src.includes("gone") && picture.alt !== "insecure").every((picture) => picture.naturalWidth > 0) ? facts : null
    })
    const facts = ready ?? (await webFacts(page))
    await shot(page, "web-view-light")
    add(
      "Web mode shows the page with no editor and no source, a readable column of about 720 px, and the Export HTML button",
      webMode === "web" && facts !== null && facts.visible && !facts.editorColumnShown && !facts.sourceShown && facts.article.width >= 600 && facts.article.width <= 760 && (await page.locator("#web-root .x-web-export").innerText()) === "Export HTML",
      JSON.stringify({ webMode, visible: facts?.visible, editorColumnShown: facts?.editorColumnShown, article: facts?.article }),
    )
    add(
      "The page has the headings with ids, the intro marks, the lists, the task boxes, the table, the code block, the quote, the colors, and the highlight",
      facts !== null &&
        facts.headings[0] === "h1:Blog post title:blog-post-title" &&
        facts.headings.includes("h2:Pictures:pictures") &&
        facts.text.includes("Intro with bold, italic, strike, marked, inline code, and a site link.") &&
        facts.listItems >= 7 &&
        JSON.stringify(facts.taskBoxes) === JSON.stringify([{ checked: true, disabled: true }, { checked: false, disabled: true }]) &&
        facts.tableRows === 3 &&
        facts.codeText.includes("const answer = 42") &&
        facts.quote.includes("A quote line") &&
        facts.redColor !== null &&
        facts.mark === "marked",
      JSON.stringify({ headings: facts?.headings, listItems: facts?.listItems, taskBoxes: facts?.taskBoxes, tableRows: facts?.tableRows, code: facts?.codeText, quote: facts?.quote, redColor: facts?.redColor, mark: facts?.mark }),
    )
    const byAlt = (alt) => facts?.pictures.find((picture) => picture.alt === alt)
    add(
      "The pictures show through the same path rules as the editor: the files of the top-level blog-figures/ (35D root fallback for a post in a group), a name with round brackets, the width of the tag, the remote https picture (it loads), the remote http picture (it keeps its address and goes out as https only), a link around a picture, and the gone file keeps its path",
      ready !== null &&
        byAlt("Figure one")?.naturalWidth === 200 &&
        byAlt("two")?.naturalWidth === 150 &&
        byAlt("two")?.shownWidth === 150 &&
        byAlt("ink")?.naturalWidth === 90 &&
        // Unit 37D (Q-A 28.1): the CSP of the web app lists https: for images, so the remote https picture loads (33 px). The http picture keeps its address, and the browser upgrades its request to https, so no request goes out as http.
        byAlt("remote")?.src === REMOTE_PICTURE_URL &&
        byAlt("remote")?.naturalWidth === 33 &&
        byAlt("insecure")?.src === INSECURE_PICTURE_URL &&
        !remoteHits.some((url) => url.startsWith("http://")) &&
        byAlt("linked")?.inLink === "https://example.com/target" &&
        byAlt("Figure one")?.src.split("?")[0] === `${webOrigin}/pictures/blog-figures/fig-one.png` &&
        byAlt("gone")?.naturalWidth === 0,
      JSON.stringify(facts?.pictures),
    )
    add(
      "A picture with a title has a caption, and the alignment of the tag centers the figure",
      facts !== null && facts.captions.includes("First figure caption") && facts.captions.includes("Centered caption") && byAlt("two")?.align === "center" && byAlt("Figure one")?.inFigure === true,
      JSON.stringify({ captions: facts?.captions, align: byAlt("two")?.align }),
    )
    const layout = facts?.layouts[0]
    const ratio = layout ? layout.columns[1].width / (layout.columns[0].width + layout.columns[1].width) : 0
    add(
      "Columns show side by side with the width of the marker (second column 40 percent) and a separation line, and the headings stay inside their columns",
      layout !== undefined && facts.layouts.length === 1 && layout.display === "grid" && layout.columns.length === 2 && layout.columns[0].top === layout.columns[1].top && Math.abs(ratio - 0.4) < 0.04 && layout.separator === "1px" && layout.columns[0].text.startsWith("Left") && layout.columns[1].text.startsWith("Right"),
      JSON.stringify(layout),
    )
    await page.setViewportSize({ width: 560, height: 900 })
    await sleep(500)
    const narrow = (await webFacts(page))?.layouts[0]
    await shot(page, "web-view-narrow")
    await page.setViewportSize({ width: 1280, height: 900 })
    await sleep(400)
    add(
      "Below 600 px the columns stack, one under the other",
      narrow !== undefined && narrow.columns.length === 2 && narrow.columns[1].top > narrow.columns[0].top + narrow.columns[0].height - 4 && narrow.columns[0].left === narrow.columns[1].left,
      JSON.stringify(narrow),
    )
    const summary = page.locator("#web-root details summary").first()
    const closed = (await webFacts(page))?.details[0]
    await summary.click()
    await sleep(200)
    const opened = (await webFacts(page))?.details[0]
    // The columns and the open toggle sit below the first screen, so scroll to them for a picture.
    // WHY "center": the sticky toolbar would hide a block that sits at the top.
    await page.evaluate(() => document.querySelector("#web-root .x-web-columns")?.scrollIntoView({ block: "center" }))
    await sleep(300)
    await shot(page, "web-view-light-columns")
    add(
      "A toggle shows as <details> that is closed, and a click on its summary opens it and shows the text",
      // WHY the box height: a closed details keeps its text in the page but draws only the summary.
      closed?.summary === "Open me" && closed.open === false && closed.bodyText.length > 0 && opened?.open === true && opened.height > closed.height + 10,
      JSON.stringify({ closed, opened }),
    )
    // Unit 38J: a fold whose title is a heading shows as <details><summary><h2>.
    const headingFoldSummary = page.locator("#web-root details summary:has(> h2)").first()
    const headingFoldFacts = (await webFacts(page))?.headingFolds ?? []
    const headingFoldClosed = (await webFacts(page))?.details.find((entry) => entry.summary === "Fold with a heading")
    await headingFoldSummary.click()
    await sleep(200)
    const headingFoldOpened = (await webFacts(page))?.details.find((entry) => entry.summary === "Fold with a heading")
    await page.evaluate(() => document.querySelector("#web-root details > summary > h2")?.scrollIntoView({ block: "center", behavior: "instant" }))
    await sleep(300)
    await shot(page, "web-view-fold-heading")
    add(
      "A fold with a heading title (<summary><h2>) shows in the Web view as <details><summary><h2> with an id, the heading drawn on the line of the arrow at the size of a level 2 heading, and a click on it opens the fold",
      headingFoldFacts.length === 1 &&
        headingFoldFacts[0].tag === "h2" &&
        headingFoldFacts[0].text === "Fold with a heading" &&
        headingFoldFacts[0].id === "fold-with-a-heading" &&
        headingFoldFacts[0].display === "inline" &&
        headingFoldFacts[0].ratio > 1.3 &&
        headingFoldFacts[0].sameLine &&
        headingFoldClosed?.open === false &&
        headingFoldOpened?.open === true &&
        headingFoldOpened.height > headingFoldClosed.height + 10,
      JSON.stringify({ headingFoldFacts, headingFoldClosed, headingFoldOpened }),
    )

    // B2. Unit 37D: math in the Web view, drawn with KaTeX.
    // WHY `behavior: "instant"`: the page scrolls smooth by default, and a picture taken at 500 ms showed the lines above the formulas.
    await page.evaluate(() => document.querySelector("#web-root .x-web-math-block")?.scrollIntoView({ block: "center", behavior: "instant" }))
    await sleep(500)
    const math = await mathFacts(page, "#web-root .x-web-page")
    await shot(page, "web-view-math")
    add(
      "Math shows drawn with KaTeX in the Web mode: an inline formula with a superscript in a line, a block formula with a fraction and a root, the KaTeX font, and no raw $ formula in the text",
      math !== null &&
        math.count >= 3 &&
        math.inline !== null &&
        math.inline.hasHtml &&
        math.inline.hasSuperscript &&
        math.inline.width > 20 &&
        math.inline.family.includes("KaTeX_Main") &&
        math.block !== null &&
        math.block.hasFraction &&
        math.block.hasRoot &&
        math.block.height > 20 &&
        math.mainLoaded &&
        math.mathLoaded &&
        !math.rawFormula,
      JSON.stringify(math),
    )
    add(
      "Money stays text in the Web mode ($5 and $10), a bad formula shows the KaTeX error text and does not break the page, and a \\href formula with a javascript: address makes no link and runs nothing",
      math !== null &&
        math.moneyText &&
        math.errors.length === 1 &&
        math.errors[0].includes("KaTeX parse error") &&
        math.dangerous === 0 &&
        math.eventAttributes.length === 0 &&
        math.pwned === null &&
        (await webFacts(page))?.text.includes("shows its error"),
      JSON.stringify({ moneyText: math?.moneyText, errors: math?.errors, dangerous: math?.dangerous, events: math?.eventAttributes, pwned: math?.pwned }),
    )
    add(
      "Each formula in the Web mode has role math and its LaTeX source as the aria-label (inline, block, and the href formula as plain text), and the bad formula has no role and no label",
      math !== null && JSON.stringify(math.labels) === JSON.stringify(EXPECTED_LABELS) && math.wrappers === EXPECTED_LABELS.length && math.errorLabels === 0,
      JSON.stringify({ labels: math?.labels, wrappers: math?.wrappers, errorLabels: math?.errorLabels }),
    )

    // C. Safety.
    const after = await webFacts(page)
    const hrefs = after?.links ?? []
    add(
      "A script tag, an event attribute, and a javascript: link in the text never run and never reach the page: no script, iframe, or on* attribute, no javascript: link, and window.__pwned stays unset",
      after !== null && after.scripts === 0 && after.eventAttributes.length === 0 && after.pwned === null && hrefs.every((href) => !/^\s*javascript:/i.test(href)) && after.text.includes("bad link") && after.text.includes("window.__pwned = 1"),
      JSON.stringify({ scripts: after?.scripts, events: after?.eventAttributes, pwned: after?.pwned, hrefs }),
    )
    await page.evaluate(() => {
      window.__opened = []
      window.open = (...args) => {
        window.__opened.push(args)
        return null
      }
    })
    await page.locator('#web-root a[href="https://example.com/page"]').click()
    await page.locator('#web-root a[href="#pictures"]').click()
    await sleep(300)
    const clicks = await page.evaluate(() => ({ opened: window.__opened, hash: location.hash, urlRoom: new URL(location.href).searchParams.get("room") }))
    add(
      "A click on an external link opens it with noopener in a new tab, and an anchor link scrolls inside the page and keeps the room",
      clicks.opened.length === 1 && clicks.opened[0][0] === "https://example.com/page" && clicks.opened[0][1] === "_blank" && String(clicks.opened[0][2]).includes("noopener") && clicks.urlRoom === room,
      JSON.stringify(clicks),
    )

    // D. Live updates.
    await setMode(page, "editor")
    await editor(page).click()
    await page.keyboard.press(END_OF_DOC)
    await page.keyboard.press("Enter")
    await page.keyboard.type("Typed in the editor line", { delay: 5 })
    await sleep(600)
    await setMode(page, "web")
    const typed = await waitUntil(async () => (((await webFacts(page))?.text ?? "").includes("Typed in the editor line") ? true : null), 8000)
    add("A line typed in Editor mode shows in the Web mode after the switch", typed === true, JSON.stringify({ typed }))

    const second = await chromiumBrowser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true })
    await routeRemote(second, [])
    const pageB = await second.newPage()
    const errorsB = []
    pageB.on("console", (message) => {
      if (message.type() === "error") errorsB.push(message.text())
    })
    pageB.on("pageerror", (error) => errorsB.push(String(error)))
    const failedB = []
    pageB.on("response", (response) => {
      if (response.status() >= 400) failedB.push(`${response.status()} ${new URL(response.url()).pathname}`)
    })
    await pageB.goto(`${webOrigin}/?room=${room}`)
    await editor(pageB).waitFor({ timeout: TIMEOUT_MS })
    await waitSynced(pageB)
    await waitUntil(async () => (((await editor(pageB).textContent().catch(() => "")) ?? "").includes("Typed in the editor line") ? true : null), 10000)
    await editor(pageB).click()
    await pageB.keyboard.press(END_OF_DOC)
    await pageB.keyboard.press("Enter")
    const liveStart = Date.now()
    await pageB.keyboard.type("Line from client B", { delay: 5 })
    const live = await waitUntil(async () => (((await webFacts(page))?.text ?? "").includes("Line from client B") ? true : null), 8000)
    add("A line that a second client types shows in the open Web mode within 8 s, with no switch", live === true && (await viewMode(page)) === "web", JSON.stringify({ live, tookMs: Date.now() - liveStart }))
    await second.close()

    // E. The palette, the next-mode key, and the dark theme.
    await setMode(page, "editor")
    const webCommand = await runPalette(page, "View: Web")
    const viaPalette = await viewMode(page)
    const exportCommand = await runPalette(page, "Export HTML")
    await page.keyboard.press("Escape")
    await setMode(page, "side")
    await page.keyboard.press(`${MOD}+Shift+e`)
    await sleep(400)
    const afterCycle = await viewMode(page)
    await page.keyboard.press(`${MOD}+Shift+e`)
    await sleep(400)
    const afterCycleTwo = await viewMode(page)
    add(
      "The palette has View: Web and Export HTML, View: Web switches to the Web mode, and the next-mode key goes Side by side, Web, then Editor",
      webCommand.ran && viaPalette === "web" && exportCommand.rows.includes("Export HTML") && afterCycle === "web" && afterCycleTwo === "editor",
      JSON.stringify({ viaPalette, afterCycle, afterCycleTwo, exportRows: exportCommand.rows }),
    )
    await setMode(page, "web")
    await setDocumentTheme(page, "high-contrast-dark")
    await sleep(500)
    const dark = await webFacts(page)
    await shot(page, "web-view-dark")
    const lightness = (css) => (css.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0)
    add("The Web mode follows the document theme: High contrast dark gives a dark page with light text", dark !== null && lightness(dark.background) < 200 && lightness(dark.color) > 450, JSON.stringify({ background: dark?.background, color: dark?.color }))
    await setDocumentTheme(page, "default")
    await sleep(400)

    // F. Export HTML in the browser: one page with the pictures inside.
    const exportOnce = async (target) => {
      const waiting = target.waitForEvent("download", { timeout: 15000 })
      await target.locator("#web-root .x-web-export").click()
      const file = await waiting
      const saved = path.join(work, file.suggestedFilename())
      await file.saveAs(saved)
      return { name: file.suggestedFilename(), text: await readFile(saved, "utf-8"), saved }
    }
    const exported = await exportOnce(page)
    const notice = await waitUntil(async () => ((await page.locator("body").innerText()).includes("not included") ? await page.locator("body").innerText() : null), 4000)
    const dataPictures = (exported.text.match(/src="data:image\/png;base64,/g) ?? []).length
    add(
      "Export HTML downloads <name>.html: one page with the style inside and every local picture as a data: address, the remote picture as its URL, the gone picture with its path, and no script, event attribute, or javascript: link",
      exported.name === "blog-post-title.html" || /\.html$/.test(exported.name)
        ? exported.text.startsWith("<!doctype html>") &&
            exported.text.includes("<style>") &&
            dataPictures === 4 &&
            exported.text.includes(`src="${REMOTE_PICTURE_URL}"`) &&
            exported.text.includes(`src="${INSECURE_PICTURE_URL}"`) &&
            exported.text.includes('src="blog-figures/gone.png"') &&
            !/<script/i.test(exported.text) &&
            // The text of the post shows the unsafe lines as escaped text, so only a real tag (a "<" that starts a tag) can hold an attribute.
            !/<[a-z][^>]*\son[a-z]+=/i.test(exported.text) &&
            !/javascript:/i.test(withoutLabels(exported.text.replace(/<style>[\s\S]*?<\/style>/, "")))
          : false,
      JSON.stringify({ name: exported.name, bytes: exported.text.length, dataPictures, hasStyle: exported.text.includes("<style>"), javascriptLinks: (withoutLabels(exported.text).match(/javascript:/gi) ?? []).length }),
    )
    add("A missing picture does not stop the export: a short message names it", notice !== null && notice.includes("Export HTML: 1 picture not included: blog-figures/gone.png"), JSON.stringify({ notice: notice ? notice.match(/Export HTML:[^\n]*/)?.[0] : null }))

    // G. The exported page in a second browser: no app, no hub.
    const viewer = await chromiumBrowser.newContext({ viewport: { width: 1100, height: 900 }, javaScriptEnabled: true })
    await routeRemote(viewer, [])
    const viewPage = await viewer.newPage()
    await viewPage.goto(`file://${exported.saved}`)
    await sleep(500)
    const view = await viewPage.evaluate(() => {
      const rect = (element) => element.getBoundingClientRect()
      const columns = [...document.querySelectorAll(".x-web-column")].map((column) => rect(column))
      return {
        title: document.title,
        pictures: [...document.querySelectorAll("img")].map((image) => [image.getAttribute("alt"), image.naturalWidth]),
        sameTop: columns.length === 2 && Math.round(columns[0].top) === Math.round(columns[1].top),
        details: document.querySelectorAll("details").length,
        // Unit 38J: the exported page keeps the heading fold and its inline look.
        headingFold: (() => {
          const heading = document.querySelector("details > summary > h2")
          return heading ? { text: heading.textContent, display: getComputedStyle(heading).display } : null
        })(),
        articleWidth: Math.round(rect(document.querySelector(".x-web-page")).width),
        pwned: window.__pwned ?? null,
        redColor: getComputedStyle(document.querySelector('[data-text-color="red"]')).color,
      }
    })
    await shot(viewPage, "web-view-exported-light")
    await viewPage.evaluate(() => document.querySelector(".x-web-columns")?.scrollIntoView({ block: "center" }))
    await sleep(200)
    await shot(viewPage, "web-view-exported-columns")
    await viewPage.evaluate(() => window.scrollTo(0, 0))
    await viewPage.emulateMedia({ colorScheme: "dark" })
    await sleep(300)
    const viewDark = await viewPage.evaluate(() => ({ background: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.querySelector(".x-web-page")).color }))
    await shot(viewPage, "web-view-exported-dark")
    add(
      "The exported page opens in a browser with no app: the title, the local pictures with their widths, the columns side by side, the toggle, a column of 720 px, no script run, and a dark scheme gives a dark page",
      view.title !== "" && view.pictures.filter(([alt]) => ["Figure one", "two", "ink", "linked", "remote"].includes(alt)).every(([, width]) => width > 0) && view.sameTop && view.details === 2 && view.headingFold?.text === "Fold with a heading" && view.headingFold.display === "inline" && view.articleWidth <= 760 && view.pwned === null && lightness(viewDark.background) < 200 && lightness(viewDark.text) > 450,
      JSON.stringify({ view, viewDark }),
    )
    // Unit 37D: the exported page draws the math with no app and no network. The KaTeX style and the 20 woff2 fonts are inside the file as data: addresses.
    const exportedMath = await mathFacts(viewPage, ".x-web-page")
    await viewPage.evaluate(() => document.querySelector(".x-web-math-block")?.scrollIntoView({ block: "center", behavior: "instant" }))
    await sleep(200)
    await shot(viewPage, "web-view-exported-math")
    const fontUris = (exported.text.match(/url\(data:font\/woff2;base64,/g) ?? []).length
    add(
      "Export HTML with math carries the KaTeX markup, the KaTeX style, and the fonts as data: addresses (one self-contained file, no script, no font file next to it), and the exported page draws the formulas with the KaTeX fonts",
      exported.text.includes('class="katex"') &&
        exported.text.includes(".katex") &&
        fontUris === 20 &&
        !/url\(fonts\//.test(exported.text) &&
        !/\.(woff|ttf)\b/.test(exported.text.replace(/data:font\/woff2;base64,[A-Za-z0-9+/=]+/g, "")) &&
        !/<script/i.test(exported.text) &&
        !/javascript:/i.test(withoutLabels(exported.text.replace(/<style>[\s\S]*?<\/style>/, ""))) &&
        // Q-A 28.3: the label with the LaTeX source is in the exported file and in the opened page.
        exported.text.includes('role="math" aria-label="x^2 + y^2 = z^2"') &&
        JSON.stringify(exportedMath?.labels) === JSON.stringify(EXPECTED_LABELS) &&
        exportedMath !== null &&
        exportedMath.count >= 3 &&
        exportedMath.inline !== null &&
        exportedMath.inline.width > 20 &&
        exportedMath.block !== null &&
        exportedMath.block.hasFraction &&
        exportedMath.mainLoaded &&
        exportedMath.mathLoaded &&
        exportedMath.errors.length === 1 &&
        exportedMath.moneyText &&
        exportedMath.pwned === null &&
        exportedMath.dangerous === 0,
      JSON.stringify({ fontUris, bytes: exported.text.length, exportedMath }),
    )
    await viewer.close()
    // WHY these are allowed: a 404 for a picture that does not exist (the gone file) or for /files/status of a listener with no Files routes, the CSP block of the http picture and of the two test scripts (unit 37D: the page lists https: for images, not http:, and no remote script), and the service worker script under the test certificate.
    const expectedFailed = (entry) => entry === "404 /files/status" || entry === "404 /pictures/BLOGPOST/blog-figures/gone.png" || entry === "404 /pictures/blog-figures/gone.png"
    const noise = (text) => text.includes("status of 404") || text.includes(INSECURE_PICTURE_URL) || text.includes(PROBE_HTTP_URL) || text.includes(BLOCKED_SCRIPT_URL) || text.includes("inline script") || text.includes("An SSL certificate error occurred when fetching the script")
    const unexpectedFailed = [...failedA, ...failedB].filter((entry) => !expectedFailed(entry))
    add(
      "No console error and no unexpected failed request in the two Chromium pages",
      consoleErrors.filter((text) => !noise(text)).length === 0 && errorsB.filter((text) => !noise(text)).length === 0 && unexpectedFailed.length === 0,
      JSON.stringify({ consoleErrors: consoleErrors.filter((text) => !noise(text)), errorsB: errorsB.filter((text) => !noise(text)), unexpectedFailed }),
    )
    await context.close()

    // 2. The iPad web app over https in WebKit, with touch.
    const webkitBrowser = await webkit.launch()
    browsers.push(webkitBrowser)
    // WHY serviceWorkers "block": the web app registers a service worker. Playwright WebKit does not route the requests of a page that a service worker controls, so a second request for the test address of the remote picture would go to the real network. The service worker does not answer a request for another origin (see shellFileFor and isImageRequest in packages/hub/src/web-app/service-worker.ts), so the block changes nothing for the rule under test.
    const ipad = await webkitBrowser.newContext({ ...devices[DEVICE], ignoreHTTPSErrors: true, acceptDownloads: true, serviceWorkers: "block" })
    const ipadHits = []
    await routeRemote(ipad, ipadHits)
    const ipadPage = await ipad.newPage()
    const ipadErrors = []
    ipadPage.on("console", (message) => {
      if (message.type() === "error") ipadErrors.push(message.text())
    })
    ipadPage.on("pageerror", (error) => ipadErrors.push(String(error)))
    const ipadFailed = []
    ipadPage.on("response", (response) => {
      if (response.status() >= 400) ipadFailed.push(`${response.status()} ${new URL(response.url()).pathname}`)
    })
    await ipadPage.goto(`${webOrigin}/?room=${room}`, { timeout: TIMEOUT_MS })
    await ipadPage.waitForSelector(".milkdown .ProseMirror h1", { timeout: TIMEOUT_MS })
    await waitSynced(ipadPage)
    await sleep(800)
    // WHY a snapshot: the editor (not the Web view) asks for the raw path of a picture on a first load in WebKit, before it knows the hub address. That is the code of unit 35C (`display()` returns the path when the origin is null), so the check below counts only the failures after the switch to the Web mode.
    const ipadFailedBeforeWeb = [...ipadFailed]
    const ipadMode = await setMode(ipadPage, "web")
    let lastIpad = null
    const ipadFacts = await waitUntil(async () => {
      const found = await webFacts(ipadPage)
      lastIpad = found
      return found && found.pictures.filter((picture) => !picture.src.includes("gone") && picture.alt !== "insecure").length >= 5 && found.pictures.filter((picture) => !picture.src.includes("gone") && picture.alt !== "insecure").every((picture) => picture.naturalWidth > 0) ? found : null
    })
    await shot(ipadPage, "web-view-ipad")
    add(
      `WebKit, "${DEVICE}" over https: the Web mode shows the post with its pictures (the top-level blog-figures/ files), the columns, the toggle, and no script run`,
      ipadMode === "web" && ipadFacts !== null && ipadFacts.visible && ipadFacts.layouts.length === 1 && ipadFacts.layouts[0].columns.length === 2 && ipadFacts.details.length === 2 && ipadFacts.scripts === 0 && ipadFacts.pwned === null && ipadFacts.captions.includes("First figure caption"),
      JSON.stringify({ ipadMode, visible: (ipadFacts ?? lastIpad)?.visible, layouts: (ipadFacts ?? lastIpad)?.layouts.length, columns: (ipadFacts ?? lastIpad)?.layouts[0]?.columns.length, details: (ipadFacts ?? lastIpad)?.details.length, scripts: (ipadFacts ?? lastIpad)?.scripts, pwned: (ipadFacts ?? lastIpad)?.pwned, captions: (ipadFacts ?? lastIpad)?.captions, pictures: (ipadFacts ?? lastIpad)?.pictures.map((picture) => [picture.alt, picture.naturalWidth]) }),
    )
    // Unit 37D (Q-A 28.1): the same rule in WebKit over https, the iPad web app. The remote https picture loads, the http picture is blocked, and no script runs.
    const ipadRemote = (ipadFacts ?? lastIpad)?.pictures.filter((picture) => picture.alt === "remote" || picture.alt === "insecure").map((picture) => [picture.alt, picture.src, picture.naturalWidth])
    const ipadScripts = await scriptFacts(ipadPage)
    const ipadImageCsp = await imageCspFacts(ipadPage)
    // WHY no width for the insecure picture: WebKit upgrades the http address to https before the CSP check, so the picture may load. The rule is that no request goes out as http.
    add(
      `WebKit, "${DEVICE}" over https: the remote https picture loads in the Web mode, no picture goes out as http, and an inline script and a script from a remote host never run`,
      ipadFacts !== null &&
        ipadRemote?.length === 2 &&
        JSON.stringify(ipadRemote[0]) === JSON.stringify(["remote", REMOTE_PICTURE_URL, 33]) &&
        ipadRemote[1][1] === INSECURE_PICTURE_URL &&
        ipadHits.includes(REMOTE_PICTURE_URL) &&
        !ipadHits.some((url) => url.startsWith("http://")) &&
        ipadScripts.inline === null &&
        ipadScripts.remote === null &&
        !ipadHits.some((url) => url.endsWith(".js")) &&
        ipadScripts.violations.length >= 1,
      JSON.stringify({ ipadRemote, ipadHits, ipadScripts }),
    )
    add(
      `WebKit, "${DEVICE}" over https: the CSP of the web app lets an https picture load and blocks a plain http picture`,
      ipadImageCsp.httpsWidth === 33 && ipadImageCsp.httpWidth === 0,
      JSON.stringify({ ipadImageCsp }),
    )
    // Unit 37D: the math in WebKit, drawn with KaTeX.
    await ipadPage.evaluate(() => document.querySelector("#web-root .x-web-math-block")?.scrollIntoView({ block: "center", behavior: "instant" }))
    await sleep(500)
    const ipadMath = await mathFacts(ipadPage, "#web-root .x-web-page")
    await shot(ipadPage, "web-view-ipad-math")
    add(
      `WebKit, "${DEVICE}" over https: the Web mode draws the inline and the block formulas with KaTeX and its fonts, shows the bad formula as error text, keeps money as text, and makes no link from a \\href formula`,
      ipadMath !== null &&
        ipadMath.count >= 3 &&
        ipadMath.inline !== null &&
        ipadMath.inline.hasSuperscript &&
        ipadMath.inline.width > 20 &&
        ipadMath.block !== null &&
        ipadMath.block.hasFraction &&
        ipadMath.block.hasRoot &&
        ipadMath.mainLoaded &&
        ipadMath.errors.length === 1 &&
        ipadMath.moneyText &&
        ipadMath.dangerous === 0 &&
        ipadMath.pwned === null &&
        // Q-A 28.3: the same labels in WebKit.
        JSON.stringify(ipadMath.labels) === JSON.stringify(EXPECTED_LABELS) &&
        ipadMath.errorLabels === 0,
      JSON.stringify(ipadMath),
    )
    const ipadExport = await exportOnce(ipadPage).catch((error) => ({ name: "", text: "", saved: "", error: String(error) }))
    add(
      "WebKit iPad: the Export HTML button downloads a .html page with the pictures inside it, the KaTeX markup, and the 20 KaTeX fonts as data: addresses",
      /\.html$/.test(ipadExport.name) && ipadExport.text.startsWith("<!doctype html>") && (ipadExport.text.match(/src="data:image\/png;base64,/g) ?? []).length === 4 && ipadExport.text.includes('class="katex"') && ipadExport.text.includes('role="math" aria-label="x^2 + y^2 = z^2"') && (ipadExport.text.match(/url\(data:font\/woff2;base64,/g) ?? []).length === 20 && !/<script/i.test(ipadExport.text),
      JSON.stringify({ name: ipadExport.name, bytes: ipadExport.text.length, fontUris: (ipadExport.text.match(/url\(data:font\/woff2;base64,/g) ?? []).length, error: ipadExport.error ?? null }),
    )
    // WHY the gone file, the http picture, and the test scripts: the post names a file that does not exist, and the page blocks the http picture and the two test scripts by its CSP.
    const failedAfterWeb = ipadFailed.slice(ipadFailedBeforeWeb.length)
    const otherFailed = failedAfterWeb.filter((entry) => entry !== "404 /files/status" && entry !== "404 /pictures/BLOGPOST/blog-figures/gone.png")
    // WHY two more texts: WebKit words the refusal of the inline test script as "Refused to execute a script", and the blocked service worker makes the registration answer undefined (the web app code reads its scope).
    const otherErrorTexts = ipadErrors.filter((text) => !text.includes("status of 404") && !text.includes(INSECURE_PICTURE_URL) && !text.includes(PROBE_HTTP_URL) && !text.includes(BLOCKED_SCRIPT_URL) && !text.includes("inline script") && !text.includes("Refused to execute a script") && !text.includes("evaluating 'e.scope'") && !text.includes("remote-pictures.test"))
    const otherErrors = otherErrorTexts.length
    add(
      "No console error and no failed request in the iPad page after the switch to the Web mode, except the 404 of /files/status and of the gone picture",
      otherFailed.length === 0 && otherErrors === 0,
      JSON.stringify({ otherErrors, otherErrorTexts, otherFailed, failedBeforeWeb: ipadFailedBeforeWeb, failedAfterWeb }),
    )
    await ipad.close()
  } finally {
    for (const browser of browsers) await browser.close().catch(() => {})
    await hub?.close().catch(() => {})
    tls.remove()
    await rm(work, { recursive: true, force: true })
  }
  const passed = rows.filter((row) => row.passed).length
  const failed = rows.length - passed
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  return failed === 0 ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`FATAL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    const passed = rows.filter((row) => row.passed).length
    console.log(`RESULT: ${passed} passed, ${rows.length - passed + 1} failed`)
    process.exit(1)
  },
)
