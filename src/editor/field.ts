import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { glossOf, writeGloss } from '../qmd/ruby'
import { openAfter } from './room'

/** 数式の中身やラベルなど、ノードの属性を1つ、入力欄で直している状態。 */
export interface Field {
  pos: number
  attr: string
  /** 表では、直すマス目（行と列）。なければ、ソースのまま直す。 */
  cell?: [number, number]
}

export const field = new PluginKey<Field | null>('field')

export const fieldPlugin = () =>
  new Plugin<Field | null>({
    key: field,
    state: {
      init: () => null,
      apply(tr, value) {
        const next = tr.getMeta(field) as Field | null | undefined
        if (next !== undefined) return next
        if (!value || !tr.docChanged) return value
        const { pos, deleted } = tr.mapping.mapResult(value.pos)
        return deleted ? null : { ...value, pos }
      },
    },
    props: {
      // 矢印で数式などに乗ったとき、Enter で入力欄に入る。
      handleKeyDown(view, event) {
        const { selection } = view.state
        if (event.key !== 'Enter' || event.isComposing || !(selection instanceof NodeSelection)) return false
        const attr = MAIN[selection.node.type.name]
        if (!attr) return false
        editField(view, selection.from, attr, selection.node.type.name === 'rawBlock' ? [0, 0] : undefined)
        return true
      },
    },
  })

/** ノードごとの、主に直す属性。 */
export const MAIN: Record<string, string> = {
  mathInline: 'tex',
  mathBlock: 'tex',
  cite: 'raw',
  rawInline: 'raw',
  rawBlock: 'text',
  pseudocode: 'text',
  frontmatter: 'text',
}

export function editField(view: EditorView, pos: number, attr: string, cell?: [number, number]) {
  const { tr } = view.state
  const node = view.state.doc.nodeAt(pos)
  if (!node) return
  // 読んでいるときに開くのは、参照と文献の小窓だけ。
  if (!view.editable && node.type.name !== 'cite') return
  if (node.isAtom && NodeSelection.isSelectable(node)) tr.setSelection(NodeSelection.create(view.state.doc, pos))
  view.dispatch(tr.setMeta(field, { pos, attr, ...(cell && { cell }) }))
}

/** 欄を閉じたときに呼ぶもの。 */
export const closed = new Set<() => void>()

/** 入力欄を閉じ、ノードの直後に戻る。中身が空なら、ノードごと消す。 */
export function closeField(view: EditorView, back = true) {
  const current = field.getState(view.state)
  if (!current) return
  queueMicrotask(() => closed.forEach((f) => f()))
  const { tr } = view.state
  const node = view.state.doc.nodeAt(current.pos)
  tr.setMeta(field, null)
  const gloss = node?.type.name === 'rawInline' ? glossOf(node.attrs.raw) : null
  if (node && gloss?.base && gloss.reading === '') {
    // 読みを入れなかったルビは、もとの文字に戻す。
    tr.replaceWith(current.pos, current.pos + node.nodeSize, node.type.schema.text(gloss.base, node.marks))
    if (back) tr.setSelection(Selection.near(tr.doc.resolve(current.pos + gloss.base.length)))
  } else if (node && (gloss?.base === '' || node.attrs.raw === '^[]')) {
    tr.delete(current.pos, current.pos + node.nodeSize)
    if (back) tr.setSelection(Selection.near(tr.doc.resolve(current.pos), -1))
  } else if (node && MAIN[node.type.name] === current.attr && !String(node.attrs[current.attr]).trim()) {
    tr.delete(current.pos, current.pos + node.nodeSize)
    if (back) tr.setSelection(Selection.near(tr.doc.resolve(Math.min(current.pos, tr.doc.content.size)), -1))
  } else if (node?.type.name === 'div' && !node.attrs.attrs.trim()) {
    // 種類のない `:::` は、囲みにならずにそのまま印刷される。囲みを外して、中身を残す。
    tr.replaceWith(current.pos, current.pos + node.nodeSize, node.content)
    if (back) tr.setSelection(Selection.near(tr.doc.resolve(current.pos + 1)))
  } else if (node?.isBlock && node.isAtom && back) {
    // 続きを、次の見出しではなく新しい段落に書けるようにする。
    view.dispatch(tr)
    return void openAfter(view, current.pos)
  } else if (node && back) {
    tr.setSelection(Selection.near(tr.doc.resolve(current.pos + (node.isAtom ? node.nodeSize : 1)), 1))
  }
  view.dispatch(tr)
  if (back) view.focus()
}

export function setFieldValue(view: EditorView, value: string) {
  const current = field.getState(view.state)
  if (!current || !view.state.doc.nodeAt(current.pos)) return
  const tr = view.state.tr.setNodeAttribute(current.pos, current.attr, value)
  const node = tr.doc.nodeAt(current.pos)!
  if (node.isAtom && NodeSelection.isSelectable(node)) tr.setSelection(NodeSelection.create(tr.doc, current.pos))
  view.dispatch(tr)
}

/** ルビや圏点を外して、もとの文字だけにする。 */
export function stripGloss(view: EditorView) {
  const current = field.getState(view.state)
  const node = current && view.state.doc.nodeAt(current.pos)
  const gloss = node?.type.name === 'rawInline' ? glossOf(node.attrs.raw) : null
  if (!current || !node || !gloss) return
  const tr = view.state.tr.setMeta(field, null)
  if (gloss.base) tr.replaceWith(current.pos, current.pos + node.nodeSize, node.type.schema.text(gloss.base, node.marks))
  else tr.delete(current.pos, current.pos + node.nodeSize)
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(current.pos + gloss.base.length))))
  view.focus()
}

/** 選んだ文字に、ルビか圏点を付ける。1つの段落の、文字だけの所でなければ false。 */
export function addGloss(view: EditorView, kind: 'ruby' | 'kenten'): boolean {
  const { from, to, $from, $to } = view.state.selection
  const base = view.state.doc.textBetween(from, to, '\n', '\0')
  const text = base.trim()
  if (!text || /[\n\0]/.test(base) || !$from.sameParent($to) || $from.parent.type.spec.code) return false
  const at = from + base.indexOf(text)
  const raw = writeGloss({ base: text, reading: kind === 'ruby' ? '' : null })
  const node = view.state.schema.node('rawInline', { raw }, undefined, view.state.doc.nodeAt(at)?.marks)
  const tr = view.state.tr.replaceWith(at, at + text.length, node)
  if (kind === 'kenten') tr.setSelection(Selection.near(tr.doc.resolve(at + 1)))
  view.dispatch(tr)
  if (kind === 'ruby') editField(view, at, 'raw')
  else view.focus()
  return true
}
