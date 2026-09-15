import os from "node:os"

// Every non-internal IPv4 address on the machine. On this Node version
// `os.networkInterfaces()` reports `family` as the string `"IPv4"`, read
// directly from a live run rather than assumed from memory.
export function listLanAddresses(): string[] {
  const interfaces = os.networkInterfaces()
  const addresses: string[] = []
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        addresses.push(entry.address)
      }
    }
  }
  return addresses
}

// The banner is how the user finds the address to type into the other two
// machines' hub-address field, per the brief's manual-address requirement.
export function formatStartupBanner(port: number, addresses: string[] = listLanAddresses()): string {
  const lines: string[] = []
  lines.push("x-editor hub is running.")
  lines.push("")
  lines.push(`Local:    ws://127.0.0.1:${port}`)
  if (addresses.length === 0) {
    lines.push("No LAN address found. Only this machine can connect.")
  } else {
    for (const address of addresses) {
      lines.push(`Network:  ws://${address}:${port}`)
    }
  }
  lines.push("")
  lines.push("On another machine, paste one of the ws:// addresses above into")
  lines.push("the editor's hub address field, then press Connect.")
  return lines.join("\n")
}
