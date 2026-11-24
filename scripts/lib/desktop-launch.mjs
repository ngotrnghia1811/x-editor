// Unit 34F: the launch switch of the desktop checks. Every check that starts
// the real Electron app calls `backgroundEnv` for its environment. The app
// reads the switch in packages/desktop/src/main/window-present.ts.
//
// WHY: a check must never take the window focus of the user. With the switch
// the test app has no Dock icon and shows its windows without focus.

export const BACKGROUND_ENV_NAME = "X_EDITOR_TEST_BACKGROUND"

// Returns a copy of `env` with the switch on. With `{ background: false }` the
// copy has no switch, even when `env` carries one. Only the break test of
// scripts/verify-background-desktop.mjs turns the switch off.
export function backgroundEnv(env, options = {}) {
  const { background = true } = options
  const next = { ...env }
  if (background) next[BACKGROUND_ENV_NAME] = "1"
  else delete next[BACKGROUND_ENV_NAME]
  return next
}
