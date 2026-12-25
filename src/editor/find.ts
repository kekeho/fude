import type { Node } from '@tiptap/pm/model'
import { flatten, rangeIn, leafText } from './flatten'
import { glossOf } from '../qmd/ruby'

export interface Hit {
  from: number
  to: number
  /** 文字のままの所。数式や参照の中は、置き換えられない。 */
  plain: boolean
  /** 見つかった段落の文字と、その中の位置。一覧に前後を出すのに使う。 */
  text: string
  at: number
}

/** 大文字と小文字を区別しない。長さが変わる文字は、位置がずれるのでそのままにする。 */
const fold = (s: string) => {
  const low = s.toLowerCase()
  return low.length === s.length ? low : s
}

/** 段落の文字。書き換えていない段落は同じものが渡ってくるので、本全体を探しても待たせない。 */
const texts = new WeakMap<Node, { text: string; low: string }>()
/** ルビや圏点の付いた言葉も、前後の文字とつなげて探せるようにする。 */
const shown = (leaf: Node) => (leaf.type.name === 'rawInline' && glossOf(leaf.attrs.raw)?.base) || leafText(leaf)
export function textOf(node: Node) {
  let known = texts.get(node)
  if (!known) {
    const { text } = flatten(node, 0, shown)
    texts.set(node, (known = { text, low: fold(text) }))
  }
  return known
}

/** 文書の、文字のある段落を順に。 */
export function eachText(doc: Node, f: (node: Node, pos: number) => void) {
  doc.descendants((node, pos) => {
    if (!node.isBlock) return false
    if (!node.isTextblock && !node.isLeaf) return true
    f(node, pos)
    return false
  })
}

/** 文書の中で `query` のある所を、前から順に。 */
export function findIn(doc: Node, query: string): Hit[] {
  const hits: Hit[] = []
  const q = fold(query)
  if (!q) return hits
  eachText(doc, (node, pos) => {
    const { text, low } = textOf(node)
    if (!low.includes(q)) return
    const flat = flatten(node, pos, shown)
    for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) {
      const range = rangeIn(flat, i, i + q.length)!
      const last = hits.at(-1)
      // 1つの数式の中に2つあっても、行き先は同じ。
      if (last?.from === range.from && last.to === range.to) continue
      hits.push({ ...range, plain: fold(doc.textBetween(range.from, range.to, '\n', '\0')) === q, text, at: i })
    }
  })
  return hits
}

const BEFORE = 14
const AFTER = 60
/** 一覧に出す、見つかった所の前後。 */
export function excerpt({ text, at }: Pick<Hit, 'text' | 'at'>, length: number): [string, string, string] {
  const flat = (s: string) => s.replace(/\s+/g, ' ')
  const start = at > BEFORE + 4 ? at - BEFORE : 0
  const end = at + length + AFTER
  return [(start ? '…' : '') + flat(text.slice(start, at)), text.slice(at, at + length), flat(text.slice(at + length, end)) + (end < text.length ? '…' : '')]
}
