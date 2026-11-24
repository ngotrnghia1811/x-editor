import { readHubUrl } from "@x-editor/sync"
import { getHostFilesBridge } from "../files/host-files-bridge"
import { driveImageProxy } from "../editor/drive-file-display"
import { httpOriginFromHubUrl } from "../workspace/hub-http"
import { getHostImagesBridge } from "./host-images-bridge"
import { DESKTOP_IMAGE_SCHEME_BASE, imageDisplayUrl } from "./image-logic"

// Unit 35A: the address that an `img` element loads for the path in the
// document. Three kinds of path:
// - a Drive view address of the Files table (unit 26B), which the Drive proxy
//   maps,
// - `images/<name>` of the sync folder, which the desktop app loads through
//   its scheme and the web app and the iPad load from the hub,
// - any other address, which stays as it is.
// The Markdown always keeps the path, never the display address.
export function createImageDisplayUrl(): (src: string) => string {
  const drive = driveImageProxy(() => getHostFilesBridge())
  return (src) => {
    const viaDrive = drive(src)
    if (viaDrive !== src) return viaDrive
    const desktop = getHostImagesBridge() !== undefined
    const hubUrl = desktop ? null : readHubUrl()
    return imageDisplayUrl(src, {
      desktopUrl: desktop ? (name) => `${DESKTOP_IMAGE_SCHEME_BASE}${encodeURIComponent(name)}` : null,
      hubOrigin: hubUrl === null ? null : httpOriginFromHubUrl(hubUrl),
    })
  }
}
