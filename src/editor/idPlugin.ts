import { Plugin } from '@tiptap/pm/state'
import type { Node } from '@tiptap/pm/model'
import { dropLabel } from '../qmd/attrs'
import { newId } from './ids'

const sameBody = (a: Node, b: Node) => a.type === b.type && a.content.eq(b.content)

/** 新しい段落と、複製された段落にIDを付ける。見出しなどを途中で分けたときは、ラベルをIDと同じ側だけに残す。 */
export const idPlugin = () =>
  new Plugin({
    appendTransaction(trs, before, { doc, tr }) {
      if (!trs.some((t) => t.docChanged)) return null
      const seen = new Set<string>()
      const old = new Map<string, Node>()
      before.doc.descendants((n) => void (n.attrs.bid && old.set(n.attrs.bid, n)))
      const unlabel = (node: Node, pos: number) => {
        const raw = node.attrs.attrs
        if (typeof raw === 'string' && dropLabel(raw) !== raw) tr.setNodeAttribute(pos, 'attrs', dropLabel(raw))
      }
      doc.descendants((node, pos, parent, index) => {
        if (!('bid' in node.attrs)) return
        const id = node.attrs.bid as string | null
        if (id && !seen.has(id)) return void seen.add(id)
        // 段落の先頭で改行すると、IDは空になった前の段落に残る。中身のあるほうへ移す。
        const prev = index > 0 ? parent!.child(index - 1) : null
        const prevId = prev?.attrs.bid as string | undefined
        if ((!id || id === prevId) && prev && prevId && prev.content.size === 0 && node.content.size > 0 && old.has(prevId) && sameBody(old.get(prevId)!, node)) {
          tr.setNodeAttribute(pos - prev.nodeSize, 'bid', newId())
          tr.setNodeAttribute(pos, 'bid', prevId)
          if (id) unlabel(prev, pos - prev.nodeSize)
          return
        }
        const fresh = newId()
        seen.add(fresh)
        tr.setNodeAttribute(pos, 'bid', fresh)
        if (id && id === prevId) unlabel(node, pos)
      })
      return tr.docChanged ? tr : null
    },
  })
