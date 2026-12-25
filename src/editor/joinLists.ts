import type { Node } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { canJoin } from '@tiptap/pm/transform'

const isList = (n: Node | null | undefined) => n?.type.name === 'bulletList' || n?.type.name === 'orderedList'

/** 隣り合う同じ種類の箇条書きの、境目の位置とID。 */
function borders(doc: Node): { pos: number; key: string }[] {
  const out: { pos: number; key: string }[] = []
  doc.descendants((node, pos, parent, index) => {
    const before = index > 0 ? parent!.child(index - 1) : null
    if (isList(node) && before?.type === node.type) out.push({ pos, key: `${before.attrs.bid} ${node.attrs.bid}` })
    return !node.isTextblock
  })
  return out
}

/** Markdown では、隣り合う箇条書きは1つになる。編集で隣り合ったら、画面でも先につなげる。開いたときからそうだったものは触らない。 */
export const joinListsPlugin = () =>
  new Plugin({
    appendTransaction(trs, before, { doc, tr }) {
      if (!trs.some((t) => t.docChanged)) return null
      const now = borders(doc)
      if (!now.length) return null
      const old = new Set(borders(before.doc).map((b) => b.key))
      for (const b of now.reverse()) if (!old.has(b.key) && canJoin(tr.doc, b.pos)) tr.join(b.pos)
      return tr.docChanged ? tr : null
    },
  })
