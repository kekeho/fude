/** 節を、章をまたいで移すときの下ごしらえ。 */
import { Fragment, type Node } from '@tiptap/pm/model'
import { buildOutline } from './editor/outline'
import { relativePath, resolvePath } from './qmd/paths'

/** 見出しの下のまとまり。`rest` なら、章の終わりまで。章の頭からは切り出せない。 */
export function sliceAt(doc: Node, bid: string, rest = false): { from: number; to: number; level: number } | null {
  const items = buildOutline(doc)
  const item = items.find((i) => i.bid === bid && i.kind === 'heading')
  if (!item || !items.some((i) => i.pos < item.pos)) return null
  return { from: item.pos, to: rest ? doc.content.size : item.end, level: item.level }
}

/**
 * 移した先で読める形にする。画像の場所を、移した先の章から見た形に直す。
 * `top` なら、1つ目の見出しを章の題にして、その下の見出しも同じだけ上げる。
 */
export function moved(content: Fragment, from: string, to: string, top = false): Fragment {
  const first = content.firstChild
  const own = first?.type.name === 'heading' ? (first.attrs.level as number) : 1
  let inside = top
  const src = (href: string) => {
    const file = from === to || /^[a-z]+:/i.test(href) ? null : resolvePath(from, href)
    return file ? relativePath(to, file) : href
  }
  const fix = (node: Node): Node => {
    if (node.type.name === 'figure') return node.type.create({ ...node.attrs, src: src(node.attrs.src) }, node.content, node.marks)
    if (node.type.name === 'rawInline') return node.type.create({ ...node.attrs, raw: (node.attrs.raw as string).replace(/^(!\[[^\]]*\]\()([^)\s]+)/, (_: string, head: string, href: string) => head + src(href)) }, undefined, node.marks)
    return node.isLeaf || !node.childCount ? node : node.copy(Fragment.fromArray(node.children.map(fix)))
  }
  const out: Node[] = []
  content.forEach((node, _, i) => {
    let n = fix(node)
    if (n.type.name === 'heading') {
      const level = n.attrs.level as number
      if (i && level <= own) inside = false
      if (inside && own > 1) n = n.type.create({ ...n.attrs, level: i ? Math.max(2, level - own + 1) : 1 }, n.content, n.marks)
    }
    out.push(n)
  })
  return Fragment.fromArray(out)
}

/** まとまりの中の、段落IDのすべて。 */
/** ID を除いて比べた、段落の中身。 */
const bare = (node: Node) => JSON.stringify(node.toJSON(), (key, value) => (key === 'bid' ? undefined : value))
/** `doc` の中で、`content` と同じ段落が続いている所。なければ null。 */
export function findRun(doc: Node, content: Fragment): { from: number; to: number } | null {
  const want = Array.from({ length: content.childCount }, (_, i) => bare(content.child(i)))
  const have = doc.children.map(bare)
  const at = want.length ? have.findIndex((_, i) => want.every((x, k) => have[i + k] === x)) : -1
  if (at < 0) return null
  let from = 0
  for (let i = 0; i < at; i++) from += doc.child(i).nodeSize
  return { from, to: from + content.size }
}
export function bidsOf(content: Fragment): Set<string> {
  const ids = new Set<string>()
  content.descendants((n) => void (n.attrs.bid && ids.add(n.attrs.bid as string)))
  return ids
}
