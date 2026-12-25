import type { Node } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { marksOf, type Term } from '../review/terms'

/**
 * 打った句読点を、本の表記ルールに合わせる（`、` を `，` にするなど）。
 * iPhone や iPad のキーボードでは、句読点の種類を選べないため。
 * 変換の途中で書き換えると変換が壊れるので、確定してから、新しく入った所だけを替える。
 */
export function punctuate(view: EditorView, terms: () => Term[]) {
  let before: Node | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let read: { terms: Term[]; marks: Map<string, string> } | null = null
  const marks = () => {
    const now = terms()
    if (read?.terms !== now) read = { terms: now, marks: marksOf(now) }
    return read.marks
  }

  const settle = () => {
    // 続けて次の変換を始めていたら、終わるまで待つ。
    if (view.isDestroyed || view.composing || !before) return
    const old = before
    before = null
    const { doc } = view.state
    const from = old.content.findDiffStart(doc.content)
    const end = old.content.findDiffEnd(doc.content)
    if (from === null || !end || end.b <= from) return
    const swaps = marks()
    const { tr } = view.state
    doc.nodesBetween(from, end.b, (node, pos, parent) => {
      if (!node.isText) return !node.type.spec.code
      if (parent?.type.spec.code || node.marks.some((m) => m.type.name === 'code')) return false
      ;[...node.text!].forEach((c, i) => {
        const at = pos + i
        const to = swaps.get(c)
        if (to && at >= from && at < end.b) tr.replaceWith(at, at + 1, node.type.schema.text(to, node.marks))
      })
      return false
    })
    if (!tr.docChanged) return
    // 長さは変わらないので、カーソルは同じ番号の所に置く。
    view.dispatch(tr.setSelection(Selection.fromJSON(tr.doc, view.state.selection.toJSON())))
  }

  view.dom.addEventListener('compositionstart', () => {
    clearTimeout(timer)
    before ??= marks().size ? view.state.doc : null
  })
  view.dom.addEventListener('compositionend', () => {
    clearTimeout(timer)
    timer = setTimeout(settle, 40)
  })
  return {
    /** 変換を通さずに打ったとき。 */
    typed(from: number, to: number, text: string): boolean {
      const swap = !view.composing && marks().get(text)
      const { doc, storedMarks } = view.state
      const $from = doc.resolve(from)
      if (!swap || !$from.parent.isTextblock || $from.parent.type.spec.code || (storedMarks ?? $from.marks()).some((m) => m.type.name === 'code')) return false
      view.dispatch(view.state.tr.insertText(swap, from, to).scrollIntoView())
      return true
    },
  }
}
