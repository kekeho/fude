import type { Node } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import type { Desk } from '../desk'
import type { Chapter } from '../project'
import { t } from '../i18n'
import { blockType, isNumbered, isUnnamed, parseAttrs, retype, typeName } from '../qmd/attrs'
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
      const label = node.attrs.bid && labelOf(node.toJSON())
      if (label) defined.set(label, (defined.get(label) ?? 0) + 1)
      const { name } = node.type
      const to = name === 'div' && parseAttrs(node.attrs.attrs).values.to
      const raws: string[] = name === 'cite' ? [node.attrs.raw] : name === 'rawBlock' ? cited(node) : []
      for (const key of [...raws.flatMap((raw) => parseCite(raw).items.map((i) => i.key)), ...(to ? [to] : [])]) {
        const at = used.get(key) ?? new Map<string, number>()
        used.set(key, at.set(path, (at.get(path) ?? 0) + 1))
      }
    })
  return { defined, used }
}

/**
 * 番号の付かない種類に替えて、参照先を失わせた囲みごとの、替えたあとのラベルから元のラベル。
 * 名前が似ているだけの別の囲みに結び直さないよう、推測はせず、替えたことを覚えているものだけを戻す。
 * 取り消してどのラベルに戻っても引けるように、替えたあとのラベルごとに持つ。
 * 章を読み直すと `Chapter` が替わり、覚えも消える。ほかのアプリが、同じラベルの別の囲みに差し替えたかもしれないため。
 */
const parted = new WeakMap<Chapter, Map<string, Map<string, string>>>()
const partedIn = (chapter: Chapter) => {
  if (!parted.has(chapter)) parted.set(chapter, new Map())
  return parted.get(chapter)!
}

/** 囲みの種類を替える。ラベルの接頭辞が替わるときは、本の中の参照も一緒に替え、1回の取り消しで戻せるようにする。 */
export function changeType(desk: Desk, bid: string, key: string) {
  const { path, project } = desk
  const raw: string | undefined = findBlock(desk.state.doc, bid)?.node.attrs.attrs
  const now = raw === undefined ? null : blockType(raw)
  if (raw === undefined || !now) return
  if (now === key) return settle(desk, bid)
  // 同じラベルは、ほかの言語版にもある。替えるのは、この版の中だけ。
  const shelf = [...new Set([path, ...project.editionOf(path).shelf])]
  const { defined, used } = survey(shelf.map((p) => [p, p === path ? desk.state.doc : project.chapter(p).doc]))
  const had = parseAttrs(raw).id

  const memory = partedIn(project.chapter(path))
  // 替えたあとでラベルを書き直していたり、同じラベルの囲みがほかにできていたりしたら、戻さない。
  const kept = had && !isNumbered(now) ? memory.get(bid)?.get(had) : undefined
  const was = kept && !defined.has(kept) ? kept : null
  const from = was ?? had
  // 参照だけが残っているラベルも避ける。付けると、別の囲みを指していた参照が、この囲みを指してしまう。
  const next = retype(raw, key, (l) => l !== was && (defined.has(l) || used.has(l)), (isNumbered(key) && was) || had)
  const label = parseAttrs(next).id
  const places = (from && (defined.get(from) ?? 0) <= 1 && used.get(from)) || new Map<string, number>()
  const follow = !!from && !!label && from !== label && isNumbered(key) && places.size > 0
  if (!isNumbered(key) && from && label && from !== label && places.size) {
    // 参照は、最後にこのラベルだった囲みのもの。
    for (const p of shelf) for (const [other, labels] of partedIn(project.chapter(p))) for (const [now, was] of labels) if (other !== bid && was === from) labels.delete(now)
    memory.set(bid, (memory.get(bid) ?? new Map<string, string>()).set(label, from))
  }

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
  else if (from && from !== label && count && isNumbered(now) && !isNumbered(key)) desk.say(t('「{type}」は参照できないため、{label} への参照（{n}件）の参照先がなくなりました', { type: t(typeName(key)), label: from, n: count }), undo, 15_000)
  else if (TOUCH) desk.say(t('ブロックの種類を「{type}」に変更しました', { type: t(typeName(key)) }), undo, 10_000)

  settle(desk, bid)
}

/** 替え終えた囲みに戻る。名前のないラベルなら、続けて書けるように欄を開く。 */
function settle(desk: Desk, bid: string) {
  const hit = findBlock(desk.state.doc, bid)!
  const { from } = desk.state.selection
  if (isUnnamed(hit.node.attrs.attrs)) editField(desk.view, hit.pos, 'attrs')
  // 見出しの札から替えたときは、カーソルがまだ別の段落にある。
  else if (from <= hit.pos || from >= hit.pos + hit.node.nodeSize) desk.caretIn(bid)
  else desk.focus()
}
