export interface TestTls {
  dir: string
  caPem: string
  certPem: string
  keyPem: string
  remove(): void
}

export declare function createTestTls(options?: { names?: string[]; days?: number; openssl?: string }): TestTls
