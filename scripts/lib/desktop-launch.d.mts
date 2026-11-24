export declare const BACKGROUND_ENV_NAME: "X_EDITOR_TEST_BACKGROUND"

export declare function backgroundEnv(
  env: Readonly<Record<string, string | undefined>>,
  options?: { background?: boolean },
): Record<string, string | undefined>
