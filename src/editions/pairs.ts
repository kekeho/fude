/**
 * 言語版どうしの、段落の対応。
 *
 * 対応は、訳の側のメタデータに「訳したときの原文」として持つ（`Sidecar.pairs`）。いまの原文と比べれば、訳したあとで原文が変わったと分かる。
 * 記録のない段落（ほかの道具で訳した原稿など）は、見出しの段、数式、文献、長さを手がかりに、並び順のまま組にする。
 */
import type { Node } from '@tiptap/pm/model'
import { isComment } from '../qmd/attrs'
import { draftKind } from '../qmd/drafts'
import type { Json } from '../qmd/parse'
import { labelOf, placeAt, plain, similarity } from '../sidecar/match'
import type { Anchor } from '../sidecar/types'
import { markOf, UNTRANSLATED } from './marks'

/** 訳す単位。囲みや箇条書きは、まるごと1つ。 */
export interface Unit {
  bid: string
  node: Node
  /** 文書の中の位置。 */
  pos: number
  type: string
  text: string
  label: string | null
  at: number
  /** すぐ後ろの目印（`marks.ts`）。 */
  mark: string | null
}

const texts = new WeakMap<Node, { text: string; label: string | null }>()
const wordsOf = (node: Node) => {
  let hit = texts.get(node)
  if (!hit) {
    const json = node.toJSON() as Json
    texts.set(node, (hit = { text: plain(json), label: labelOf(json) }))
  }
  return hit
}

const lists = new WeakMap<Node, Unit[]>()
/** 中に何も書いていなければ、まだないものとして扱う種類。 */
const BLANK = new Set(['paragraph', 'mathBlock', 'blockquote', 'bulletList', 'orderedList'])
/** 訳す段落。文書の設定、本に出ないコメント、執筆メモ、空の段落は数えない。 */
export function unitsOf(doc: Node): Unit[] {
  const kept = lists.get(doc)
  if (kept) return kept
  const out: Unit[] = []
  doc.forEach((node, pos) => {
    const type = node.type.name
    if (type === 'rawBlock' && isComment(node.attrs.text)) {
      const mark = markOf(node.attrs.text)
      if (mark && out.length) out.at(-1)!.mark = mark
      return
    }
    if (type === 'frontmatter' || draftKind(node)) return
    const words = wordsOf(node)
    if (!words.text.trim() && BLANK.has(type)) return
    out.push({ bid: node.attrs.bid, node, pos, type, ...words, at: 0, mark: null })
  })
  out.forEach((u, i) => (u.at = placeAt(i, out.length)))
  lists.set(doc, out)
  return out
}
export const anchorOf = (u: Unit): Anchor => {
  const anchor: Anchor = { type: u.type, text: u.text, label: u.label, at: u.at }
  known.set(anchor, u.bid)
  return anchor
}

