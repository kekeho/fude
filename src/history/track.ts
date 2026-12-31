import type { Version } from '../platform/backend'
import { eachBlock } from '../editor/ids'
import { parse, type Json } from '../qmd/parse'
import { labelOf, placeAt, plain, similarity } from '../sidecar/match'

/** 追っている段落の、ある版での姿。 */
export interface Trace {
  /** 原文（Markdown）。 */
  src: string
  type: string
  text: string
  label: string | null
  at: number
}

/** 段落の過去の表現。`from` に現れて、`to` までそのままだった。 */
export interface Wording {
  src: string
  text: string
  /** この表現になった版。 */
  from: Version
  /** この表現のままだった、最後の版。 */
  to: Version
  /** この次の版で、似ていないほど大きく書き換えた。 */
  far?: boolean
  /** 思考のキャンバスの着想カードから引き継いだ履歴。 */
  origin?: boolean
}

/** 似ているといえる下限。これより違えば、別の段落とみなしてたどるのをやめる。 */
const ALIKE = 0.4

export function traces(qmd: string): Trace[] {
  const { doc, lines, range } = parse(qmd)
  const all: Json[] = []
  eachBlock(doc, (json) => all.push(json))
  return all.flatMap((json, i) => {
    const r = range.get(json)
    if (!r || json.type === 'frontmatter') return []
    return [{ src: lines.slice(r[0], r[1]).join('\n'), type: json.type, text: plain(json), label: labelOf(json), at: placeAt(i, all.length) }]
  })
}

/** 1つ前の版の中で、同じ段落だったものを探す。 */
export function findAlike(now: Trace, older: Trace[]): Trace | null {
  const same = now.label && older.find((t) => t.label === now.label && t.type === now.type)
  if (same) return same
  let best: Trace | null = null
  let top = 0
  for (const t of older) {
    if (t.type !== now.type) continue
    const score = similarity(now.text, t.text)
    const total = score + 0.1 * (1 - Math.abs(t.at - now.at))
    if (score >= ALIKE && total > top) [best, top] = [t, total]
  }
  return best
}

/**
 * 似た段落がないとき、書き換える前の姿を場所から決める。
 * 同じ見出しの下で、後の版だけにある段落と、前の版だけにある段落を順に対にする。
 */
export function samePlace(now: Trace, newer: Trace[], older: Trace[]): Trace | null {
  const under = (all: Trace[]) => {
    let head = ''
    return all.map((t) => (t.type === 'heading' ? { t, head: (head = t.label ?? t.text) } : { t, head }))
  }
  const [a, b] = [under(older), under(newer)]
  const me = b.filter((x) => x.t.src === now.src && x.t.type === now.type).sort((x, y) => Math.abs(x.t.at - now.at) - Math.abs(y.t.at - now.at))[0]
  if (!me || now.type === 'heading') return null
  const only = (mine: typeof a, others: Trace[]) => mine.filter((x) => x.head === me.head && x.t.type === now.type && !findAlike(x.t, others)).map((x) => x.t)
  return only(a, newer)[only(b, older).indexOf(me.t)] ?? null
}

/**
 * 段落の言い回しの移り変わりを、新しいものから並べる。`versions` は新しい順。
 * 段落の原文がそのまま入っている版は、読み解かずに済ませる。変わった版だけを読む。
 * 版が多いと時間がかかるので、1版ごとに手を離せるようにしてある。
 */
export function* walk(now: Trace, versions: Version[], out: Wording[]): Generator<void> {
  let current = now
  let newer: string | null = null
  for (const v of versions) {
    const text = v.text.replace(/\r\n?/g, '\n')
    const kept = `\n${text}\n`.includes(`\n${current.src}\n`)
    let found: Trace | null = current
    let far = false
    if (!kept) {
      const older = traces(text)
      found = findAlike(current, older)
      if (!found && newer !== null) far = !!(found = samePlace(current, traces(newer), older))
    }
    if (!found) return
    const last = out.at(-1)
    if (last && last.src === found.src) last.from = v
    else out.push({ src: found.src, text: found.text, from: v, to: v, ...(far && { far }) })
    current = found
    newer = text
    yield
  }
}

export function wordings(now: Trace, versions: Version[]): Wording[] {
  const out: Wording[] = []
  for (const _ of walk(now, versions, out));
  return out
}
