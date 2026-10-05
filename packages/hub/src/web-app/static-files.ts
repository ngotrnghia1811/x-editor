import { createHash } from "node:crypto"
import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"

// Unit 26C-1: the files of the iPad web app. The TLS listener of the hub
// (`../server.ts`, `startWebApp`) serves the built editor
// (`packages/editor/dist`) from one folder. Pure path rules and small file
// reads only, so `tests/web-app-static.test.ts` runs them on a temporary
// folder.

// The content types of the files that `vite build` writes, and of the
// files that the hub makes itself.
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
}

export function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream"
}

// The absolute path of the file that `urlPath` names inside `staticDir`, or
// null when the path leaves the folder, holds a NUL byte, or names a hidden
// file. WHY the hidden-file rule: the folder holds only the build output,
// and no part of it starts with a dot.
export function resolveStaticPath(staticDir: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0] ?? "/")
  } catch {
    return null
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null
  const parts = decoded.split("/").filter((part) => part.length > 0)
  if (parts.some((part) => part === "." || part === ".." || part.startsWith("."))) return null
  const root = path.resolve(staticDir)
  const target = path.resolve(root, ...parts)
  if (target !== root && !target.startsWith(root + path.sep)) return null
  return target
}

// The files of the app shell, relative to `staticDir`, with "/" as the
// separator, sorted. The service worker keeps each of them for the start
// with no hub. Source maps stay out, because the app never loads them.
export async function listShellFiles(staticDir: string): Promise<string[]> {
  const files: string[] = []
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), relative)
      else if (entry.isFile() && !entry.name.endsWith(".map")) files.push(relative)
    }
  }
  await walk(staticDir, "")
  return files.sort()
}

// The build id of the app shell: a hash of `index.html` and of the name and
// size of each file. WHY: `vite build` puts a content hash into the name of
// each script and style, and `index.html` names them, so a new build gives
// a new id. The service worker carries the id, so the browser sees a new
// service worker after each new build.
export async function shellBuildId(staticDir: string, files: readonly string[]): Promise<string> {
  const hash = createHash("sha256")
  hash.update(await readFile(path.join(staticDir, "index.html")))
  for (const file of files) {
    const info = await stat(path.join(staticDir, ...file.split("/")))
    hash.update(`\n${file}:${info.size}`)
  }
  return hash.digest("hex").slice(0, 16)
}

// The marker of the web-app mode of the editor
// (`packages/editor/src/web-app/web-app-mode.ts`).
export const WEB_APP_META_NAME = "x-editor-web-app"

// The tags that the hub adds to `index.html` on the TLS listener only. WHY
// here and not in `packages/editor/index.html`: the desktop app loads the
// same file through `file://`, and a manifest link there makes Chromium
// fetch a manifest that it cannot use. The plain browser build stays as
// it is too.
export function webAppHeadTags(build: string): string {
  return [
    `<meta name="${WEB_APP_META_NAME}" content="hub" data-build="${build}" />`,
    '<link rel="manifest" href="./manifest.webmanifest" />',
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
    '<meta name="mobile-web-app-capable" content="yes" />',
    '<meta name="apple-mobile-web-app-title" content="x-editor" />',
    '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
    '<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />',
    '<meta name="theme-color" content="#3a6ff7" />',
  ].join("\n    ")
}

export function injectWebAppHead(html: string, build: string): string {
  const index = html.indexOf("</head>")
  if (index < 0) throw new Error("index.html has no </head> tag")
  return `${html.slice(0, index)}  ${webAppHeadTags(build)}\n  ${html.slice(index)}`
}

// The web app manifest. The icons are the app icon with the blue tile on
// the whole square (`packages/editor/public/icons/`), because iPadOS draws
// a transparent corner of a Home Screen icon in black.
export function webAppManifest(): string {
  return `${JSON.stringify(
    {
      name: "x-editor",
      short_name: "x-editor",
      id: "./",
      start_url: "./",
      scope: "./",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#3a6ff7",
      icons: [
        { src: "./icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "./icons/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "./icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
      ],
    },
    null,
    2,
  )}\n`
}
