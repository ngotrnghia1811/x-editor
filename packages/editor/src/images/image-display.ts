import { readHubUrl } from "@x-editor/sync"
import { getHostFilesBridge } from "../files/host-files-bridge"
import { driveImageProxy } from "../editor/drive-file-display"
import { httpOriginFromHubUrl } from "../workspace/hub-http"
import { getHostImagesBridge } from "./host-images-bridge"
import { DESKTOP_IMAGE_SCHEME_BASE, imageDisplayUrl } from "./image-logic"
import { getPictureContext } from "./picture-context"

// Unit 35A and 35C: the address that an `img` element loads for the path in
// the document. Four kinds of path:
// - a Drive view address of the Files table (unit 26B), which the Drive proxy
//   maps,
// - `images/<name>` of the sync folder, which the desktop app loads through
//   its scheme and the web app and the iPad load from the hub,
// - a picture path inside the sync folder, relative to the folder of the .md
//   file of the document (unit 35C), for example `blog-figures/fig.png`. The
//   picture context gives its address, with the version of the file,
// - any other address, which stays as it is.
// The Markdown always keeps the path, never the display address.
export function createImageDisplayUrl(): (src: string, documentId?: string | null) => string {
  const drive = driveImageProxy(() => getHostFilesBridge())
  return (src, documentId = null) => {
    const viaDrive = drive(src)
    if (viaDrive !== src) return viaDrive
    const viaPicture = getPictureContext().display(src, documentId)
    if (viaPicture !== null) return viaPicture
    const desktop = getHostImagesBridge() !== undefined
    const hubUrl = desktop ? null : readHubUrl()
    return imageDisplayUrl(src, {
      desktopUrl: desktop ? (name) => `${DESKTOP_IMAGE_SCHEME_BASE}${encodeURIComponent(name)}` : null,
      hubOrigin: hubUrl === null ? null : httpOriginFromHubUrl(hubUrl),
    })
  }
}
