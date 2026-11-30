import { linkSchema } from "@milkdown/kit/preset/commonmark"
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state"
import type { EditorView } from "@milkdown/kit/prose/view"
import { $prose } from "@milkdown/kit/utils"
import { isMacPlatform } from "../palette/palette-logic"
import { documentIdFromHref } from "./document-link"
import { isOpenLinkClick, linkTargetOf, openableLinkAt, openButtonLabels, type LinkTarget } from "./link-open"

// Unit 28A: the click on a link and the "Open" button at the caret
// (`./link-open.ts` holds the rules). It replaces the plain click of Unit
// 27C (a document link) and of Unit 26B (a Drive file chip).

export interface LinkOpenHost {
  // Opens the target of a document link, or shows the message of a missing
  // document (`main.ts`, `documentLinkHost.openLink`).
  openDocument(id: string): void
  // Unit 35A: opens a link to a dropped file in the default app, or shows
  // the message of the refusal (`images/image-host.ts`).
  openFile?(path: string): void
}

// Unit 28A, O3: a tag at the caret gets the same button, with the text
// "Show". It shows the documents with the tag (`tags/tag-plugin.ts`).
export interface TagButtonHost {
  tagAt(state: EditorState): { from: number; to: number; key: string; label: string } | null
  showTag(key: string): void
}

// What the button does now.
type ButtonAction = { kind: "link"; target: LinkTarget } | { kind: "tag"; key: string }

export const linkOpenPluginKey = new PluginKey("xLinkOpen")

// WHY `window.open`: the desktop app hands it to the system browser
// (`create-window.ts`), and a browser opens a new tab.
function openInBrowser(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer")
}

