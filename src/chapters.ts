/** 章の並びを変える。`_quarto.yml` の章の行だけを動かし、ほかの行や注釈には触らない。 */
import { isMap, isScalar, isSeq, parse, parseDocument, type YAMLSeq } from 'yaml'

export type Where = 'before' | 'after'

/** 章の1行。`seq` は、その行が入っている並び。 */
interface Line {
  path: string
  /** 行の頭から、改行の後ろまで。 */
  from: number
  to: number
  indent: string
  seq: YAMLSeq
}

/** 動かせなかった。`empty` は、部や付録に章が1つも残らなくなるとき。 */
export class Unmovable extends Error {
  constructor(readonly reason: 'empty' | 'other' = 'other') {
    super(reason)
  }
}

const read = { quarto: '', lines: [] as Line[] }
/** 画面を描くたびに訊かれるので、同じ設定なら読み直さない。 */
function lines(quarto: string): readonly Line[] {
  if (read.quarto !== quarto) Object.assign(read, { quarto, lines: readLines(quarto) })
  return read.lines
}
function readLines(quarto: string): Line[] {
  const doc = parseDocument(quarto)
  const book = !doc.errors.length && isMap(doc.contents) ? doc.get('book') : null
  if (!isMap(book)) return []
  const out: Line[] = []
  const walk = (seq: unknown) => {
    if (!isSeq(seq) || seq.flow) return
    for (const item of seq.items) {
      if (isMap(item)) (walk(item.get('chapters')), walk(item.get('contents')))
      if (!isScalar(item) || typeof item.value !== 'string') continue
      const [start, end] = item.range!
      const from = quarto.lastIndexOf('\n', start - 1) + 1
      const stop = quarto.indexOf('\n', end)
      const indent = /^([ \t]*)-[ \t]+$/.exec(quarto.slice(from, start))?.[1]
      if (indent !== undefined) out.push({ path: item.value, from, to: stop < 0 ? quarto.length : stop + 1, indent, seq })
    }
  }
  walk(book.get('chapters'))
  walk(book.get('appendices'))
  return out
}

const eol = (quarto: string) => (quarto.includes('\r\n') ? '\r\n' : '\n')
const listed = (quarto: string) => lines(quarto).map((l) => l.path)
export { listed as listedChapters }
/** 章の並びのほかは、何も変わっていないことを確かめる。 */
function checked(before: string, after: string, want: string[]): string {
  const rest = (text: string) => {
    const y = (parse(text) ?? {}) as { book?: Record<string, unknown> }
    const { chapters: _, appendices: __, ...book } = y.book ?? {}
    return JSON.stringify({ ...y, book })
  }
  if (rest(before) !== rest(after) || JSON.stringify(listed(after)) !== JSON.stringify(want)) throw new Unmovable()
  return after
}

/** 章の並びを、fude で変えられるか。1行に1つずつ書いてあるときだけ。 */
export const canArrange = (quarto: string | null): boolean => {
  try {
    return !!quarto && lines(quarto).length > 0
  } catch {
    return false
  }
}
export const isListed = (quarto: string | null, path: string) => canArrange(quarto) && listed(quarto!).includes(path)

/** `at` の前か後ろに、章を1行足す。 */
export function insertChapter(quarto: string, path: string, at: string, where: Where): string {
  const all = lines(quarto)
  const i = all.findIndex((l) => l.path === at)
  if (i < 0 || all.some((l) => l.path === path)) throw new Unmovable()
  // 本の最初のページは、いつも先頭に置く。
  if (where === 'before' && /^index\./.test(at)) throw new Unmovable()
  const line = `${all[i].indent}- ${/^[\w./-]+$/.test(path) ? path : JSON.stringify(path)}`
  const pos = where === 'before' ? all[i].from : all[i].to
  const open = where === 'after' && pos === quarto.length && !quarto.endsWith('\n')
  const text = open ? `${eol(quarto)}${line}` : `${line}${eol(quarto)}`
  const want = all.map((l) => l.path)
  want.splice(where === 'before' ? i : i + 1, 0, path)
  return checked(quarto, quarto.slice(0, pos) + text + quarto.slice(pos), want)
}

