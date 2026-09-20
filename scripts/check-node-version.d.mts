// Hand-written declarations for `check-node-version.mjs`. This script
// must stay plain, dependency-free JavaScript, because the root
// `package.json` runs it as a `preinstall` hook, before pnpm has linked
// any `node_modules` a compiled TypeScript loader could depend on. This
// file exists only so `packages/hub`'s `tsc --noEmit` can type-check the
// test that imports it, without adding `allowJs` to that package's
// TypeScript, strict, project-wide.
export declare const MINIMUM_NODE_VERSION: string
export declare function isNodeVersionSupported(version: string, minimum: string): boolean
export declare function buildUpgradeMessage(foundVersion: string): string
