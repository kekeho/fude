import { DRAFT_KINDS } from '../qmd/drafts'
import { parseAttrs } from '../qmd/attrs'
import { parse, type Json } from '../qmd/parse'
import { findAlike, traces, type Trace } from './track'
import { similarity } from '../sidecar/match'
import { t } from '../i18n'

/** 段落ごとの違い。 */
export interface Change {
  kind: 'changed' | 'new' | 'gone' | 'moved'
  type: string
  /** 前と後の原文。ないほうは空。 */
  before: string
  after: string
  /** 入っている節の題と、その中で何番目か。 */
  section: string
  nth: number
}

type Leaf = Trace & { section: string; nth: number }

/** 囲みは中の段落に分ける。囲みそのものは、始まりの行（種類とラベル）だけを見る。 */
function leaves(qmd: string): Leaf[] {
  let section = ''
  let nth = 0
  return traces(qmd).map((t) => {
    if (t.type === 'heading') {
      section = t.text
      nth = 0
    } else if (t.type !== 'div') nth++
    return { ...t, src: t.type === 'div' ? t.src.split('\n', 1)[0] : t.src, section, nth }
  })
}

/** 同じ原文どうしを、並び順を崩さずに対にする（最長共通部分列）。 */
function same(a: Leaf[], b: Leaf[]): [number, number][] {
  let start = 0
  while (start < a.length && start < b.length && a[start].src === b[start].src) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end].src === b[b.length - 1 - end].src) end++
  const n = a.length - start - end
  const m = b.length - start - end
  const table = new Uint16Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => i * (m + 1) + j
  const eq = (i: number, j: number) => a[start + i].src === b[start + j].src
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[at(i, j)] = eq(i, j) ? table[at(i + 1, j + 1)] + 1 : Math.max(table[at(i + 1, j)], table[at(i, j + 1)])
  const out: [number, number][] = Array.from({ length: start }, (_, i) => [i, i])
  for (let i = 0, j = 0; i < n && j < m; )
    if (eq(i, j)) out.push([start + i++, start + j++])
    else if (table[at(i + 1, j)] >= table[at(i, j + 1)]) i++
    else j++
  for (let k = end; k > 0; k--) out.push([a.length - k, b.length - k])
  return out
}

/** 執筆メモの囲みを抜いた原文と、抜いた数。 */
export function withoutDrafts(qmd: string): { qmd: string; count: number } {
  if (!/^\s*:::+.*\b(plan|memo|todo)\b/m.test(qmd)) return { qmd, count: 0 }
  const { doc, lines, range } = parse(qmd)
  const drop = new Set<number>()
  let count = 0
  const walk = (nodes: Json[]) => {
    for (const n of nodes) {
      if (n.type !== 'div') continue
      const { classes } = parseAttrs(n.attrs!.attrs as string)
      const r = range.get(n)
      if (!r || !DRAFT_KINDS.some((k) => classes.includes(k))) walk(n.content ?? [])
      else {
        count++
        for (let i = r[0]; i < r[1]; i++) drop.add(i)
      }
    }
  }
  walk(doc.content ?? [])
  return { qmd: lines.filter((_, i) => !drop.has(i)).join('\n'), count }
}

/** 執筆メモを原稿から外した変化は、段落の変化と分けて数える。 */
export function compareChapter(before: string, after: string): { changes: Change[]; lifted: number } {
  const old = withoutDrafts(before)
  if (!old.count || withoutDrafts(after).count) return { changes: compare(before, after), lifted: 0 }
  return { changes: compare(old.qmd, after), lifted: old.count }
}