/** 本のいちばん後ろに章を足す。付録があれば付録の後ろ、なければ、どの部にも入れずに本文の後ろに置く。 */
export function appendChapter(quarto: string, path: string): string {
  const all = lines(quarto)
  const doc = parseDocument(quarto)
  const book = doc.get('book')
  const own = isMap(book) ? [book.get('appendices'), book.get('chapters')].find((x) => isSeq(x) && !x.flow && x.items.length) : null
  const first = isSeq(own) ? (own.items[0] as { range?: [number, number, number] }).range : null
  if (!all.length || !first || all.some((l) => l.path === path)) throw new Unmovable()
  const indent = /^([ \t]*)-[ \t]+$/.exec(quarto.slice(quarto.lastIndexOf('\n', first[0] - 1) + 1, first[0]))?.[1]
  if (indent === undefined) throw new Unmovable()
  const at = all.at(-1)!.to
  const open = at === quarto.length && !quarto.endsWith('\n')
  return checked(quarto, `${quarto.slice(0, at)}${open ? eol(quarto) : ''}${indent}- ${path}${eol(quarto)}${quarto.slice(at)}`, [...all.map((l) => l.path), path])
}

/** 章を目次から外す。原稿のファイルは残る。部や付録が空になるときは外さない。 */
export function removeChapter(quarto: string, path: string): string {
  const all = lines(quarto)
  const line = all.find((l) => l.path === path)
  if (!line || /^index\./.test(path)) throw new Unmovable()
  if (line.seq.items.length < 2) throw new Unmovable('empty')
  return checked(quarto, quarto.slice(0, line.from) + quarto.slice(line.to), all.filter((l) => l !== line).map((l) => l.path))
}

/** 章を `at` の前か後ろへ動かす。行の後ろに書いた注釈も、一緒に動く。 */
export function moveChapter(quarto: string, path: string, at: string, where: Where): string {
  const all = lines(quarto)
  const line = all.find((l) => l.path === path)
  if (!line || path === at) throw new Unmovable()
  const note = quarto.slice(line.from, line.to).replace(/\r?\n$/, '').slice(line.indent.length)
  const without = removeChapter(quarto, path)
  const added = insertChapter(without, path, at, where)
  const now = lines(added).find((l) => l.path === path)!
  const own = added.slice(now.from, now.to)
  return added.slice(0, now.from) + own.replace(/^([ \t]*)-.*?(\r?\n?)$/, (_, indent: string, end: string) => `${indent}${note}${end}`) + added.slice(now.to)
}

/** 1つ前か後ろへ動かす。部の端では、隣の部に移る。端の章なら、そのまま返す。 */
export function shiftChapter(quarto: string, path: string, by: 1 | -1): string {
  const all = lines(quarto)
  const i = all.findIndex((l) => l.path === path)
  const next = all[i + by]
  if (i < 0) throw new Unmovable()
  if (!next || /^index\./.test(next.path)) return quarto
  return moveChapter(quarto, path, next.path, (next.seq === all[i].seq) === by > 0 ? 'after' : 'before')
}
/** 目次の、いちばん後ろの章。同じフォルダの章があれば、その最後。 */
export function lastBeside(quarto: string, path: string): string | null {
  const all = listed(quarto)
  const dir = (p: string) => p.slice(0, p.lastIndexOf('/') + 1)
  return all.findLast((p) => dir(p) === dir(path)) ?? all.at(-1) ?? null
}

/** 新しい章のファイルの場所。`beside` の章と同じフォルダに置く。 */
export const chapterPath = (beside: string, name: string) => {
  const dir = beside.includes('/') ? beside.slice(0, beside.lastIndexOf('/') + 1) : 'chapters/'
  return `${dir}${name.replace(/\.qmd$/, '')}.qmd`
}
/** 新しい章のラベル。隣の章が `sec-c1-time` のような形なら、同じ前置きを付ける。 */
export function chapterLabel(name: string, beside: string | null, besideName: string): string {
  const prefix = beside?.endsWith(`-${besideName}`) ? beside.slice(0, -besideName.length) : 'sec-'
  return `${prefix}${name}`
}
