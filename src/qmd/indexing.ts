import type { Node } from '@tiptap/pm/model'
import { eachText, findIn } from '../editor/find'

/** 索引に載せる語。`\index{よみ@語}`。読みがなければ、語をそのまま並べる。 */
export interface IndexEntry {
  yomi: string
  term: string
}

const SPECIAL = /(["!@|])/g
const quote = (s: string) => s.replace(SPECIAL, '"$1')
const unquote = (s: string) => s.replace(/"(.)/g, '$1')

/** `!` で分けた下の項目や、`|` のあとのページの書き方があるものは、`term` に書いてあるまま残す。 */
export function readIndex(raw: string): IndexEntry | null {
  const body = /^\\index\{([\s\S]*)\}$/.exec(raw)?.[1]
  if (body === undefined) return null
  if (/(?<!")[!|]/.test(body)) return { yomi: '', term: body }
  const at = /(?<!")@/.exec(body)
  return at ? { yomi: unquote(body.slice(0, at.index)), term: unquote(body.slice(at.index + 1)) } : { yomi: '', term: unquote(body) }
}
export function writeIndex({ yomi, term }: IndexEntry): string {
  const [y, w] = [yomi.trim(), term.trim()]
  return `\\index{${y && y !== w ? `${quote(y)}@` : ''}${quote(w)}}`
}
/** 並べるときの読み。カタカナはひらがなに揃える。 */
export const orderOf = (e: IndexEntry) => (e.yomi || e.term).replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).toLowerCase()

/** 五十音の行。英字と記号は先に置く。 */
export function rowOf(e: IndexEntry): string {
  const c = orderOf(e).normalize('NFD')[0] ?? ''
  if (/[a-z]/.test(c)) return 'A–Z'
  const at = ROWS.findLast(([from]) => c >= from)
  return at && c.charCodeAt(0) <= 0x3093 ? at[1] : '#'
}
/** 行の始まりの字と、見出しにする字。濁点と小さい字も、同じ行に入る。 */
const ROWS = ([[0x3041, 0x3042], [0x304b, 0x304b], [0x3055, 0x3055], [0x305f, 0x305f], [0x306a, 0x306a], [0x306f, 0x306f], [0x307e, 0x307e], [0x3083, 0x3084], [0x3089, 0x3089], [0x308e, 0x308f]] as const).map((r) => r.map((c) => String.fromCharCode(c)) as [string, string])

export interface IndexPlace {
  pos: number
  raw: string
  block: string
}
/** 文書の中の、索引の印。 */
export function indexIn(doc: Node): IndexPlace[] {
  const out: IndexPlace[] = []
  let block = ''
  doc.descendants((node, pos) => {
    if (node.isBlock && node.attrs.bid) block = node.attrs.bid
    if (node.type.name === 'rawInline' && /^\\index\{/.test(node.attrs.raw)) out.push({ pos, raw: node.attrs.raw, block })
  })
  return out
}

/** `term` が本文に最初に出てくる所の、すぐ後ろ。見出しと図の説明には付けない。 */
export function firstPlace(doc: Node, term: string): number | null {
  const skip = new Set<number>()
  eachText(doc, (node, pos) => void (node.type.name === 'paragraph' || skip.add(pos)))
  for (const h of findIn(doc, term)) {
    if (!h.plain) continue
    const $at = doc.resolve(h.from)
    if ($at.parent.type.name === 'paragraph' && !skip.has($at.before())) return h.to
  }
  return null
}