export function linkOpenPlugin(host: LinkOpenHost | null, tags: TagButtonHost | null = null, openUrl: (url: string) => void = openInBrowser) {
  return $prose((ctx) => {
    const isMac = isMacPlatform(navigator.platform)

    function open(target: LinkTarget): void {
      if (target.kind === "document") host?.openDocument(target.id)
      else if (target.kind === "file") host?.openFile?.(target.path)
      else openUrl(target.url)
    }

    // The preview of the link tooltip of Crepe shows the address as a link
    // with `target="_blank"`. Its sanitizer turns a document address into an
    // empty one, and a click on it opened this page again in a new tab. A
    // click there opens the document in this window instead. WHY a plain
    // click here: the tooltip is not text to edit, and it is a way to open
    // the link with no modifier key.
    function onPreviewClick(event: MouseEvent): void {
      const anchor = event.target instanceof Element ? event.target.closest(".milkdown-link-preview a.link-display") : null
      const id = anchor ? documentIdFromHref(anchor.textContent?.trim() ?? "") : null
      if (id === null) return
      event.preventDefault()
      event.stopPropagation()
      if (event.type === "click") host?.openDocument(id)
    }

    const button = document.createElement("button")
    button.type = "button"
    button.className = "x-link-open"
    button.hidden = true
    let shownAction: ButtonAction | null = null
    // A press on the button must not take the focus out of the editor.
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.addEventListener("click", () => {
      if (shownAction?.kind === "link") open(shownAction.target)
      else if (shownAction?.kind === "tag") tags?.showTag(shownAction.key)
    })

    let currentView: EditorView | null = null

    function hideButton(): void {
      button.hidden = true
      shownAction = null
    }

    function placeButton(view: EditorView): void {
      const { selection } = view.state
      const active = selection.empty && view.hasFocus() && view.editable
      const link = active ? openableLinkAt(view.state.doc, linkSchema.type(ctx), selection.head) : null
      const tag = active && !link ? (tags?.tagAt(view.state) ?? null) : null
      const range = link ?? tag
      if (!range) {
        hideButton()
        return
      }
      if (link) {
        const labels = openButtonLabels(link.target, view.state.doc.textBetween(link.from, link.to))
        button.textContent = labels.text
        button.setAttribute("aria-label", labels.name)
        button.title = `${labels.name} (${isMac ? "Cmd" : "Ctrl"}+click on the link)`
        shownAction = { kind: "link", target: link.target }
      } else if (tag) {
        const name = `Show the documents with the tag #${tag.label}`
        button.textContent = "Show"
        button.setAttribute("aria-label", name)
        button.title = `${name} (${isMac ? "Cmd" : "Ctrl"}+click on the tag)`
        shownAction = { kind: "tag", key: tag.key }
      }
      button.hidden = false
      // Below the end of the link. WHY the other places: the link tooltip
      // of Crepe shows above or below the link, and the button must not
      // cover it.
      const end = view.coordsAtPos(range.to, -1)
      const width = button.offsetWidth
      const height = button.offsetHeight
      const left = Math.max(8, Math.min(end.right - width / 2, window.innerWidth - width - 8))
      const tooltips = [...document.querySelectorAll<HTMLElement>(".milkdown-link-preview, .milkdown-link-edit")]
        .filter((element) => element.dataset["show"] !== "false")
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
      const free = (x: number, y: number): boolean => tooltips.every((rect) => x + width <= rect.left || x >= rect.right || y + height <= rect.top || y >= rect.bottom)
      const places: [number, number][] = [
        [left, end.bottom + 4],
        [left, end.top - height - 4],
        [Math.min(end.right + 6, window.innerWidth - width - 8), end.top + (end.bottom - end.top - height) / 2],
      ]
      const [x, y] = places.find(([px, py]) => py >= 8 && py + height <= window.innerHeight - 8 && free(px, py)) ?? places[0]!
      button.style.left = `${x}px`
      button.style.top = `${y}px`
    }

    // The tooltip of Crepe shows a moment after the caret moves, so the
    // button finds its place again after that moment.
    let replaceTimer: ReturnType<typeof setTimeout> | null = null
    function placeSoon(view: EditorView): void {
      placeButton(view)
      if (replaceTimer !== null) clearTimeout(replaceTimer)
      replaceTimer = setTimeout(() => {
        replaceTimer = null
        if (currentView === view && !button.hidden) placeButton(view)
      }, 250)
    }

    function onScroll(): void {
      if (currentView && !button.hidden) placeButton(currentView)
    }

    // The pointer cursor shows on a link only while the modifier key is
    // down, because a plain click edits the text.
    function setModifierHeld(view: EditorView, held: boolean): void {
      view.dom.classList.toggle("x-link-modifier-held", held)
    }
    function onKey(event: KeyboardEvent): void {
      if (currentView) setModifierHeld(currentView, isMac ? event.metaKey : event.ctrlKey)
    }
    function onWindowBlur(): void {
      if (currentView) setModifierHeld(currentView, false)
    }

    return new Plugin({
      key: linkOpenPluginKey,
      props: {
        handleDOMEvents: {
          // WHY: on a press with Cmd (Ctrl), ProseMirror selects the whole
          // block around the link. The press that opens a link changes
          // nothing in the editor.
          mousedown(view, event) {
            const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null
            if (!anchor || !view.dom.contains(anchor) || !isOpenLinkClick(event, isMac) || !linkTargetOf(anchor.getAttribute("href"))) return false
            event.preventDefault()
            return true
          },
          click(view, event) {
            const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null
            if (!anchor || !view.dom.contains(anchor)) return false
            // No click on a link in the text ever leaves the page.
            event.preventDefault()
            if (!isOpenLinkClick(event, isMac)) return false
            const target = linkTargetOf(anchor.getAttribute("href"))
            if (!target) return false
            open(target)
            return true
          },
          // A middle click must not open a document address in a new tab. This
          // covers a link on text and a link on a picture.
          auxclick(_view, event) {
            const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null
            if (!anchor || documentIdFromHref(anchor.getAttribute("href")) === null) return false
            event.preventDefault()
            return true
          },
          blur() {
            // WHY a frame: a press on the button blurs nothing, and a click
            // elsewhere moves the focus first.
            requestAnimationFrame(() => {
              if (currentView && !currentView.hasFocus()) hideButton()
            })
            return false
          },
          focus(view) {
            requestAnimationFrame(() => {
              if (currentView === view) placeSoon(view)
            })
            return false
          },
        },
      },
      view(editorView) {
        currentView = editorView
        document.body.appendChild(button)
        document.addEventListener("click", onPreviewClick, true)
        document.addEventListener("auxclick", onPreviewClick, true)
        window.addEventListener("keydown", onKey, true)
        window.addEventListener("keyup", onKey, true)
        window.addEventListener("blur", onWindowBlur)
        window.addEventListener("scroll", onScroll, true)
        window.addEventListener("resize", onScroll)
        return {
          update: (view) => placeSoon(view),
          destroy: () => {
            currentView = null
            if (replaceTimer !== null) clearTimeout(replaceTimer)
            button.remove()
            document.removeEventListener("click", onPreviewClick, true)
            document.removeEventListener("auxclick", onPreviewClick, true)
            window.removeEventListener("keydown", onKey, true)
            window.removeEventListener("keyup", onKey, true)
            window.removeEventListener("blur", onWindowBlur)
            window.removeEventListener("scroll", onScroll, true)
            window.removeEventListener("resize", onScroll)
          },
        }
      },
    })
  })
}
