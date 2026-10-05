// Unit 26C-1: the names and origins of the TLS listener of the hub.
//
// The leaf certificate lists the names of the hub in SubjectAltName, for
// example `DNS:my-mac.local, IP Address:192.0.2.14,
// DNS:localhost`. The page of the web app has one of these names as its
// origin, so the TLS listener allows exactly `https://<name>:<port>` for
// each name. WHY no other origin: the user chose no pairing (decision 7),
// so the origin check is the one rule that stops another web site in the
// iPad browser from using the hub. DNS rebinding cannot reach the listener
// under another name, because the certificate does not match that name.

export interface CertificateNames {
  dns: string[]
  ips: string[]
}

// Reads the `subjectAltName` text of `node:crypto`'s `X509Certificate`.
export function certificateNames(subjectAltName: string | undefined): CertificateNames {
  const dns: string[] = []
  const ips: string[] = []
  for (const part of (subjectAltName ?? "").split(",")) {
    const entry = part.trim()
    const dnsMatch = /^DNS:(.+)$/.exec(entry)
    if (dnsMatch?.[1]) dns.push(dnsMatch[1].trim().toLowerCase())
    const ipMatch = /^IP Address:(.+)$/.exec(entry)
    if (ipMatch?.[1]) ips.push(ipMatch[1].trim().toLowerCase())
  }
  return { dns, ips }
}

function hostForUrl(name: string): string {
  return name.includes(":") ? `[${name}]` : name
}

// Every origin of the web app. A wildcard name gives no origin, because an
// origin names one host.
export function webAppOrigins(names: CertificateNames, port: number): string[] {
  const suffix = port === 443 ? "" : `:${port}`
  return [...names.dns.filter((name) => !name.includes("*")), ...names.ips].map((name) => `https://${hostForUrl(name)}${suffix}`)
}

// The host that Settings and the setup page name: the first DNS name that
// is not `localhost`, then the first IP address that is not a loopback
// address, then the first name of any kind.
export function primaryWebAppHost(names: CertificateNames): string | null {
  const dns = names.dns.filter((name) => !name.includes("*"))
  const preferred =
    dns.find((name) => name !== "localhost") ?? names.ips.find((ip) => !ip.startsWith("127.") && ip !== "0:0:0:0:0:0:0:1" && ip !== "::1") ?? dns[0] ?? names.ips[0]
  return preferred ?? null
}

export function webAppUrl(host: string, port: number): string {
  return `https://${hostForUrl(host)}${port === 443 ? "" : `:${port}`}`
}
