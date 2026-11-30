import { Plugin, PluginKey } from "@milkdown/kit/prose/state"
import { $prose } from "@milkdown/kit/utils"
import { imageLinkTransaction } from "./image-link-logic"

// Unit 38I (Q-A 37.2): moves the `link` mark of a lone picture into its
// `href` attribute, in the same step as the change that made it. WHY: the Yjs
// bridge drops the marks of a node that is not text, so a mark on a picture
// is lost after a reload and on a second client. The rules are in
// `image-link-logic.ts`.
//
// The load of a document needs no step of its own. A file and the Markdown
// source give a lone linked picture as the attribute (`convertLinkedImages`),
// and the stored Yjs document holds no mark on a picture. The marks that this
// plugin sees come from a paste or from a link tool.
export const imageLinkMigrationKey = new PluginKey("xImageLinkMigration")

export const imageLinkMigrationPlugin = $prose(
  () =>
    new Plugin({
      key: imageLinkMigrationKey,
      appendTransaction(transactions, _before, state) {
        if (!transactions.some((transaction) => transaction.docChanged)) return null
        return imageLinkTransaction(state)
      },
    }),
)
