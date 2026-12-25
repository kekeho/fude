import { parseBib, type BibEntry } from './bib'

/** 文献ファイルの1項目を、書いてあるとおりに持つ。 */
export interface RawEntry {
  type: string
  key: string
  /** 項目の名前（小文字）と中身（括弧の中）。書いてある順。 */
  fields: [string, string][]
  /** ファイルの中の、始まりと終わり（閉じる括弧の次）。 */
  start: number
  end: number
}

/** 括弧の対応を見ながら、`open` の次から、閉じる所までを読む。 */
function closing(text: string, start: number): number {
  let depth = 1
  for (let i = start; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return i
  }
  return -1
}

export function readEntries(text: string): RawEntry[] {
  const out: RawEntry[] = []
  let last = 0
  for (const m of text.matchAll(/@(\w+)\s*\{\s*([^,\s{}"]+)\s*,/g)) {
    if (m.index < last || /^(comment|string|preamble)$/i.test(m[1])) continue
    const from = m.index + m[0].length
    const close = closing(text, from)
    if (close < 0) continue
    last = close + 1
    out.push({ type: m[1].toLowerCase(), key: m[2], fields: readFields(text.slice(from, close)), start: m.index, end: last })
  }
  return out
}

function readFields(body: string): [string, string][] {
  const out: [string, string][] = []
  const name = /[\s,]*([A-Za-z][\w-]*)\s*=\s*/y
  let at = 0
  for (;;) {
    name.lastIndex = at
    const m = name.exec(body)
    if (!m) return out
    let i = name.lastIndex
    const parts: string[] = []
    // `"a" # jan # {b}` のように、つないで書くこともある。
    for (;;) {
      if (body[i] === '{') {
        const end = closing(body, i + 1)
        if (end < 0) return out
        parts.push(body.slice(i + 1, end))
        i = end + 1
      } else if (body[i] === '"') {
        let depth = 0
        let end = i + 1
        for (; end < body.length; end++) {
          if (body[end] === '\\') end++
          else if (body[end] === '{') depth++
          else if (body[end] === '}') depth--
          else if (body[end] === '"' && !depth) break
        }
        parts.push(body.slice(i + 1, end))
        i = end + 1
      } else {
        const word = /^[^\s,#]*/.exec(body.slice(i))![0]
        parts.push(word)
        i += word.length
      }
      const joined = /^\s*#\s*/.exec(body.slice(i))
      if (!joined) break
      i += joined[0].length
    }
    out.push([m[1].toLowerCase(), parts.join('')])
    at = i
  }
}

export const fieldOf = (e: Pick<RawEntry, 'fields'>, ...names: string[]) => {
  for (const n of names) {
    const hit = e.fields.find(([name]) => name === n)?.[1]
    if (hit) return hit
  }
  return ''
}
/** 括弧と、よくある TeX の書き方を外して、読める文字にする。 */
export const plainTex = (s: string) =>
  s
    .replace(/\\(["'`^~=.])\s*\{?(\\?[a-zA-Z])\}?/g, (_, mark: string, c: string) => (c.replace('\\', '') + ({ '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307' })[mark]).normalize('NFC'))
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/~/g, ' ')
    .replace(/(^|[^-])--(?!-)/g, '$1–')
    .replace(/\s+/g, ' ')
    .trim()

// ───── 本の書き方に合わせる ─────

/** この本の文献ファイルの流儀。 */
export interface Manner {
  /** `=` の前を揃える幅。揃えていなければ 0。 */
  pad: number
  indent: string
  /** biblatex の名前（journaltitle）を使っているか。 */
  biblatex: boolean
  /** 会議の名前を `PODC` のように短く書いているか。 */
  short: boolean
  key: 'word' | 'year' | 'colon' | 'camel'
  /** 項目がキーの順に並んでいるか。 */
  sorted: boolean
}

export function mannerOf(text: string): Manner {
  const entries = readEntries(text)
  const lines = [...text.matchAll(/^([ \t]+)([A-Za-z][\w-]*)([ \t]*)=/gm)]
  const most = <T,>(xs: T[], fallback: T): T => {
    const n = new Map<T, number>()
    for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback
  }
  const count = (re: RegExp) => entries.filter((e) => re.test(e.key)).length
  const keys: [Manner['key'], number][] = [
    ['word', count(/^[a-z-]+\d{4}[a-z]\w*$/)],
    ['year', count(/^[a-z-]+\d{4}[a-z]?$/)],
    ['colon', count(/^[A-Za-z-]+:\d{4}/)],
    ['camel', count(/^[A-Z][A-Za-z-]+\d{4}/)],
  ]
  const venues = entries.filter((e) => e.type === 'inproceedings').map((e) => fieldOf(e, 'booktitle'))
  const steps = entries.slice(1).filter((e, i) => e.key.toLowerCase() >= entries[i].key.toLowerCase()).length
  return {
    pad: lines.length ? most(lines.map((m) => (m[3].length > 1 ? m[2].length + m[3].length : 0)), 0) : 13,
    indent: most(lines.map((m) => m[1]), '  '),
    biblatex: entries.some((e) => fieldOf(e, 'journaltitle')) || !entries.some((e) => fieldOf(e, 'journal')),
    short: venues.length > 1 && venues.filter((v) => plainTex(v).length <= 14).length > venues.length / 2,
    key: keys.sort((a, b) => b[1] - a[1])[0][1] ? keys[0][0] : 'word',
    sorted: entries.length < 3 || steps / (entries.length - 1) > 0.8,
  }
}

const ascii = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]/g, '')
const DULL = /^(a|an|the|on|in|of|for|to|and|with|from|towards?|how|why|what|is|are|using|at|by)$/i

/** 著者の姓。「姓, 名」でも「名 姓」でも。 */
export const familyNames = (author: string) =>
  author
    .split(/\s+and\s+/)
    .map(plainTex)
    .filter((n) => n && n !== 'others')
    .map((n) => (n.includes(',') ? n.split(',')[0] : n.split(' ').at(-1)!).trim())

/** 本の流儀に合わせたキー。使われているものとは重ならない。 */
export function keyFor(e: Pick<RawEntry, 'fields'>, manner: Manner, taken: ReadonlySet<string>): string {
  const name = ascii(familyNames(fieldOf(e, 'author', 'editor'))[0] ?? '') || 'anon'
  const year = /\d{4}/.exec(fieldOf(e, 'year', 'date'))?.[0] ?? ''
  const word = plainTex(fieldOf(e, 'title')).split(/[\s:,.!?/]+/).map(ascii).find((w) => w && !DULL.test(w)) ?? ''
  const base = { word: `${name.toLowerCase()}${year}${word.toLowerCase()}`, year: `${name.toLowerCase()}${year}`, colon: `${name}:${year}`, camel: `${name[0].toUpperCase()}${name.slice(1)}${year}` }[manner.key]
  if (!taken.has(base)) return base
  for (let i = 0; ; i++) {
    const key = base + (i < 25 ? String.fromCharCode(98 + i) : i)
    if (!taken.has(key)) return key
  }
}

const SWAP: Record<string, string> = { journal: 'journaltitle', address: 'location', school: 'institution' }
/** 本に合わせた書き方にした1項目。 */
export function formatEntry(e: Pick<RawEntry, 'type' | 'key' | 'fields'>, manner: Manner): string {
  const back = Object.fromEntries(Object.entries(SWAP).map(([a, b]) => [b, a]))
  const names = e.fields.map(([n, v]): [string, string] => [(manner.biblatex ? { journal: SWAP.journal }[n] : back[n]) ?? n, v])
  const lines = names.filter(([, v]) => v.trim()).map(([n, v]) => `${manner.indent}${manner.pad ? n.padEnd(manner.pad) : `${n} `}= {${v.replace(/\s+/g, ' ').trim()}},`)
  return `@${e.type}{${e.key},\n${lines.join('\n')}\n}`
}

/** キーの順に並んだファイルなら、その順の所に、そうでなければ最後に足す。 */
export function insertEntry(text: string, entry: string, manner: Manner): string {
  const key = readEntries(entry)[0].key.toLowerCase()
  const entries = readEntries(text)
  if (!entries.length) return `${text.trim() ? `${text.replace(/\n*$/, '')}\n\n` : ''}${entry}\n`
  if (manner.sorted) {
    // 後ろに別の並びが続いていることもあるので、並びが崩れる所までを見る。
    let run = 1
    while (run < entries.length && entries[run].key.toLowerCase() >= entries[run - 1].key.toLowerCase()) run++
    const next = entries.slice(0, run).find((e) => e.key.toLowerCase() > key)
    if (next) return `${text.slice(0, next.start)}${entry}\n\n${text.slice(next.start)}`
    if (run < entries.length) return `${text.slice(0, entries[run - 1].end)}\n\n${entry}${text.slice(entries[run - 1].end)}`
  }
  return `${text.replace(/\n*$/, '')}\n\n${entry}\n`
}
export function replaceEntry(text: string, key: string, entry: string): string | null {
  const old = readEntries(text).find((e) => e.key === key)
  return old ? text.slice(0, old.start) + entry.trim() + text.slice(old.end) : null
}
export function removeEntry(text: string, key: string): string | null {
  const old = readEntries(text).find((e) => e.key === key)
  return old ? text.slice(0, old.start) + text.slice(old.end).replace(/^\n{1,2}/, '') : null
}

/** 大文字のままにしたい略語を、括弧で守る。 */
export const guardCaps = (title: string) => title.replace(/(?<![{\w])(?:[A-Z][\w-]*[A-Z][\w-]*|[a-z]+[A-Z]\w*)(?![}\w])/g, '{$&}')

// ───── 書誌の検索サービスの答え ─────

export type Found = Pick<RawEntry, 'type' | 'fields'>

interface CrossrefWork {
  DOI: string
  type: string
  title?: string[]
  subtitle?: string[]
  author?: { given?: string; family?: string; name?: string }[]
  editor?: { given?: string; family?: string; name?: string }[]
  'container-title'?: string[]
  volume?: string
  issue?: string
  page?: string
  publisher?: string
  issued?: { 'date-parts'?: (number | null)[][] }
  event?: { acronym?: string; name?: string }
}
const TYPES: Record<string, string> = { 'journal-article': 'article', 'proceedings-article': 'inproceedings', book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book', 'book-chapter': 'incollection', dissertation: 'phdthesis', report: 'techreport' }

const clean = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const texSafe = (s: string) => clean(s).replace(/(?<!\\)([&%#])/g, '\\$1')

export function fromCrossref(w: CrossrefWork, short: boolean): Found {
  const names = (list?: CrossrefWork['author']) => (list ?? []).map((a) => (a.family ? [a.family, a.given].filter(Boolean).join(', ') : a.name ? `{${a.name}}` : '')).filter(Boolean).join(' and ')
  const type = TYPES[w.type] ?? 'misc'
  const titles = (w['container-title'] ?? []).map(clean)
  // 論文誌のように続く本では、最初が叢書の名前になる。
  const venue = type === 'incollection' ? titles.at(-1) : titles[0]
  const acronym = (w.event?.acronym ?? / - (\S.*)$/.exec(venue ?? '')?.[1] ?? '').replace(/\s*['’]?\d{2,4}$/, '').trim()
  const [main = '', ...rest] = [...(w.title ?? []), ...(w.subtitle ?? [])].map(clean)
  const title = rest.length && !main.includes(rest[0]) ? `${main}: ${rest[0]}` : main
  const fields: [string, string | undefined][] = [
    ['author', names(w.author)],
    ['editor', w.author?.length ? '' : names(w.editor)],
    ['title', guardCaps(texSafe(title))],
    [type === 'article' ? 'journaltitle' : 'booktitle', type === 'article' || type === 'inproceedings' || type === 'incollection' ? texSafe(short && acronym && type === 'inproceedings' ? acronym : (venue ?? '').replace(/\s+- \S.*$/, '')) : ''],
    ['volume', w.volume],
    ['number', w.issue],
    ['pages', w.page?.replace(/\s*[-–—]+\s*/g, '--')],
    ['publisher', type === 'book' || type === 'incollection' ? texSafe(w.publisher ?? '') : ''],
    ['institution', type === 'techreport' || type === 'phdthesis' ? texSafe(w.publisher ?? '') : ''],
    ['year', String(w.issued?.['date-parts']?.[0]?.[0] ?? '')],
    ['doi', w.DOI],
  ]
  return { type, fields: fields.filter((f): f is [string, string] => !!f[1]) }
}

export function fromArxiv(id: string, a: { titles?: { title: string }[]; creators?: { name: string }[]; publicationYear?: number }): Found {
  return {
    type: 'online',
    fields: [
      ['author', (a.creators ?? []).map((c) => c.name).join(' and ')],
      ['title', guardCaps(texSafe(a.titles?.[0]?.title ?? ''))],
      ['eprint', id],
      ['eprinttype', 'arXiv'],
      ['year', String(a.publicationYear ?? '')],
    ].filter((f): f is [string, string] => !!f[1]),
  }
}

/** 打ち込まれたものが何か。題名、DOI、arXiv の番号、BibTeX のどれでも受け取る。 */
export function readAsk(input: string): { kind: 'bibtex'; entries: RawEntry[] } | { kind: 'doi' | 'arxiv' | 'title'; id: string } | null {
  const s = input.trim()
  if (!s) return null
  if (/^[^\n]*@\w+\s*\{/m.test(s)) {
    const entries = readEntries(s)
    if (entries.length) return { kind: 'bibtex', entries }
  }
  const arxiv = /(?:arxiv\.org\/(?:abs|pdf|html)\/|10\.48550\/arxiv\.|^arxiv:\s*|^)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?(?:\.pdf)?$/i.exec(s)
  if (arxiv) return { kind: 'arxiv', id: arxiv[1] }
  const doi = /\b(10\.\d{4,9}\/[^\s"<>]+)/.exec(s)
  if (doi) return { kind: 'doi', id: doi[1].replace(/[.,;)\]]+$/, (m) => (/^\)/.test(m) && doi[1].includes('(') ? ')' : '')) }
  return { kind: 'title', id: s.replace(/\s+/g, ' ').slice(0, 300) }
}

const same = (a: string, b: string) => {
  const flat = (s: string) => plainTex(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  return !!a && flat(a) === flat(b)
}
/** もう文献ファイルにあるもの。DOI か、題と年で見分ける。 */
export const already = (list: RawEntry[], e: Found) =>
  list.find((x) => {
    const doi = fieldOf(e, 'doi').toLowerCase()
    if (doi && fieldOf(x, 'doi').toLowerCase() === doi) return true
    const arxiv = fieldOf(e, 'eprint')
    if (arxiv && fieldOf(x, 'eprint') === arxiv) return true
    return same(fieldOf(x, 'title'), fieldOf(e, 'title')) && fieldOf(x, 'year', 'date').slice(0, 4) === fieldOf(e, 'year', 'date').slice(0, 4)
  })

export const summary = (e: Pick<RawEntry, 'type' | 'fields'> & { key?: string }): BibEntry =>
  parseBib(formatEntry({ type: e.type, key: e.key ?? 'x', fields: e.fields }, { pad: 0, indent: ' ', biblatex: true, short: false, key: 'word', sorted: true }))[0]
