import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron"
import { resolveAppPage } from "./create-window"
import { senderFacts } from "./drive-files/drive-files-electron"
import { isTrustedIpcSender } from "./navigation-policy"

// Unit 28D: an IPC handler that answers the top frame of the main window on
// the app page only, the rule of the File storage handlers (unit 26B-fix,
// F10). A call from any other frame rejects with `refusedMessage`.
export function handleTrusted<A extends unknown[], T>(
  channel: string,
  getWindow: () => BrowserWindow | null,
  refusedMessage: string,
  task: (event: IpcMainInvokeEvent, ...args: A) => T | Promise<T>,
): void {
  const appPage = resolveAppPage()
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isTrustedIpcSender(senderFacts(event, getWindow()), appPage)) {
      console.warn(`[desktop] refused ${channel} from ${event.senderFrame?.url ?? "a frame with no address"}`)
      throw new Error(refusedMessage)
    }
    return task(event, ...(args as A))
  })
}
