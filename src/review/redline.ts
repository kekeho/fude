/**
 * 編集者から戻ってきた Word の赤入れを、いまの原稿への提案とメモにする。
 * 原稿は変えない。場所の分からない変更も捨てず、メモに残す。
 */
import type { Node } from '@tiptap/pm/model'
import { flatten, type Flat } from '../editor/flatten'
import { newId } from '../editor/ids'
import { t } from '../i18n'
import { frontOf, marksIn, said, type Mark } from '../intake'
import { fromAozora } from '../qmd/ruby'
import { inlineToQmd } from '../qmd/serialize'
import { quoteAt, similarity } from '../sidecar/match'
import type { Finding, Place } from '../sidecar/types'

interface Edit {
  /** 直す前の段落の、何文字目か。 */
  at: number
  del: string
  /** 足す文。原稿の書き方のまま。 */
  ins: string
  who: string
  /** 直前にある、変わっていない文の長さ。 */
  room: number
}
interface Chunk {
  old: string
  fresh: string
  edits: Edit[]
  comments: { from: number; to: number; body: string }[]
}
interface Target {
  path: string
  doc: Node
  node: Node
  flat: Flat
  /** 照らし合わせるための文。文字の数は `flat.text` と同じ。 */
  text: string
}
export interface Redline {
  findings: { path: string; finding: Finding }[]
  notes: { path: string; place: Place; body: string }[]
  /** いまの原稿に、赤入れのもとの文が見つかったか。別の原稿なら false。 */
  fits: boolean
}

/** Word が替えやすい記号を揃える。文字の数は変えない。 */
const fold = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[\u00a0\n]/g, ' ')