/** 原稿の前と後を段落ごとに比べる。後の並び順で返し、消えた段落は、もとあった所に挟む。 */
export function compare(before: string, after: string): Change[] {
  if (before === after) return []
  const [a, b] = [leaves(before), leaves(after)]
  const partner = new Map<number, number>()
  const taken = new Set<number>()
  const pair = (i: number, j: number) => (partner.set(j, i), taken.add(i))
  for (const [i, j] of same(a, b)) pair(i, j)
  const moved = new Set<number>()
  // 残りは、原文が同じなら動いた段落、似ていれば直した段落とみなす。
  b.forEach((t, j) => {
    if (partner.has(j) || t.type === 'div') return
    const i = a.findIndex((x, i) => !taken.has(i) && x.type === t.type && x.src === t.src)
    if (i >= 0) (pair(i, j), moved.add(j))
  })
  // 直した段落は、たいてい元と同じ順に並ぶ。前の段落の相手の次がはっきり似ていれば、総当たりをしない。
  b.forEach((t, j) => {
    if (partner.has(j) || t.type === 'div' || t.text.length < 12) return
    const i = j ? (partner.get(j - 1) ?? -2) + 1 : 0
    if (i >= 0 && a[i] && !taken.has(i) && a[i].type === t.type && a[i].label === t.label && similarity(a[i].text, t.text) >= 0.8) pair(i, j)
  })
  b.forEach((t, j) => {
    if (partner.has(j)) return
    const free = a.filter((_, i) => !taken.has(i))
    const hit = findAlike(t, free) as Leaf | null
    if (hit) pair(a.indexOf(hit), j)
  })

  const out: Change[] = []
  const gone = a.map((t, i) => ({ t, i })).filter(({ t, i }) => !taken.has(i) && t.type !== 'div')
  const inverse = new Map([...partner].map(([j, i]) => [i, j]))
  /** 消えた段落は、前で隣にあった段落の後ろに挟む。 */
  const after_ = (i: number) => {
    for (let k = i - 1; k >= 0; k--) if (inverse.has(k)) return inverse.get(k)!
    return -1
  }
  const slots = Map.groupBy(gone, ({ i }) => after_(i))
  const push = (j: number) => slots.get(j)?.forEach(({ t }) => out.push({ kind: 'gone', type: t.type, before: t.src, after: '', section: t.section, nth: t.nth }))
  push(-1)
  b.forEach((t, j) => {
    const from = partner.get(j)
    if (from === undefined) {
      if (t.type !== 'div') out.push({ kind: 'new', type: t.type, before: '', after: t.src, section: t.section, nth: t.nth })
    } else if (a[from].src !== t.src || moved.has(j)) out.push({ kind: moved.has(j) ? 'moved' : 'changed', type: t.type, before: a[from].src, after: t.src, section: t.section, nth: t.nth })
    push(j)
  })
  return out
}

/** 何段落変わって、何字増えたか。 */
export const weigh = (changes: Change[]) => ({
  count: changes.length,
  chars: changes.reduce((n, c) => n + (c.kind === 'moved' ? 0 : [...c.after].length - [...c.before].length), 0),
})

interface Meta {
  notes?: { id: string }[]
  evidence?: { id: string }[]
  findings?: { id: string }[]
  edges?: { id: string }[]
  cards?: { id: string }[]
  groups?: { id: string }[]
}
const read = (text: string | null): Meta => {
  try {
    return text ? (JSON.parse(text) as Meta) : {}
  } catch {
    return {}
  }
}

/** メモなどのファイルの前と後で、足したり直したり消したりしたものの数。 */
export function compareMeta(before: string | null, after: string | null) {
  const [a, b] = [read(before), read(after)]
  const count = (key: keyof Meta) => {
    const old = new Map((a[key] ?? []).map((x) => [x.id, JSON.stringify(x)]))
    const now = new Map((b[key] ?? []).map((x) => [x.id, JSON.stringify(x)]))
    return [...now].filter(([id, x]) => old.get(id) !== x).length + [...old.keys()].filter((id) => !now.has(id)).length
  }
  return { notes: count('notes'), evidence: count('evidence'), findings: count('findings'), edges: count('edges'), cards: count('cards'), groups: count('groups') }
}

/** 一言を書かなかったときの文。変わった章と節の名から作る。 */
export function describe(all: { title: string; changes: Change[]; lifted?: number }[], meta: boolean): string {
  const list = (names: string[]) => names.slice(0, 2).join(t('、'))
  const chapters = all.filter((c) => c.changes.length || !c.lifted)
  if (!chapters.length) return all.length ? t('執筆メモを原稿から移動') : meta ? t('メモを編集') : ''
  if (chapters.length > 1) {
    const names = chapters.map((c) => c.title)
    return names.length > 2 ? t('{names}ほか{n}章を編集', { names: list(names), n: names.length - 2 }) : t('{title}を編集', { title: list(names) })
  }
  const [{ title, changes }] = chapters
  const sections = [...new Set(changes.map((c) => c.section).filter((s) => s && s !== title))]
  if (!sections.length) return t('{title}を編集', { title })
  return `${title}: ${sections.length > 2 ? t('{names}ほか{n}節', { names: list(sections), n: sections.length - 2 }) : list(sections)}`
}
