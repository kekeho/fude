import { fieldOf, familyNames, plainTex, type RawEntry } from '../qmd/bibfile'

/**
 * PDF の文字を探す。PDF では行の折り返しや字の間に空白が入るので、空白を無視し、全角と半角や大文字と小文字も揃えて比べる。
 * 位置は、もとの文字列の番号で返す。
 */
export interface Folded {
  text: string
  /** 揃えた文字列の i 文字目が、もとの何文字目か。 */
  at: number[]
}
export function fold(text: string): Folded {
  let out = ''
  const at: number[] = []
  for (let i = 0; i < text.length; ) {
    const c = String.fromCodePoint(text.codePointAt(i)!)
    if (!/[\s\u00ad]/.test(c)) {
      const same = c.normalize('NFKC').toLowerCase()
      out += same
      for (let k = 0; k < same.length; k++) at.push(i)
    }
    i += c.length
  }
  at.push(text.length)
  return { text: out, at }
}

export interface PdfHit {
  /** 1から。 */
  page: number
  from: number
  to: number
  /** 前後の文。 */
  before: string
  match: string
  after: string
}

export function searchPages(pages: Folded[], raw: string[], query: string, most = 500): PdfHit[] {
  const q = fold(query).text
  const hits: PdfHit[] = []
  if (!q) return hits
  pages.forEach((page, p) => {
    for (let i = page.text.indexOf(q); i >= 0 && hits.length < most; i = page.text.indexOf(q, i + q.length)) {
      const [from, to] = [page.at[i], page.at[i + q.length - 1] + 1]
      const text = raw[p]
      hits.push({ page: p + 1, from, to, before: text.slice(Math.max(0, from - 28), from).replace(/\s+/g, ' '), match: text.slice(from, to), after: text.slice(to, to + 60).replace(/\s+/g, ' ') })
    }
  })
  return hits
}

/** この PDF にあたる文献。ファイル名がキーか「著者と年」なら、それで。そうでなければ、最初のページに題があるものを探す。 */
export function entryFor(file: string, first: string, entries: RawEntry[]): RawEntry | null {
  const stem = file.split('/').at(-1)!.replace(/\.[^.]*$/, '').toLowerCase()
  const byKey = entries.find((e) => e.key.toLowerCase() === stem)
  if (byKey) return byKey
  const page = fold(first).text
  const titled = entries
    .map((e) => ({ e, title: fold(plainTex(fieldOf(e, 'title'))).text }))
    .filter((x) => x.title.length > 11 && page.includes(x.title))
    .sort((a, b) => b.title.length - a.title.length)
  if (titled.length) return titled[0].e
  const named = entries.filter((e) => {
    const name = familyNames(fieldOf(e, 'author', 'editor'))[0]?.toLowerCase()
    const year = fieldOf(e, 'year', 'date').slice(0, 4)
    return !!name && !!year && stem.includes(name) && stem.includes(year)
  })
  return named.length === 1 ? named[0] : null
}

/** PDF の `page` ページ目の、紙に刷ってある番号。書誌の範囲と枚数が合うときだけ分かる。 */
export function printedPage(e: RawEntry, page: number, count: number): number | null {
  const m = /^(\d+)\s*(?:-+|–)\s*(\d+)$/.exec(fieldOf(e, 'pages').trim())
  if (!m) return null
  const [from, to] = [Number(m[1]), Number(m[2])]
  const n = to - from + 1
  // 出版社が、表紙を1枚足していることがある。
  const cover = count === n ? 0 : count === n + 1 ? 1 : null
  return cover === null || page - cover < 1 ? null : from + page - cover - 1
}

/** 最初のページに書いてある DOI。 */
export const doiIn = (first: string) => /\b10\.\d{4,9}\/[-._;()/:a-z0-9]*[a-z0-9]/i.exec(first)?.[0] ?? null
