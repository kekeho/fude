import { Fragment, type Node } from '@tiptap/pm/model'
import { newId } from '../editor/ids'
import type { DraftKind, Note } from '../sidecar/types'
import { isGuide } from '../editor/outline'
import { parseAttrs } from './attrs'
import { openQmd } from './open'
import { innerQmd, type Source } from './serialize'

export const DRAFT_KINDS: DraftKind[] = ['plan', 'memo', 'todo']

/** 原稿に書かれた執筆メモ。`::: memo` と `::: {.memo}` のどちらの書き方もある。 */
export function draftKind(node: Node): DraftKind | null {
  if (node.type.name !== 'div') return null
  const { classes } = parseAttrs(node.attrs.attrs)
  return DRAFT_KINDS.find((k) => classes.includes(k)) ?? null
}

export interface Draft {
  kind: DraftKind
  /** 結ぶ相手。章の設計は章の題、ほかはすぐ前の見出しか段落。なければ、すぐ後ろ。 */
  block: string
  body: string
}

export function countDrafts(doc: Node, only?: DraftKind): number {
  let count = 0
  doc.descendants((n) => {
    if (n.type.name !== 'div') return false
    const kind = draftKind(n)
    if (!kind) return true
    if (!only || kind === only) count++
    return false
  })
  return count
}

/** 執筆メモを抜いた文書と、抜いたメモ。結ぶ相手がないメモは、原稿に残す。 */
export function liftDrafts(doc: Node, source: Source): { doc: Node; drafts: Draft[] } {
  const drafts: Draft[] = []
  const walk = (parent: Node): Node => {
    const children: Node[] = []
    parent.forEach((n) => children.push(n))
    // ほかの周への案内は、題の付け足しとみなして結ぶ相手にしない。
    const anchors = children.map((n) => (draftKind(n) || isGuide(n) || n.type.name === 'frontmatter' ? null : (n.attrs.bid as string)))
    const title = parent === doc ? children.findIndex((n) => n.type.name === 'heading') : -1
    const kept: Node[] = []
    children.forEach((n, i) => {
      const kind = draftKind(n)
      const near = () => anchors.slice(0, i).findLast((x) => x) ?? anchors.slice(i + 1).find((x) => x)
      const block = kind && (kind === 'plan' && title >= 0 && title < i ? anchors[title] : near())
      if (kind && block) drafts.push({ kind, block, body: innerQmd(n, source) })
      else kept.push(n.type.name === 'div' && !kind ? walk(n) : n)
    })
    return kept.length === children.length && kept.every((n, i) => n === children[i]) ? parent : parent.copy(Fragment.from(kept))
  }
  return { doc: walk(doc), drafts }
}

/** 種類のあるメモを、`::: memo` などの囲みにして、結んだ所のすぐ後ろへ戻す。`liftDrafts` の逆。 */
export function lowerDrafts(doc: Node, source: Source, notes: Note[]): { doc: Node; lowered: string[] } {
  const lowered: string[] = []
  const { schema } = doc.type
  const box = (note: Note): Node => {
    const inner: Node[] = []
    openQmd(schema, note.body).doc.forEach((n) => void inner.push(n))
    const div = schema.node('div', { attrs: note.kind, bid: newId() }, inner)
    // 中身は書いたときのまま書き出す。
    source.blocks.set(div.attrs.bid, { node: div, src: `::: ${note.kind}\n${note.body}\n:::` })
    lowered.push(note.id)
    return div
  }
  const walk = (parent: Node): Node => {
    const kept: Node[] = []
    let waiting: Note[] = []
    const flush = () => {
      kept.push(...waiting.map(box))
      waiting = []
    }
    let heads = 0
    parent.forEach((n) => {
      // 章の題のすぐ下の案内は、題と一緒にしておく。
      if (!isGuide(n) || heads !== 1) flush()
      if (n.type.name === 'heading') heads++
      kept.push(n.type.name === 'div' ? walk(n) : n)
      waiting.push(...notes.filter((x) => x.kind && !x.done && x.block === n.attrs.bid))
    })
    flush()
    return kept.length === parent.childCount && kept.every((n, i) => n === parent.child(i)) ? parent : parent.copy(Fragment.from(kept))
  }
  return { doc: walk(doc), lowered }
}