/** 書式の記号を落とす。印で切った切れ端なので、対になっていないことがある。 */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const loose = (markdown: string) =>
  fromAozora(markdown).replace(/\\([!-/:-@[-`{-~\n])|\[([^\]]*)\]\([^)\s]*\)|\*+|~~|`+|<((?:https?|mailto):[^>\s]*)>|<\/?[a-z][a-z0-9]*(?:\s[^>]*)?>|&(amp|lt|gt|quot|nbsp);/g, (_, escaped = '', link = '', url = '', entity = '') => escaped + link + url + (entity && ENTITIES[entity]))
/** 表の中から来た HTML のタグは、原稿に持ち込まない。 */
const untagged = (markdown: string) => markdown.replace(/(?<!\\)<\/?[a-z][a-z0-9]*(?:\s[^>]*)?>/g, '').replace(/&(amp|lt|gt|quot|nbsp);/g, (_, e: string) => (e === 'lt' || e === 'gt' ? `\\${ENTITIES[e]}` : ENTITIES[e]))
/** 段落の頭の印と、書き出したときに付いた番号（「第1章」「1.2」「図 1.1:」など）。 */
const LEAD = /^(?:\s*(?:#+\s+(?:(?:第\s*\d+\s*章|(?:Chapter|Appendix|付録)\s*[\dA-Z]+|[\dA-Z]+(?:\.\d+)+|\d+\.?)(?:\s*[—:：.])?\s+)?|(?:[-*+]|\d+[.)]|>)\s+))+|^\s*(?:図|表|Figure|Table)\s*[\dA-Z]+(?:\.\d+)*\s*[:：]\s*/
const EDGE = /\n[ \t]*\n\s*|\s*<\/?(?:p|t[drh]|table|figure|figcaption|li)\b[^>]*>\s*|\n(?=[ \t]*(?:[-*+]|\d+[.)])[ \t])/

const GRAM = 4
const GAP = /^[ \u00a0]+$/
const changed = (m?: Mark) => m?.kind === 'insertion' || m?.kind === 'deletion'
/**
 * Pandoc は、変更の端の空白を印の外に出す（「quick 」→「fast 」が `[quick]{.deletion} [fast]{.insertion} ` になる）。
 * そのまま読むと空白が二重になるので、1つに戻す。
 */
function respace(marks: Mark[]): Mark[] {
  const list = marks.map((m) => ({ ...m }))
  for (let i = 0; i < list.length; i++) {
    if (!changed(list[i])) continue
    const before = list[i - 1]
    // 変更のあいだに挟まった空白は、後ろにも空白があるか、段落が終わっていれば、余分に出たもの。
    while (list[i + 1]?.kind === 'keep' && GAP.test(list[i + 1].text) && changed(list[i + 2]) && list[i + 2].kind !== list[i].kind && /^[ \u00a0\n]/.test(!list[i + 3] ? '\n' : list[i + 3].kind === 'keep' ? list[i + 3].text : '')) list.splice(i + 1, 1)
    let j = i
    while (changed(list[j + 1])) j++
    const after = list[j + 1]
    if (list.slice(i, j + 1).every((m) => m.kind === 'insertion') && after?.kind === 'keep' && /^[ \u00a0]/.test(after.text) && (!before || (before.kind === 'keep' && /\s$/.test(before.text)))) {
      list[j].text += after.text[0]
      after.text = after.text.slice(1)
    }
    i = j
  }
  return list
}

/** 段落ごとに分ける。 */
function chunksOf(marks: Mark[]): Chunk[] {
  const out: Chunk[] = []
  let now: Chunk
  let edit: Edit | null
  const open = new Map<string, { chunk: Chunk; at: number; mark: Mark }>()
  const next = () => {
    now = { old: '', fresh: '', edits: [], comments: [] }
    edit = null
    out.push(now)
  }
  next()
  for (const m of marks) {
    if (m.kind === 'start') open.set(m.id, { chunk: now!, at: now!.old.length, mark: m })
    else if (m.kind === 'end') {
      const c = open.get(m.id)
      open.delete(m.id)
      // 何段落にもわたるコメントは、初めの段落に付ける。
      c?.chunk.comments.push({ from: c.at, to: c.chunk === now! ? now!.old.length : c.chunk.old.length, body: said(c.mark.who, m.text || c.mark.text) })
    } else
      m.text.split(EDGE).forEach((part, i) => {
        if (i) next()
        const first = !now.old && !now.fresh
        const text = loose(first ? part.replace(LEAD, '') : part).replace(/\n+$/, '')
        if (!text) return
        if (m.kind === 'keep') {
          now.old += text
          now.fresh += text
          edit = null
          return
        }
        if (!edit) now.edits.push((edit = { at: now.old.length, del: '', ins: '', who: m.who, room: now.old.length - Math.max(0, ...now.edits.map((e) => e.at + e.del.length)) }))
        if (m.kind === 'deletion') {
          edit.del += text
          now.old += text
        } else {
          edit.ins += untagged(fromAozora(first ? part.replace(LEAD, '') : part)).replace(/\n+$/, '')
          now.fresh += text
        }
      })
  }
  return out
}

const alike = (a: string, b: string, step: 1 | -1) => {
  let n = 0
  while (n < 24 && n < a.length && n < b.length && a.at(step > 0 ? n : -1 - n) === b.at(step > 0 ? n : -1 - n)) n++
  return n
}
/** 直す前の段落の `at` から `size` 文字が、いまの段落のどこにあるか。 */
function spot(now: string, old: string, at: number, size: number): number | null {
  const exact = old.slice(at, at + size)
  const [before, after] = [old.slice(0, at), old.slice(at + size)]
  let best: { i: number; head: number; tail: number; score: number } | null = null
  for (let i = now.indexOf(exact); i >= 0; i = i < now.length ? now.indexOf(exact, i + 1) : -1) {
    const [head, tail] = [alike(now.slice(0, i), before, -1), alike(now.slice(i + size), after, 1)]
    const score = head + tail - Math.abs(i - at) / 1e4
    if (!best || score > best.score) best = { i, head, tail, score }
  }
  if (!best) return null
  // 似た言い回しの別の文に付けないよう、前後が両方とも合うか、片側が長く合うものだけを信じる。
  const near = best.head >= Math.min(3, before.length) && best.tail >= Math.min(3, after.length)
  // 段落の端までまるごと合っていれば、短くてもよい。
  const { i, head, tail } = best
  const whole = (head >= 6 && head === before.length && head === i) || (tail >= 6 && tail === after.length && i + size + tail === now.length)
  return near || whole || Math.max(head, tail) >= 10 ? i : null
}

/** 足すだけの変更は、すぐ隣の数文字ごと置き換える形にする。書式の境目はまたがない。 */
function beside({ doc, flat }: Target, at: number, room: number): { from: number; to: number } | null {
  const plain = (i: number) => (flat.end[i] - flat.start[i] === 1 ? doc.nodeAt(flat.start[i]) : null)
  const walk = (step: 1 | -1, limit: number) => {
    let i = step > 0 ? at : at - 1
    const home = i >= 0 && i < flat.text.length ? plain(i) : null
    if (!home) return null
    let n = 0
    for (; n < limit && i >= 0 && i < flat.text.length && plain(i) === home; i += step, n++) {
      if (n && /\s/.test(flat.text[i]) && /\S/.test(flat.text[i - step])) break
      if (n >= 4 && /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef\u3000-\u303f]/.test(flat.text[i])) break
    }
    return { home, n }
  }
  const back = walk(-1, Math.min(24, room))
  const ahead = walk(1, 24)
  const pick = back?.n && (!back.home.marks.length || !ahead?.n || ahead.home.marks.length) ? back : ahead?.n ? ahead : null
  return pick && (pick === back ? { from: at - pick.n, to: at } : { from: at, to: at + pick.n })
}

export function redline(text: string, chapters: { path: string; doc: Node }[]): Redline | null {
  const front = frontOf(text)
  const marks = marksIn([front.title, front.subtitle, front.abstract, front.rest].filter(Boolean).join('\n\n'))
  if (!marks.some((m) => m.kind !== 'keep')) return null
  const targets: Target[] = chapters.flatMap(({ path, doc }) => {
    const list: Target[] = []
    doc.descendants((node, pos) => {
      if (!node.attrs.bid || !(node.isTextblock || node.isLeaf) || node.type.name === 'frontmatter') return
      const flat = flatten(node, pos)
      list.push({ path, doc, node, flat, text: fold(flat.text) })
    })
    return list
  })
  const same = Map.groupBy(targets, (x) => x.text.trim())
  const order = new Map(targets.map((x, i) => [x, i]))
  let last = 0
  const near = (list: Target[]) => list.reduce((a, b) => (Math.abs(order.get(b)! - last) < Math.abs(order.get(a)! - last) ? b : a))
  // 長い本で、全部の段落と1つずつ比べると何十秒もかかる。文字の並びの索引で、候補を先に絞る。
  const grams = (s: string) => new Set(Array.from({ length: Math.max(1, s.length - GRAM + 1) }, (_, i) => s.slice(i, i + GRAM)))
  let index: Map<string, Target[]> | null = null
  const likely = (want: string): Target[] => {
    if (!index) {
      index = new Map()
      for (const x of targets)
        for (const g of grams(x.text.trim())) {
          const list = index.get(g)
          if (list) list.push(x)
          else index.set(g, [x])
        }
    }
    const count = new Map<Target, number>()
    // どこにでも出てくる並びは、手がかりにならない。
    const lists = [...grams(want)].map((g) => index!.get(g) ?? [])
    const rare = lists.filter((l) => l.length <= 200)
    for (const list of rare.length ? rare : lists) for (const x of list) count.set(x, (count.get(x) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([x]) => x)
  }
  const find = ({ old, fresh }: Chunk, marked: boolean): Target | null => {
    const want = fold(old).trim()
    const exact = same.get(want) ?? (marked ? same.get(fold(fresh).trim()) : undefined)
    if (exact) return near(exact)
    if (!marked || !want) return null
    // 参照の番号などは、書き出したときに変わる。似ている段落から選ぶ。
    const scored = likely(want).map((x) => ({ x, score: similarity(x.text, want) })).filter((s) => s.score >= 0.5)
    const top = Math.max(...scored.map((s) => s.score))
    return scored.length ? near(scored.filter((s) => s.score >= top - 0.01).map((s) => s.x)) : null
  }

  const findings: Redline['findings'] = []
  const notes: Redline['notes'] = []
  let [hits, total] = [0, 0]
  let before: Target | null = null
  const home = (x: Target | null) => ({ path: (x ?? targets[0]).path, place: { block: (x ?? targets[0]).node.attrs.bid as string, quote: null } as Place })
  for (const chunk of chunksOf(respace(marks))) {
    const marked = chunk.edits.length + chunk.comments.length > 0
    if (!marked && !chunk.old.trim()) continue
    const hit = find(chunk, marked)
    if (hit) {
      before = hit
      last = order.get(hit)!
    }
    if (!marked || !targets.length) continue
    total++
    if (hit || (!chunk.old.trim() && before)) hits++
    const old = fold(chunk.old)
    // もう反映してある。
    const done = !!hit && hit.text.includes(fold(chunk.fresh).trim()) && !hit.text.includes(old.trim())
    const at = hit ?? before
    for (const e of chunk.edits) {
      if (done) continue
      const i = hit?.node.isTextblock ? spot(hit.text, old, e.at, e.del.length) : null
      // 語を消したら、両側に残る空白も1つにする。
      const gap = i !== null && hit && e.del && !e.ins && /^\s?$/.test(hit.text.slice(Math.max(0, i - 1), i)) && hit.text[i + e.del.length] === ' ' ? 1 : 0
      const range = i === null || !hit ? null : e.del ? { from: i, to: i + e.del.length + gap } : beside(hit, i, e.room)
      if (range && hit) {
        const quote = quoteAt(hit.flat.text, range.from, range.to)
        const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(e.del ? '' : quote.exact)!
        const kept = lead + (core && inlineToQmd([{ type: 'text', text: core }])) + trail
        const suggestion = !e.del && i === range.from ? e.ins + kept : kept + e.ins
        findings.push({ path: hit.path, finding: { id: newId(), by: 'word', block: hit.node.attrs.bid, quote, category: e.who || 'Word', message: '', suggestion } })
        continue
      }
      const [del, ins] = [e.del.trim(), e.ins.trim()]
      if (!del && !ins) continue
      // 場所が分からないときは、どの文のことかも書いておく。
      const from = Math.max(0, e.at - 12)
      const line = hit?.node.isTextblock ? '' : chunk.old.slice(from, from + 40).trim()
      const body = del && ins ? t('変更: 「{a}」→「{b}」', { a: del, b: ins }) : ins ? t('追加: 「{x}」', { x: ins }) : t('削除: 「{x}」', { x: del })
      const where = line && line !== del ? t('（もとの文: 「{x}」）', { x: line }) : ''
      notes.push({ ...home(at), body: said(e.who, body + where) })
    }
    for (const c of chunk.comments) {
      // 1点に付いたコメントは、その手前の文に付ける。
      const [from, to] = c.to > c.from ? [c.from, c.to] : [Math.max(0, c.from - 12), c.from]
      const i = hit && to > from ? spot(hit.text, old, from, to - from) : null
      const { path, place } = home(at)
      notes.push({ path, place: i === null || !hit ? place : { ...place, quote: quoteAt(hit.flat.text, i, i + to - from) }, body: c.body })
    }
  }
  return total && targets.length ? { findings, notes, fits: hits * 2 >= total } : null
}
