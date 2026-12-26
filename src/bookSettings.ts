/** 本の設定（`_quarto.yml`）のうち、画面で変えられるもの。変えた値の所だけを書き換え、ほかの行や注釈には触らない。 */
import { isMap, isScalar, isSeq, parse, parseDocument, stringify, type YAMLMap } from 'yaml'
import { trimSize } from './cover/wiring'

export interface BookSettings {
  title: string
  subtitle: string
  author: string
  numbered: boolean
  /** 引用形式の CSL ファイルパス（空なら標準の著者・年形式）。 */
  csl: string
  /** mm。fude のひな形のように、書き方が分かるときだけ。 */
  paper: { width: number; height: number } | null
  /** 縦書き。jlreq を使う本だけ。 */
  vertical: boolean | null
}
/** 画面では変えられない書き方。著者が何人もいて所属も書いてあるときなど。 */
export class Uneditable extends Error {}

const TEXTS = ['title', 'subtitle', 'author'] as const
type Text = (typeof TEXTS)[number]
const yaml = (quarto: string) => {
  try {
    return (parse(quarto) ?? {}) as Record<string, any>
  } catch {
    return {}
  }
}
const pdfOf = (y: Record<string, any>) => (y.format && typeof y.format === 'object' && y.format.pdf && typeof y.format.pdf === 'object' ? (y.format.pdf as Record<string, any>) : null)

/** 変えられる項目の、いまの値。文字でない項目（著者の一覧など）は `locked` に入る。 */
export function readBook(quarto: string): BookSettings & { locked: Text[] } {
  const y = yaml(quarto)
  const book = y.book && typeof y.book === 'object' ? y.book : {}
  const pdf = pdfOf(y)
  const options: unknown[] = Array.isArray(pdf?.classoption) ? pdf.classoption : []
  return {
    title: book.title == null ? '' : String(book.title),
    subtitle: book.subtitle == null ? '' : String(book.subtitle),
    author: typeof book.author === 'string' ? book.author : '',
    locked: TEXTS.filter((k) => book[k] != null && !['string', 'number'].includes(typeof book[k])),
    numbered: y['number-sections'] !== false,
    csl: typeof y.csl === 'string' ? y.csl.trim() : '',
    paper: trimSize(quarto),
    vertical: pdf?.documentclass === 'jlreq' && Array.isArray(pdf.classoption) ? options.includes('tate') : null,
  }
}

