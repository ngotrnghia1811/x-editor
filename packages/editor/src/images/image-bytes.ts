// Unit 36B (Q-A 24.6): the page side of "Copy image". The page turns the bytes
// of a picture into a PNG. The desktop app puts the PNG on the system
// clipboard through a trusted IPC. A browser uses the Clipboard API.

// The bytes of the picture that the page shows. A browser or iPad page loads
// them from the hub address of the picture.
export async function fetchPictureBlob(url: string): Promise<Blob> {
  const response = await fetch(url)
  if (!response.ok) throw new Error("x-editor could not load the picture.")
  return response.blob()
}

const UNREADABLE_MESSAGE = "x-editor cannot read this picture."

// Decodes the bytes of a picture into an image element. WHY a data address,
// not a `blob:` address: the Content-Security-Policy of the desktop window
// allows `data:` images and no `blob:` images (`create-window.ts`).
export function loadPicture(source: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(UNREADABLE_MESSAGE))
    reader.onload = () => {
      const picture = new Image()
      picture.onload = () => resolve(picture)
      picture.onerror = () => reject(new Error(UNREADABLE_MESSAGE))
      picture.src = String(reader.result)
    }
    reader.readAsDataURL(source)
  })
}

// A SVG file can have no size of its own. The canvas then gets this size.
const FALLBACK_SIDE = 1024

// The picture as a PNG. A PNG goes through as it is.
export async function toPngBlob(source: Blob): Promise<Blob> {
  if (source.type === "image/png") return source
  const picture = await loadPicture(source)
  const canvas = document.createElement("canvas")
  canvas.width = picture.naturalWidth || FALLBACK_SIDE
  canvas.height = picture.naturalHeight || FALLBACK_SIDE
  const context = canvas.getContext("2d")
  if (!context) throw new Error(UNREADABLE_MESSAGE)
  context.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (!blob) throw new Error(UNREADABLE_MESSAGE)
  return blob
}