/** 数式、文献、コードを除いた、訳す言葉があるか。区切り線や式だけの段落は、そのまま写せばよい。 */
export function hasWords({ type, text }: Pick<Unit, 'type' | 'text'>): boolean {
  if (type === 'horizontalRule') return false
  if (type === 'mathBlock') return /\\(?:text|mbox|textrm|textbf|textit)\s*\{[^{}]*\p{L}/u.test(text)
  // コードは、注釈や文字列に英数字でない文字があるときだけ。
  if (type === 'codeBlock') return /[^\x00-\x7f]/.test(text)
  return /\p{L}/u.test(text.replace(/\$[^$]*\$|\[[^\]]*@[^\]]*\]|@[\w:.-]+|\\\w+|`[^`]*`/g, ' '))
}

/** 句読点と空白の違いは、変わったことに数えない。数式と文献の中は、記号1つでも数える。 */
const bare = (s: string) => s.replace(/\$[^$]*\$|\[[^\]]*@[^\]]*\]|[\s、。，．・：；]+|[,.:;](?=\s|$)/gu, (m) => (/^[$[]/.test(m) ? m : ''))
export const sameText = (a: string, b: string) => a === b || bare(a) === bare(b)

// ───── 記録から、いまの原文の段落を探す ─────

/** 手がかりが指す段落のID。原稿を開いているあいだは変わらないので、覚えておく。 */
const known = new WeakMap<Anchor, string>()
const last = (a: Anchor) => a.now ?? a.text
/** 保存する前に、いまの原文の形と場所を手がかりに書き足す。開き直しても、同じ段落を見つけられるように。 */
export function keptAnchor(a: Anchor, units: Map<string, Unit>): Anchor {
  const u = units.get(known.get(a) ?? '')
  if (!u) return a
  Object.assign(a, { type: u.type, label: u.label, at: u.at })
  if (u.text === a.text) delete a.now
  else a.now = u.text
  return a
}

function resolve(anchors: Anchor[], units: Unit[]): Map<Anchor, Unit | null> {
  const byId = new Map(units.map((u) => [u.bid, u]))
  const out = new Map<Anchor, Unit | null>()
  /** 見つけた段落の文が変わっていて、訳したときのままの文がほかにあれば、そちらを取る。段落を書き直して、元の文を別の所に戻したときなど。 */
  const prefer = () => {
    const changed = [...out].filter(([a, u]) => u?.text !== a.text && hasWords(a))
    if (!changed.length) return out
    const used = new Set([...out].flatMap(([a, u]) => (u?.text === a.text ? [u.bid] : [])))
    for (const [a] of changed) {
      const same = units.filter((x) => !used.has(x.bid) && x.type === a.type && x.text === a.text).sort((x, y) => Math.abs(x.at - a.at) - Math.abs(y.at - a.at))[0]
      if (!same) continue
      used.add(same.bid)
      out.set(a, same)
      known.set(a, same.bid)
    }
    return out
  }
  const taken = new Set<string>()
  const rest: Anchor[] = []
  for (const a of anchors) {
    const hit = byId.get(known.get(a) ?? '')
    if (hit) (out.set(a, hit), taken.add(hit.bid))
    else rest.push(a)
  }
  if (!rest.length) return prefer()
  const assign = (group: Anchor[], u: Unit) => {
    taken.add(u.bid)
    for (const a of group) (out.set(a, u), known.set(a, u.bid))
  }
  // 1つの原文を2つの段落に分けて訳したものは、同じ手がかりを持つ。
  const groups = [...Map.groupBy(rest, (a) => JSON.stringify([a.type, last(a), a.label, a.at])).values()]
  let left = groups
  const pass = (find: (a: Anchor) => Unit | undefined) =>
    (left = left.filter((g) => {
      const u = find(g[0])
      if (u) assign(g, u)
      return !u
    }))
  const free = () => units.filter((u) => !taken.has(u.bid))
  pass((a) => (a.label ? units.find((u) => u.label === a.label && u.type === a.type) : undefined))
  const nearest = (a: Anchor, list: Unit[]) => list.sort((x, y) => Math.abs(x.at - a.at) - Math.abs(y.at - a.at))[0] as Unit | undefined
  // 同じ文がいくつもあるときは、数が合えば並び順で決める。
  for (const same of Map.groupBy(left, ([a]) => `${a.type}\n${last(a)}`).values()) {
    const hits = free().filter((u) => u.type === same[0][0].type && u.text === last(same[0][0]))
    if (hits.length === same.length) same.toSorted((x, y) => x[0].at - y[0].at).forEach((g, i) => assign(g, hits[i]))
  }
  left = left.filter((g) => !out.has(g[0]))
  pass((a) => nearest(a, free().filter((u) => u.type === a.type && u.text === last(a))))
  // ほかの訳と同じ原文を指すもの。
  pass((a) => nearest(a, units.filter((u) => u.type === a.type && u.text === last(a))))
  const close = left
    .flatMap((g) => free().filter((u) => u.type === g[0].type && hasWords(u)).map((u) => ({ g, u, score: similarity(last(g[0]), u.text) + 0.1 * (1 - Math.abs(u.at - g[0].at)) })))
    .filter((x) => x.score >= 0.55)
    .sort((x, y) => y.score - x.score)
  for (const { g, u } of close) if (!out.has(g[0]) && !taken.has(u.bid)) assign(g, u)
  for (const g of left) for (const a of g) if (!out.has(a)) out.set(a, null)
  return prefer()
}

/** 手がかりの指す段落。 */
export const unitFor = (a: Anchor, units: Unit[]): Unit | null => resolve([a], units).get(a) ?? null

// ───── 記録のない段落を、並び順のまま組にする ─────

/** 言語によらない長さ。和文や中文の1字は、欧文の2字あまりにあたる。 */
const long = (text: string) => [...text].reduce((n, c) => n + (c > '\u2e7f' ? 2.1 : 1), 0)
interface Traits {
  size: number
  /** 漢字や仮名の文か。 */
  east: boolean
  /** 訳しても変わらない印。式、文献、数、和文の中の欧文の語、欧文の略語。 */
  of: Set<string>
  /** 上に加えて、欧文の語のすべて。 */
  all: Set<string>
}
/** 段落ごとの長さと印。総当たりで比べるので、1度だけ数える。 */
const traits = new WeakMap<Unit, Traits>()
const traitOf = (u: Unit): Traits => {
  let hit = traits.get(u)
  if (!hit) {
    const size = long(u.text)
    const east = size > u.text.length * 1.25
    const [of, all] = [new Set<string>(), new Set<string>()]
    for (const x of u.text.match(/\$[^$]+\$|@[\w:.-]*\w|\d+(?:\.\d+)?|[A-Za-z][A-Za-z-]+/g) ?? []) {
      const word = /^[A-Za-z]/.test(x)
      const key = word ? x.toLowerCase() : x.replace(/\s+/g, '')
      all.add(key)
      if (!word || east || /[A-Z].*[A-Z]/.test(x)) of.add(key)
    }
    traits.set(u, (hit = { size, east, of, all }))
  }
  return hit
}
/** 隣り合う2つをまとめたもの。同じ組を、相手を変えて何度も比べる。 */
const both = new WeakMap<Unit, { next: Unit; traits: Traits }>()
const traitsOf = (list: Unit[]): Traits => {
  if (list.length === 1) return traitOf(list[0])
  const kept = both.get(list[0])
  if (list.length === 2 && kept?.next === list[1]) return kept.traits
  const each = list.map(traitOf)
  const traits = { size: each.reduce((n, x) => n + x.size, each.length - 1), east: each.some((x) => x.east), of: new Set(each.flatMap((x) => [...x.of])), all: new Set(each.flatMap((x) => [...x.all])) }
  if (list.length === 2) both.set(list[0], { next: list[1], traits })
  return traits
}
const PROSE = new Set(['paragraph', 'bulletList', 'orderedList', 'blockquote'])
const NEVER = 99
/** 段落を1つ、組にせずに飛ばす手間。 */
const SKIP = 0.8
/** 組にする無理の大きさ。0 がいちばん自然。 */
function strain(s: Unit[], t: Unit[]): number {
  const [a, b] = [s[0], t[0]]
  let cost = 0
  if (s.length + t.length > 2 && ![...s, ...t].every((u) => u.type === 'paragraph')) return NEVER
  if (a.type !== b.type) {
    if (!PROSE.has(a.type) || !PROSE.has(b.type)) return NEVER
    cost += 1.2
  }
  if (a.type === 'heading' && a.node.attrs.level !== b.node.attrs.level) cost += 1.5
  if (a.label && b.label) cost += a.label === b.label ? -3 : 3
  const [x, y] = [traitsOf(s), traitsOf(t)]
  const off = Math.abs(Math.log((y.size + 12) / (x.size + 12)))
  cost += Math.min(3.5, off * (a.type === 'heading' ? 0.6 : 2.2))
  // 欧文と和文では、和文の中の欧文の語が、欧文の側にあるかを見る。
  const [p, q] = y.east && !x.east ? [y.of, x.all] : [x.of, y.all]
  // 印がすべて合っても、組にしないほうがましなら、数えるまでもない。ほとんどの組は、ここで決まる。
  if (cost - Math.min(1, p.size * 0.35) > SKIP * (s.length + t.length)) return NEVER
  if (p.size) {
    let same = 0
    for (const w of p) if (q.has(w)) same++
    const share = same / p.size
    cost += (1 - share) * Math.min(1.2, p.size * 0.4) - share * Math.min(1, p.size * 0.35)
  }
  return cost
}
/** 2つの原文を1つの訳とみなすのは、慎重に。誤ると、訳していない段落が隠れてしまう。 */
const MOVES = [[1, 1, 0], [1, 2, 0.5], [2, 1, 1]] as const
/** `s` と `t` を、並び順を守って組にする。 */
function align(s: Unit[], t: Unit[]): { s: Unit[]; t: Unit[] }[] {
  const [n, m] = [s.length, t.length]
  if (!n || !m) return []
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity))
  const from: (readonly [number, number] | null)[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null))
  best[0][0] = 0
  // 長さの違いすぎる所までは調べない。
  const band = Math.max(40, Math.abs(n - m) + 30)
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      const now = best[i][j]
      if (now === Infinity || Math.abs(i - (j * n) / m) > band) continue
      const go = (di: number, dj: number, cost: number) => {
        if (i + di <= n && j + dj <= m && now + cost < best[i + di][j + dj]) ((best[i + di][j + dj] = now + cost), (from[i + di][j + dj] = [di, dj]))
      }
      go(1, 0, SKIP)
      go(0, 1, SKIP)
      for (const [di, dj, more] of MOVES) if (i + di <= n && j + dj <= m) go(di, dj, strain(s.slice(i, i + di), t.slice(j, j + dj)) + more)
    }
  const out: { s: Unit[]; t: Unit[] }[] = []
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const [di, dj] = from[i][j]!
    if (di && dj) out.unshift({ s: s.slice(i - di, i), t: t.slice(j - dj, j) })
    i -= di
    j -= dj
  }
  return out
}

// ───── 対応 ─────

export interface Pairing {
  sources: Unit[]
  targets: Unit[]
  /** 訳の段落 → 原文の段落。 */
  back: Map<string, string[]>
  /** 原文の段落 → 訳の段落。 */
  forth: Map<string, string[]>
  /** 訳したあとで原文が変わった段落と、訳したときの原文。分からなければ null。 */
  stale: Map<string, string | null>
  /** 原文のまま、まだ訳していない段落。 */
  copied: Set<string>
  /** 原文が消えた段落。 */
  gone: Set<string>
  /** 訳のない原文。 */
  missing: Unit[]
  /** 原文のない訳。 */
  extra: Unit[]
  /** 記録がなく、並びから組にした段落。 */
  guessed: Set<string>
}

export interface Records {
  pairs?: Record<string, Anchor[]>
  skipped?: Anchor[]
}

/** `digests` は、原文の段落の要約。目印のある原稿でだけ使う。 */
export function pair(source: Node, target: Node, records: Records, digests: (u: Unit) => string[] = () => []): Pairing {
  const [sources, targets] = [unitsOf(source), unitsOf(target)]
  const out: Pairing = { sources, targets, back: new Map(), forth: new Map(), stale: new Map(), copied: new Set(), gone: new Set(), missing: [], extra: [], guessed: new Set() }
  const link = (t: string, list: Unit[]) => {
    out.back.set(t, list.map((u) => u.bid))
    for (const u of list) out.forth.set(u.bid, [...(out.forth.get(u.bid) ?? []), t])
  }
  const marked = targets.some((t) => t.mark)
  const byMark = new Map<string, Unit>()
  if (marked) for (const s of sources) for (const d of digests(s)) if (!byMark.has(d)) byMark.set(d, s)

  // 記録のあるもの。まだ何も書いていない段落も、書くつもりの場所として数える。
  const { pairs = {}, skipped = [] } = records
  const here = new Set<string>()
  target.forEach((n) => void here.add(n.attrs.bid))
  const mine = Object.entries(pairs).filter(([bid]) => here.has(bid))
  const found = resolve([...mine.flatMap(([, list]) => list), ...skipped], sources)
  const unit = new Map(targets.map((t) => [t.bid, t]))
  const fixed = new Set<string>()
  for (const [bid, list] of mine) {
    const hits = list.flatMap((a) => found.get(a) ?? [])
    const t = unit.get(bid)
    if (list.length && !hits.length) {
      // 記録の指す原文がない。ほかの道具が訳し直したものなら、目印から分かる。
      if (t?.mark && byMark.has(t.mark)) continue
      if (t) (fixed.add(bid), out.gone.add(bid), out.back.set(bid, []))
      continue
    }
    fixed.add(bid)
    link(bid, [...new Set(hits)])
    if (!t || (t.mark && hits.some((u) => byMark.get(t.mark!) === u))) continue
    const old = list.filter((a) => !sameText(a.text, found.get(a)?.text ?? ''))
    if (old.length) out.stale.set(bid, list.map((a) => a.text).join('\n'))
  }
  const passed = new Set(skipped.flatMap((a) => found.get(a)?.bid ?? []))

  // 目印のあるもの。
  for (const t of targets) {
    const s = !fixed.has(t.bid) && t.mark ? byMark.get(t.mark) : undefined
    if (s) (fixed.add(t.bid), link(t.bid, [s]), out.guessed.add(t.bid))
  }

  // 残りは、決まった組のあいだで、並び順のまま組にする。
  const order = new Map(sources.map((s, i) => [s.bid, i]))
  const spare = (from: number, to: number) => sources.slice(from, to).filter((s) => !out.forth.has(s.bid) && !passed.has(s.bid))
  const rails = steady(targets.flatMap((t, j) => (fixed.has(t.bid) && out.back.get(t.bid)?.length ? [{ i: order.get(out.back.get(t.bid)![0])!, j }] : [])))
  let [i0, j0] = [0, 0]
  for (const { i, j } of [...rails, { i: sources.length, j: targets.length }]) {
    const free = targets.slice(j0, j).filter((t) => !fixed.has(t.bid))
    for (const { s, t } of align(spare(i0, i), free))
      for (const x of t) {
        link(x.bid, s)
        out.guessed.add(x.bid)
        if (x.mark === UNTRANSLATED) out.copied.add(x.bid)
        else if (x.mark && marked) out.stale.set(x.bid, null)
      }
    ;[i0, j0] = [i + 1, j + 1]
  }

  // 1つの訳を2つに分けたときは、後ろ半分も同じ原文の訳。足したほうが長さの釣り合うときだけ、そう見る。
  targets.forEach((t, j) => {
    const prev = targets[j - 1]
    const list = prev && out.back.get(prev.bid)
    if (out.back.has(t.bid) || !list?.length || t.type !== 'paragraph' || prev.type !== 'paragraph' || out.gone.has(prev.bid)) return
    const next = sources[Math.max(...list.map((b) => order.get(b)!)) + 1]
    if (next && !out.forth.has(next.bid) && !passed.has(next.bid) && next.type === t.type) return
    const want = long(list.map((b) => sources[order.get(b)!].text).join(' '))
    const off = (n: number) => Math.abs(Math.log((n + 12) / (want + 12)))
    if (off(long(prev.text) + long(t.text)) < off(long(prev.text))) (link(t.bid, list.map((b) => sources[order.get(b)!])), out.guessed.add(t.bid))
  })

  // 訳さずに写したままのもの。確かめたもの（記録のあるもの）は、そのままでよい。
  const text = new Map(sources.map((s) => [s.bid, s.text]))
  for (const t of targets) if (out.guessed.has(t.bid) && hasWords(t) && t.text === out.back.get(t.bid)!.map((b) => text.get(b)).join('\n')) out.copied.add(t.bid)
  for (const bid of out.copied) out.stale.delete(bid)
  out.missing = sources.filter((s) => !out.forth.has(s.bid) && !passed.has(s.bid))
  out.extra = targets.filter((t) => !out.back.has(t.bid))
  return out
}

/** 並びの入れ替わっていない組だけを残す（いちばん長い増える列）。 */
function steady(list: { i: number; j: number }[]): { i: number; j: number }[] {
  const tails: number[] = []
  const prev: number[] = []
  list.forEach(({ i }, k) => {
    let lo = 0
    while (lo < tails.length && list[tails[lo]].i < i) lo++
    prev[k] = lo ? tails[lo - 1] : -1
    tails[lo] = k
  })
  const out: { i: number; j: number }[] = []
  for (let k = tails.at(-1) ?? -1; k >= 0; k = prev[k]) out.unshift(list[k])
  return out
}

/** 残っている仕事の数。 */
export interface Left {
  /** 訳のない段落と、原文のままの段落。 */
  missing: number
  /** 原文が変わった段落と、原文が消えた段落。 */
  stale: number
  /** 原文の段落の数。 */
  all: number
}
export const leftOf = (p: Pairing): Left => ({ missing: p.missing.length + p.copied.size, stale: p.stale.size + p.gone.size, all: p.sources.length })
