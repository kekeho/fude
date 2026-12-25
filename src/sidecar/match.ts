import { parseAttrs } from '../qmd/attrs'
import type { Json } from '../qmd/parse'
import { eachBlock } from '../editor/ids'
import type { Anchor, Quote } from './types'

/** ブロックの文字だけの形。数式や引用は原稿での書き方で入れる。 */
export function plain(json: Json): string {
  switch (json.type) {
    case 'text':
      return json.text ?? ''
    case 'mathInline':
      return `$${json.attrs!.tex}$`
    case 'mathBlock':
      return String(json.attrs!.tex)
    case 'cite':
    case 'rawInline':
      return String(json.attrs!.raw)
    case 'hardBreak':
      return '\n'
    case 'pseudocode':
    case 'rawBlock':
    case 'frontmatter':
      return String(json.attrs!.text)
  }
  const inline = json.content?.some((c) => ['text', 'mathInline', 'cite', 'rawInline', 'hardBreak'].includes(c.type))
  return (json.content ?? []).map(plain).join(inline ? '' : '\n')
}

export function labelOf(json: Json): string | null {
  const a = json.attrs ?? {}
  if (typeof a.attrs === 'string' && a.attrs) return parseAttrs(a.attrs).id
  // 表のラベルは、説明の行 `: 説明 {#tbl-name}` に付く。
  if (json.type === 'rawBlock') return /^:\s.*\{#(tbl-[^\s}]+)[^{}]*\}\s*$/m.exec(String(a.text))?.[1] ?? null
  const text = json.type === 'pseudocode' ? String(a.text) : json.type === 'codeBlock' ? plain(json) : ''
  return /^#\|\s*label:\s*(\S+)/m.exec(text)?.[1] ?? null
}

const count = (s: string) => {
  const t = s.replace(/\s+/g, '')
  const out = new Map<string, number>()
  if (t.length === 1) out.set(t, 1)
  for (let i = 0; i + 1 < t.length; i++) out.set(t.slice(i, i + 2), (out.get(t.slice(i, i + 2)) ?? 0) + 1)
  return out
}
/** 段落どうしを総当たりで比べるので、数えたものをしばらく覚えておく。 */
const counted = new Map<string, { of: Map<string, number>; size: number }>()
const bigrams = (s: string) => {
  let hit = counted.get(s)
  if (!hit) {
    const of = count(s)
    hit = { of, size: [...of.values()].reduce((a, b) => a + b, 0) }
    if (counted.size >= 1500) counted.clear()
    counted.set(s, hit)
  }
  return hit
}

/** 0〜1。段落の分割や結合にも耐えるように、片方がもう片方に含まれる度合いも見る。 */
export function similarity(a: string, b: string): number {
  let { of: x, size: nx } = bigrams(a)
  let { of: y, size: ny } = bigrams(b)
  if (!nx || !ny) return a.trim() === b.trim() ? 1 : 0
  if (x.size > y.size) [x, y] = [y, x]
  let shared = 0
  for (const [k, n] of x) shared += Math.min(n, y.get(k) ?? 0)
  const dice = (2 * shared) / (nx + ny)
  const least = Math.min(nx, ny)
  return least >= 12 ? Math.max(dice, 0.85 * (shared / least)) : dice
}

const THRESHOLD = 0.5

/** 何番目の段落かを、文書の頭を 0、終わりを 1 として表す。 */
export const placeAt = (index: number, count: number) => Math.round((index / Math.max(1, count - 1)) * 1e5) / 1e5

/**
 * 前に付けた段落IDを、読み直した原稿の段落に付け直す。
 * ラベル、本文の一致、本文の似かたの順に探す。見つからなかったIDを返す。
 */
export function reattach(doc: Json, anchors: Record<string, Anchor>): string[] {
  const blocks: { json: Json; text: string; label: string | null; at: number }[] = []
  eachBlock(doc, (json) => blocks.push({ json, text: plain(json), label: labelOf(json), at: 0 }))
  blocks.forEach((b, i) => (b.at = placeAt(i, blocks.length)))

  const free = new Set(blocks)
  const rest = new Map(Object.entries(anchors))
  const assign = (id: string, b: (typeof blocks)[number]) => {
    b.json.attrs!.bid = id
    free.delete(b)
    rest.delete(id)
  }

  for (const [id, a] of [...rest]) {
    if (!a.label) continue
    // 同じラベルが2つあるときは、同じ文のもの、近いものの順に選ぶ。
    const [hit] = [...free].filter((b) => b.label === a.label && b.json.type === a.type).sort((x, y) => Number(y.text === a.text) - Number(x.text === a.text) || Math.abs(x.at - a.at) - Math.abs(y.at - a.at))
    if (hit) assign(id, hit)
  }
  // 同じ文の段落がいくつもあるときは、数が合えば並び順で、合わなければ近いものから決める。
  const alike = Map.groupBy(rest, ([, a]) => `${a.type}\n${a.text}`)
  for (const group of alike.values()) {
    const [, { type, text }] = group[0]
    const same = [...free].filter((b) => b.json.type === type && b.text === text)
    const near = group.flatMap(([id, a]) => same.map((b) => ({ id, b, far: Math.abs(b.at - a.at) }))).sort((p, q) => p.far - q.far)
    const ordered = group.sort(([, a], [, b]) => a.at - b.at).map(([id], i) => ({ id, b: same[i] }))
    for (const { id, b } of same.length === group.length ? ordered : near) if (rest.has(id) && free.has(b)) assign(id, b)
  }
  const pairs = [...rest].flatMap(([id, a]) =>
    [...free]
      .filter((b) => b.json.type === a.type)
      .map((b) => ({ id, b, score: similarity(a.text, b.text), near: 1 - Math.abs(b.at - a.at) }))
      .filter((p) => p.score >= THRESHOLD),
  )
  pairs.sort((p, q) => q.score + 0.1 * q.near - (p.score + 0.1 * p.near))
  for (const { id, b } of pairs) if (rest.has(id) && free.has(b)) assign(id, b)
  return [...rest.keys()]
}

const CONTEXT = 24

export const quoteAt = (text: string, from: number, to: number): Quote => ({
  exact: text.slice(from, to),
  prefix: text.slice(Math.max(0, from - CONTEXT), from),
  suffix: text.slice(to, to + CONTEXT),
})

const commonTail = (a: string, b: string) => {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
const commonHead = (a: string, b: string) => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/** 引用の場所を探す。文が少し変わっていても、前後の文脈から見つける。 */
export function findQuote(text: string, q: Quote): { from: number; to: number } | null {
  if (!q.exact) return null
  let best: { from: number; to: number; score: number } | null = null
  for (let i = text.indexOf(q.exact); i >= 0; i = text.indexOf(q.exact, i + 1)) {
    const to = i + q.exact.length
    const score = commonTail(text.slice(0, i), q.prefix) + commonHead(text.slice(to), q.suffix)
    if (!best || score > best.score) best = { from: i, to, score }
  }
  if (best) return { from: best.from, to: best.to }

  // 引用の中が書き換わった。前後の文脈が残っていれば、その間を取る。
  const head = q.prefix.slice(-10)
  const tail = q.suffix.slice(0, 10)
  const from = head.length >= 4 ? text.indexOf(head) + head.length : q.prefix ? -1 : 0
  if (from < head.length && head) return null
  const to = tail.length >= 4 ? text.indexOf(tail, Math.max(0, from)) : q.suffix ? -1 : text.length
  if (from < 0 || to <= from || to - from > q.exact.length * 3 + 20) return null
  return similarity(text.slice(from, to), q.exact) > 0.3 ? { from, to } : null
}