const newline = (s: string) => (s.includes('\r\n') ? '\r\n' : '\n')
const scalar = (v: string | boolean) => stringify(v, { lineWidth: 0 }).trimEnd()
/** `at` のある行の、次の行の頭。最後の行に改行がなければ足す。 */
function after(quarto: string, at: number): [string, number] {
  const end = quarto.indexOf('\n', at)
  return end < 0 ? [`${quarto}${newline(quarto)}`, quarto.length + newline(quarto).length] : [quarto, end + 1]
}
const root = (quarto: string): YAMLMap => {
  const doc = parseDocument(quarto)
  if (doc.errors.length || !isMap(doc.contents)) throw new Uneditable()
  return doc.contents as YAMLMap
}
const pair = (map: YAMLMap, key: string) => map.items.find((p) => isScalar(p.key) && p.key.value === key)
/** 注釈を残したまま、値だけを替える。 */
const swap = (quarto: string, node: unknown, text: string) => {
  if (!isScalar(node) || !node.range || node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED') throw new Uneditable()
  const [from, to] = node.range
  return quarto.slice(0, from) + (from === to && quarto[from - 1] === ':' ? ' ' : '') + text + quarto.slice(to)
}

function setText(quarto: string, key: Text, value: string): string {
  const map = root(quarto)
  const book = pair(map, 'book')?.value
  if (!isMap(book) || book.flow) throw new Uneditable()
  const own = pair(book as YAMLMap, key)
  if (own) return swap(quarto, own.value, value ? scalar(value) : '""')
  if (!value) return quarto
  // 書名の次の行に足す。書名もなければ、`book:` のすぐ下。
  const near = pair(book as YAMLMap, key === 'author' && pair(book as YAMLMap, 'subtitle') ? 'subtitle' : 'title') ?? book.items[0]
  const from = (near.key as { range: [number, number, number] }).range[0]
  const indent = quarto.slice(quarto.lastIndexOf('\n', from - 1) + 1, from)
  if (indent.trim()) throw new Uneditable()
  const line = `${indent}${key}: ${scalar(value)}${newline(quarto)}`
  const before = !pair(book as YAMLMap, 'title')
  const value_ = near.value as { range?: [number, number, number] } | null
  const [text, at] = before ? [quarto, from - indent.length] : after(quarto, value_?.range?.[1] ?? from)
  return text.slice(0, at) + line + text.slice(at)
}

function setNumbered(quarto: string, on: boolean): string {
  const map = root(quarto)
  const own = pair(map, 'number-sections')
  if (own) return swap(quarto, own.value, String(on))
  return on ? quarto : `${quarto}${quarto.endsWith('\n') ? '' : newline(quarto)}number-sections: false${newline(quarto)}`
}

function setCsl(quarto: string, value: string): string {
  const map = root(quarto)
  const own = pair(map, 'csl')
  const trimmed = value.trim()
  if (own) {
    if (trimmed) return swap(quarto, own.value, scalar(trimmed))
    const kRange = (own.key as { range?: [number, number, number] }).range
    const vRange = (own.value as { range?: [number, number, number] } | null)?.range
    if (!kRange) throw new Uneditable()
    const lineStart = quarto.lastIndexOf('\n', kRange[0] - 1) + 1
    const [, lineEnd] = after(quarto, vRange?.[1] ?? kRange[1])
    return quarto.slice(0, lineStart) + quarto.slice(lineEnd)
  }
  if (!trimmed) return quarto
  return `${quarto}${quarto.endsWith('\n') ? '' : newline(quarto)}csl: ${scalar(trimmed)}${newline(quarto)}`
}

export const setPaper = (quarto: string, { width, height }: { width: number; height: number }) =>
  quarto.replace(/\bpaper=\{[\d.]+mm(\s*,\s*)[\d.]+mm\}/, (_, comma) => `paper={${width}mm${comma}${height}mm}`).replace(/\bpaperwidth=[\d.]+mm\b/, `paperwidth=${width}mm`).replace(/\bpaperheight=[\d.]+mm\b/, `paperheight=${height}mm`)

const inFormat = (map: YAMLMap, name: string) => {
  const format = pair(map, 'format')?.value
  const own = isMap(format) ? pair(format as YAMLMap, name)?.value : null
  return isMap(own) ? (own as YAMLMap) : null
}
function setVertical(quarto: string, on: boolean): string {
  const pdf = inFormat(root(quarto), 'pdf')
  const options = pdf && pair(pdf, 'classoption')?.value
  if (!isSeq(options) || !options.items.length) throw new Uneditable()
  const item = options.items.find((i) => isScalar(i) && i.value === 'tate') as { range: [number, number, number] } | undefined
  let text = quarto
  if (on && !item) {
    const first = (options.items[0] as { range: [number, number, number] }).range
    if (options.flow) text = `${text.slice(0, first[1])}, tate${text.slice(first[1])}`
    else {
      const start = text.lastIndexOf('\n', first[0]) + 1
      const [t, at] = after(text, first[1])
      text = `${t.slice(0, at)}${/^[ \t]*-[ \t]+/.exec(text.slice(start))![0]}tate${newline(text)}${t.slice(at)}`
    }
  } else if (!on && item) {
    if (options.flow) text = text.replace(/,\s*tate\b|\btate\s*,\s*/, '')
    else text = text.slice(0, text.lastIndexOf('\n', item.range[0]) + 1) + text.slice(after(text, item.range[1])[1])
  }
  // 電子書籍の、頁を送る向きも合わせる。
  const epub = inFormat(root(text), 'epub')
  const way = epub && pair(epub, 'page-progression-direction')
  if (way) return swap(text, way.value, on ? 'rtl' : 'ltr')
  if (!on || !epub?.items.length || epub.flow) return text
  const from = (epub.items[0].key as { range: [number, number, number] }).range[0]
  const start = text.lastIndexOf('\n', from - 1) + 1
  return `${text.slice(0, start)}${text.slice(start, from)}page-progression-direction: rtl${newline(text)}${text.slice(start)}`
}

/** 変える項目だけを書き換えた設定を返す。狙った所のほかが変わるなら、書き換えずに断る。 */
export function editBook(quarto: string, change: Partial<BookSettings>): string {
  const now = readBook(quarto)
  let text = quarto
  for (const key of TEXTS) {
    const value = change[key]?.trim()
    if (value === undefined || value === now[key]) continue
    if (now.locked.includes(key)) throw new Uneditable()
    text = setText(text, key, value)
  }
  if (change.numbered !== undefined && change.numbered !== now.numbered) text = setNumbered(text, change.numbered)
  if (change.csl !== undefined && change.csl.trim() !== now.csl) text = setCsl(text, change.csl)
  if (change.paper && now.paper) text = setPaper(text, change.paper)
  if (typeof change.vertical === 'boolean' && now.vertical !== null && change.vertical !== now.vertical) text = setVertical(text, change.vertical)

  const got = readBook(text)
  const want = { ...now, ...Object.fromEntries(Object.entries(change).filter(([k, v]) => v != null && (now as never)[k] !== null)) } as BookSettings
  for (const key of TEXTS) want[key] = want[key].trim()
  want.csl = want.csl.trim()
  if (JSON.stringify({ ...got, locked: 0 }) !== JSON.stringify({ ...want, locked: 0 }) || rest(text) !== rest(quarto)) throw new Uneditable()
  return text
}
/** 画面で変えられる項目を除いた、残りの設定。 */
function rest(quarto: string): string {
  const doc = parseDocument(quarto)
  if (doc.errors.length) return quarto
  const y = doc.toJS() as Record<string, any>
  for (const k of TEXTS) delete y?.book?.[k]
  delete y['number-sections']
  delete y.csl
  const pdf = pdfOf(y)
  const plain = (list: unknown) => (Array.isArray(list) ? list.filter((o) => o !== 'tate').map((o) => String(o).replace(/[\d.]+mm/g, 'mm')) : list)
  if (pdf) Object.assign(pdf, { classoption: plain(pdf.classoption), geometry: plain(pdf.geometry) })
  if (y.format?.epub && typeof y.format.epub === 'object') delete y.format.epub['page-progression-direction']
  return JSON.stringify(y)
}
