export declare const DEFAULT_CERT_NAMES: string[]
export declare const IPAD_TLS_FOLDER_NAME: string
export declare const DEFAULT_MKCERT: string
export declare const MAX_LEAF_DAYS: number
export declare const IPAD_CERT_USAGE: string

export interface IpadCertOptions {
  dest: string | null
  userDataDir: string | null
  names: string[]
  mkcert: string | null
  caroot: string | null
}

export declare function parseIpadCertArgs(argv: string[]): IpadCertOptions | { help: true } | { error: string }
export declare function destinationFolder(options: IpadCertOptions): string
export declare function leafCertificateProblems(input: { certPem: string; keyPem: string; caPem: string; names: string[]; now?: number }): string[]

export interface IpadCertResult {
  dest: string
  caroot: string
  mkcertVersion: string
  names: string[]
  expiresAt: string
  days: number
  caSubject: string
  caFingerprint256: string
  files: string[]
}

export declare function runIpadCert(
  options: IpadCertOptions,
  effects?: {
    env?: NodeJS.ProcessEnv
    exec?: (command: string, args: string[], env: NodeJS.ProcessEnv) => string
    now?: number
    repoRoot?: string | null
    log?: (line: string) => void
  },
): Promise<IpadCertResult>
