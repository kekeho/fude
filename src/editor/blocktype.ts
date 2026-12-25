import type { Node } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import type { Desk } from '../desk'
import { t } from '../i18n'
import { bareName, blockType, isNumbered, isUnnamed, parseAttrs, REF_KINDS, retype, typeName } from '../qmd/attrs'
import { parseCite } from '../qmd/markdown'
import { TOUCH } from '../platform/screen'
import { cited } from '../review/refs'
import { labelOf } from '../sidecar/match'
import { editField } from './field'
import { findBlock } from './flatten'

/** ラベルのある所と、参照している数。 */
function survey(docs: [path: string, doc: Node][]) {
  const defined = new Map<string, number>()
  const used = new Map<string, Map<string, number>>()
  for (const [path, doc] of docs)
    doc.descendants((node) => {
      if (!node.attrs.bid) return
      const label = labelOf(node.toJSON())
      if (label) defined.set(label, (defined.get(label) ?? 0) + 1)
      const to = node.type.name === 'div' && parseAttrs(node.attrs.attrs).values.to
      for (const key of [...cited(node).flatMap((raw) => parseCite(raw).items.map((i) => i.key)), ...(to ? [to] : [])]) {
        const at = used.get(key) ?? new Map<string, number>()
        used.set(key, at.set(path, (at.get(path) ?? 0) + 1))
      }
    })
  return { defined, used }
}

/** 囲みの種類を替える。ラベルの接頭辞が替わるときは、本の中の参照も一緒に替え、1回の取り消しで戻せるようにする。 */
export function changeType(desk: Desk, bid: string, key: string) {
  const { path, project } = desk
  const raw: string | undefined = findBlock(desk.state.doc, bid)?.node.attrs.attrs
  const now = raw === undefined ? null : blockType(raw)
  if (raw === undefined || !now || now === key) return
  // 同じラベルは、ほかの言語版にもある。替えるのは、この版の中だけ。
  const shelf = [...new Set([path, ...project.editionOf(path).shelf])]
  const { defined, used } = survey(shelf.map((p) => [p, p === path ? desk.state.doc : project.chapter(p).doc]))
  const next = retype(raw, key, (label) => defined.has(label))
  const [had, label] = [parseAttrs(raw).id, parseAttrs(next).id]

  // 証明などにしていたあいだに参照先を失った参照は、番号の付く種類に替えたときに結び直す。
  const name = had && !isNumbered(now) ? bareName(had) : null
  const lost = name ? Object.keys(REF_KINDS).map((prefix) => `${prefix}-${name}`).find((k) => !defined.has(k) && used.has(k)) : undefined
  const from = lost ?? had
  const places = (from && (defined.get(from) ?? 0) <= 1 && used.get(from)) || new Map<string, number>()
  const follow = !!from && !!label && from !== label && isNumbered(key) && places.size > 0

  const paths = [...new Set([path, ...(follow ? places.keys() : [])])]
  // 章をまたぐときは、片方の章だけが戻らないように、章ごとの取り消しには入れず、まとめて戻す。
  const across = paths.length > 1
  const start = (state: EditorState, p: string) => {
    const hit = p === path ? findBlock(state.doc, bid) : null
    const tr = hit ? state.tr.setNodeAttribute(hit.pos, 'attrs', next) : state.tr
    return across ? tr.setMeta('addToHistory', false) : tr
  }
  const done = follow ? desk.rename(from, label, paths, start) : desk.amend(paths, start)

  const intact = () => done.every((d) => project.chapters.get(d.path)?.doc.eq(d.after))
  const before = desk.crossing
  const back = () => {
    if (!intact()) return desk.say(t('そのあとで編集した章があるため、元に戻せませんでした。'))
    desk.unamend(done)
    if (across) desk.crossing = before
  }
  if (across) desk.crossing = { intact: () => intact() && paths.includes(desk.path), undo: back }

  const count = [...places.values()].reduce((a, b) => a + b, 0)
  const undo = { name: t('取り消す'), run: back }
  if (follow) desk.say(t('{from} への参照を {to} に変更しました', { from, to: label }), undo, 15_000)
  else if (from && count && isNumbered(now) && !isNumbered(key)) desk.say(t('「{type}」は参照できないため、{label} への参照（{n}件）の参照先がなくなりました', { type: t(typeName(key)), label: from, n: count }), undo, 15_000)
  else if (TOUCH) desk.say(t('ブロックの種類を「{type}」に変更しました', { type: t(typeName(key)) }), undo, 10_000)

  const hit = findBlock(desk.state.doc, bid)!
  const { from: caret } = desk.state.selection
  if (isUnnamed(next)) editField(desk.view, hit.pos, 'attrs')
  // 見出しの札から替えたときは、カーソルがまだ別の段落にある。
  else if (caret <= hit.pos || caret >= hit.pos + hit.node.nodeSize) desk.caretIn(bid)
  else desk.focus()
}
