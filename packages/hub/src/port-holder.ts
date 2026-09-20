import { execFileSync } from "node:child_process"

export interface PortHolder {
  pid: number
  detail: string
}

const LOOKUP_TIMEOUT_MS = 2000

// WHY this exists: a hub started on 2026-09-14 was still bound to port
// 1234 five days later, on 2026-09-19, and blocked a new Drive-enabled
// hub from starting. The user had to be told to run `lsof` by hand to
// find the five-day-old culprit. This automates that lookup, so the
// startup error names the culprit instead of only the port.
//
// Never throws. `lsof` or `ps` can be absent, can time out, or can find
// nothing, and every one of those must degrade to "the holder could not
// be identified" rather than crash the error handler that called this.
export function findPortHolder(port: number): PortHolder | null {
  let pid: number
  try {
    const pidOutput = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
      encoding: "utf8",
      timeout: LOOKUP_TIMEOUT_MS,
    })
    const firstLine = pidOutput.trim().split("\n")[0] ?? ""
    pid = Number.parseInt(firstLine, 10)
    if (Number.isNaN(pid)) return null
  } catch {
    return null
  }

  try {
    const detail = execFileSync("ps", ["-o", "pid,lstart,command", "-p", String(pid)], {
      encoding: "utf8",
      timeout: LOOKUP_TIMEOUT_MS,
    }).trim()
    return { pid, detail }
  } catch {
    // `lsof` found a PID but `ps` could not describe it, most likely
    // because the process exited in the gap between the two calls. The
    // PID is still useful by itself, so this keeps it instead of falling
    // back to the fully-unknown case.
    return { pid, detail: "" }
  }
}
