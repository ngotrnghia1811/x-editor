// The message text is a pure function of its three inputs, so a test can
// assert its exact shape with no real process to find and no real port to
// bind (Part 6, test 3 of the brief).
//
// WHY this message exists at all: a hub started on 2026-09-14 was still
// bound to port 1234 five days later, on 2026-09-19, and a second,
// Drive-enabled hub could not start. Node's own error named only the
// port, so the user had to be told to run `lsof` by hand to find the
// five-day-old process. This names the PID and the exact command to free
// the port instead.
export function buildPortBusyMessage(port: number, pid: number | null, detail: string | null): string {
  const lines: string[] = []
  lines.push(`x-editor hub cannot start. Port ${port} is already in use.`)
  lines.push("")

  if (pid !== null) {
    lines.push(`Process ${pid} is holding it.`)
    if (detail) lines.push(detail)
    lines.push("")
    lines.push("Run this command to stop it, then start the hub again.")
    lines.push(`  kill ${pid}`)
  } else {
    lines.push("The process holding this port could not be identified.")
    lines.push(`Run "lsof -nP -iTCP:${port} -sTCP:LISTEN" by hand to find it, then run "kill <pid>".`)
  }

  return lines.join("\n")
}
