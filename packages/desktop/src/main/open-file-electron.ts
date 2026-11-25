import { describeError } from "@x-editor/hub"
import { app, type BrowserWindow } from "electron"
import { IPC_OPEN_FILE_OPENED, IPC_OPEN_FILE_READY } from "../shared/ipc-channels"
import { filePathsFromArgv, OpenedFileQueue } from "./opened-file"
import type { OpenedEntryMessage } from "./opened-link/opened-service"
import { handleTrusted } from "./trusted-ipc"

// Unit 28D, D3: the Electron side of "open a Markdown file from Finder or
// the file manager". `./opened-file.ts` holds the rules and the reasons.
// Unit 35B: the file goes to the Opened service (`./opened-link/`), and the
// page gets the id of its entry, never the path and never the text.
//
// The three ways a path arrives:
// - macOS: the `open-file` event of `app`. It can fire before `ready`, for
//   the file that started the app, so `index.ts` calls `start` before
//   `ready`.
// - The command line of the first start (Ubuntu, and `open --args` on
//   macOS): `openFromArgv(process.argv)`.
// - The command line of a second start, which the single-instance lock of
//   `index.ts` turns into the `second-instance` event of the first app.

export interface OpenFileHandling {
  // Reads each file path in a command line, in order.
  openFromArgv(argv: readonly string[], workingDirectory: string): void
  // Follows the page of one window: a new page must ask again with
  // `IPC_OPEN_FILE_READY`.
  watchWindow(window: BrowserWindow): void
}

export interface OpenFileOptions {
  getWindow: () => BrowserWindow | null
  // Shows the window, or makes one when none exists (macOS keeps the app
  // with no window).
  showWindow: () => void
  // Lists one file in the Opened section. Waits until the service exists:
  // the `open-file` event of macOS comes before `ready`.
  open: (filePath: string) => Promise<OpenedEntryMessage>
}

export function startOpenFileHandling(options: OpenFileOptions): OpenFileHandling {
  const queue = new OpenedFileQueue<OpenedEntryMessage>()
  // One read at a time, so the files keep the order of the operating system.
  let chain: Promise<void> = Promise.resolve()

  function openPath(filePath: string): void {
    chain = chain
      .then(async () => {
        queue.push(await options.open(filePath))
        // WHY after the read: the window shows when the message waits, so
        // the user sees the notice of the page.
        if (app.isReady()) options.showWindow()
      })
      .catch((error: unknown) => {
        console.error(`[desktop] could not open a file that the system gave: ${describeError(error)}`)
      })
  }

  // WHY `preventDefault`: Electron documents it for an app that handles the
  // file itself.
  app.on("open-file", (event, filePath) => {
    event.preventDefault()
    openPath(filePath)
  })

  // The page asks for the files once its listener exists. Only the app page
  // in the top frame of the main window can ask.
  handleTrusted(IPC_OPEN_FILE_READY, options.getWindow, "x-editor refused an open file request from a frame that is not the app page.", (event) => {
    const sender = event.sender
    queue.ready((message) => {
      if (sender.isDestroyed()) return false
      sender.send(IPC_OPEN_FILE_OPENED, message)
      return true
    })
    return true
  })

  return {
    openFromArgv(argv, workingDirectory): void {
      for (const filePath of filePathsFromArgv(argv, workingDirectory)) openPath(filePath)
    },
    watchWindow(window): void {
      // A reload or a new page: the old listener is gone, so the files wait
      // until the new page asks.
      window.webContents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) queue.reset()
      })
      window.webContents.on("destroyed", () => queue.reset())
    },
  }
}
