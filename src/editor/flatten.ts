import type { Node } from '@tiptap/pm/model'
import { quoteAt } from '../sidecar/match'
import type { Quote } from '../sidecar/types'

/** ブロックの文字と、各文字が文書のどこにあるか。数式などは原稿での書き方になり、どの文字も同じ位置を指す。 */
export interface Flat {
  text: string
  /** i 文字目の始まり */
  start: number[]
  /** i 文字目の終わり */
  end: number[]
}

export function leafText(node: Node): string {
  switch (node.type.name) {
    case 'mathInline':
      return `$${node.attrs.tex}$`
    case 'mathBlock':
      return node.attrs.tex
    case 'hardBreak':
      return '\n'
    case 'cite':
    case 'rawInline':
      return node.attrs.raw
    case 'pseudocode':
    case 'rawBlock':
    case 'frontmatter':
      return node.attrs.text
    default:
      return ''
  }
}

/** `pos` はブロックの直前の位置。`leaf` で、文字でないものの書き方を替えられる。 */
export function flatten(node: Node, pos: number, leaf: (node: Node) => string = leafText): Flat {
  const flat: Flat = { text: '', start: [], end: [] }
  const add = (s: string, from: number, to: (i: number) => number, each: (i: number) => number) => {
    for (let i = 0; i < s.length; i++) {
      flat.start.push(each(i) + from)
      flat.end.push(to(i) + from)
    }
    flat.text += s
  }
  if (node.isLeaf) {
    add(leaf(node), pos, () => node.nodeSize, () => 0)
    return flat
  }
  let last: Node | null = null
  node.descendants((child, offset, parent) => {
    const at = pos + 1 + offset
    if (parent?.isTextblock && last && last !== parent && flat.text) add('\n', at, () => 0, () => 0)
    if (child.isText) add(child.text!, at, (i) => i + 1, (i) => i)
    else if (child.isLeaf) add(leaf(child), at, () => child.nodeSize, () => 0)
    if (parent?.isTextblock) last = parent
  })
  return flat
}

export const rangeIn = (flat: Flat, from: number, to: number) =>
  to > from && flat.start[from] !== undefined ? { from: flat.start[from], to: flat.end[to - 1] } : null

export function quoteIn(flat: Flat, from: number, to: number): Quote | null {
  let a = flat.start.findIndex((s, i) => s >= from && flat.end[i] > from)
  if (a < 0) return null
  let b = flat.text.length
  while (b > a && flat.end[b - 1] > to) b--
  while (a < b && /\s/.test(flat.text[a])) a++
  while (b > a && /\s/.test(flat.text[b - 1])) b--
  return b > a ? quoteAt(flat.text, a, b) : null
}

export interface Located {
  node: Node
  pos: number
}

/** 位置を含む、いちばん内側の段落（IDを持つブロック）。 */
export function blockAt(doc: Node, pos: number): Located | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  if ($pos.nodeAfter?.isBlock && $pos.nodeAfter.isLeaf && $pos.nodeAfter.attrs.bid) return { node: $pos.nodeAfter, pos: $pos.pos }
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d)
    if (node.attrs.bid) return { node, pos: $pos.before(d) }
  }
  return $pos.nodeAfter?.attrs.bid ? { node: $pos.nodeAfter, pos: $pos.pos } : null
}

const places = new WeakMap<Node, Map<string, Located>>()
/** IDの段落。文書は書き換えるたびに別のものになるので、文書ごとに索引を1度だけ作る。 */
export function findBlock(doc: Node, bid: string): Located | null {
  let map = places.get(doc)
  if (!map) {
    const made = new Map<string, Located>()
    doc.descendants((node, pos) => {
      const id = node.attrs.bid
      if (id && !made.has(id)) made.set(id, { node, pos })
      return !node.isTextblock
    })
    places.set(doc, (map = made))
  }
  return map.get(bid) ?? null
}
