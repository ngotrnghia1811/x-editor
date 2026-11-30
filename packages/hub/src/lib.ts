// Library entry point for a host application that embeds a hub in its
// own process, for example `packages/desktop`'s "Act as hub" toggle
// (round 16 of the brief). `src/index.ts` is the CLI entry point: it
// runs `main()` as a side effect of import alone (env parsing, starting
// a hub, wiring SIGINT and SIGTERM), so importing it from a host
// application would start a second, unwanted hub the moment this module
// loads. This file re-exports only the side-effect-free pieces a host
// needs, with nothing that runs on import.
//
// This file, not `src/index.ts`, is also what `tsconfig.build.json`
// compiles to `dist/lib.js`, the compiled CommonJS entry
// `package.json`'s `exports["."]` points at. See that file's own WHY
// comment for why a compiled, CommonJS build exists at all: the Electron
// main process that imports this loads compiled CommonJs, never a `.ts`
// source file or an ESM module a bare `require()` cannot load.
export { startHub, cleanupDriveForRoom, type Hub, type HubOptions, type WebAppListener, type WebAppOptions } from "./server"
// Unit 26C-1: the iPad web app. The desktop app reads the names of its
// certificate and builds the origins and the address with these.
export { certificateNames, primaryWebAppHost, webAppOrigins, webAppUrl, type CertificateNames } from "./web-app/web-app-origins"
export { SETUP_PAGE_PATH, type IpadSetupInfo } from "./web-app/setup-page"
export { buildPortBusyMessage } from "./port-busy-message"
export { listLanAddresses } from "./banner"
export { DEFAULT_HUB_PORT } from "./hub-config"
// Exported for `scripts/verify-desktop.mjs`, which reads the real `Origin`
// header of the packaged app's `file://` page and checks it against this
// exact function, not a copy of its rules.
export { isAllowedOrigin } from "./origin-policy"
// Exported for `packages/desktop`, so its main process logs a caught error
// through the same credential-safe rule as the hub.
export { describeError } from "./error-message"
// Exported for `packages/desktop` (round 19, L1): its main process checks a
// room name from the renderer with the hub's own rule before it asks the
// hub to delete that room.
export { validateRoomName } from "./room-name"
// Exported for `packages/desktop` (Unit 24B): its main process checks a
// trash item id from the renderer with the hub's own rule before it asks
// the hub to restore that item.
export { isTrashId } from "./trash"
// Exported for `packages/desktop` (Unit 27B): its main process checks a room
// name and a version id from the renderer with the hub's own rules before it
// asks the hub for a version.
export { isVersionId, isVersionRoom } from "./versions"
// Exported for `packages/desktop` (Unit 34E): its main process checks a
// report id from the renderer with the hub's own rule, and keeps the size
// limits of the hub.
export { isVisualIssueId, VISUAL_ISSUE_BODY_LIMIT, VISUAL_ISSUE_PICTURE_LIMIT } from "./visual-issues"
// Exported for `packages/desktop` (Unit 35A): its main process picks and
// checks the names of dropped images with the hub's own rules.
export {
  IMAGE_BYTE_LIMIT,
  IMAGE_EXTENSIONS,
  IMAGES_FOLDER_NAME,
  imageBytesFitName,
  imageExtensionOf,
  imageMimeOf,
  imageNameKey,
  imageNameOfSrc,
  imageSrcOf,
  isImageFileName,
  pickImageName,
  sanitizeImageName,
  sniffImageExtension,
  type ImageExtension,
} from "./image-names"
// Exported for `packages/desktop` (Unit 35C): its main process checks the
// relative path of a picture with the hub's own rule and builds the URL part.
export { inkKeyOf, INK_COPY_SUFFIX, isPictureKey, pictureKeyFromUrlPath, pictureKeyToUrlPath, PICTURE_KEY_LIMIT } from "./picture-paths"
export { startAnnouncing, type Announcer, type AnnouncePayload } from "./discovery"
export type { DriveTierCredentials } from "./drive/drive-tier-runtime"
