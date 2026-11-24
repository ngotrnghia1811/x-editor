export interface FrontmostApp {
  name: string
  pid: number
  bundlePath: string
  executablePath: string
  type: string
}

export interface ListedApp {
  name: string
  asn: string
  bundlePath: string
  executablePath: string
  pid: number
  type: string
}

export declare function parseLsAppInfoValue(text: string, key: string): string | null
export declare function parseAppList(text: string): ListedApp[]
export declare function frontmostSupported(): boolean
export declare function readFrontmostApp(run?: (args: string[]) => string): FrontmostApp | null
export declare function listApps(run?: (args: string[]) => string): ListedApp[]
export declare function appsOfExecutable(apps: ListedApp[], executablePath: string): ListedApp[]
export declare function looksLikeXEditorApp(
  app: Pick<FrontmostApp, "name" | "bundlePath" | "executablePath"> | null,
): boolean
export declare function startSampling(
  intervalMs: number,
  onSample: (app: FrontmostApp | null, time: Date) => void,
  read?: () => FrontmostApp | null,
): { stop(): void }
