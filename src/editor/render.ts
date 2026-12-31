import { glossOf } from '../qmd/ruby'
import { expandOptionalMacros, katexMacros } from '../qmd/macros'
import { expandScienceMath } from '../qmd/science'
import katex from 'katex'
import 'katex/contrib/mhchem'
import pseudocode from 'pseudocode'
import type { Node } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { isComment, divLabel, parseAttrs, refKind } from '../qmd/attrs'
import { shortCite, type BibEntry } from '../qmd/bib'
import { formatNumericList, type CiteStyle } from '../qmd/citeStyle'
import { md, parseCite } from '../qmd/markdown'
import { figureParts } from '../qmd/parse'
import { toQmd } from '../qmd/serialize'
import { forScreen, isCovered, readTable, spanAt, type Table } from '../qmd/table'
import type { Label } from '../project'
import { inBook, t } from '../i18n'

// pseudocode.js は katex を大域変数として使い、宣言していない変数にも代入する。ES モジュールでは先に作っておかないと止まる。
// 記号の命令は、呼ぶたびに写しを渡す。KaTeX は渡された表に書き足すので、使い回すと1つの数式の定義が漏れる。
const withMacros = { ...katex, renderToString: (tex: string, options?: katex.KatexOptions) => katex.renderToString(expandScienceMath(expandOptionalMacros(tex, refs.macros), refs.macros), { ...options, macros: katexMacros(refs.macros) }) }
Object.assign(globalThis, { katex: withMacros, attrVal: undefined, ifCond: undefined, uponCond: undefined })

/** 表示に要る、文書の外の情報。プロジェクトを開いたときと保存したときに差し替わる。 */
export const refs = {
  labels: new Map<string, Label>(),
  bib: new Map<string, BibEntry>(),
  citeStyle: 'author-year' as CiteStyle,
  citeNumbers: new Map<string, number>(),
  /** 本が定めた数式の命令。 */
  macros: {} as Record<string, string>,
  /** 原稿からの相対パスの画像を、表示できるURLにする。 */
  image: async (_path: string, _view: EditorView): Promise<string | null> => null,
  /** 画像を書き換えた回数。変わっていたら、読み直す。 */
  stamp: (_path: string, _view: EditorView): number => 0,
  /** fude で描いた図か。 */
  drawn: async (_path: string, _view: EditorView): Promise<boolean> => false,
  /** 図の画面を開く。 */
  draw: (_block: string | null, _src?: string, _view?: EditorView): void => {},
  /** ラベルの付いた所へ移る。 */
  go: (_label: string): void => {},
  /** 読む状態から、書ける状態に替える（iPhone）。 */
  write: (): void => {},
  /** その編集画面の版の、参照先と言葉で描く。 */
  within: <T>(_view: EditorView, f: () => T): T => f(),
  listeners: new Set<() => void>(),
  update(next: { labels: Map<string, Label>; bib: BibEntry[]; citeStyle?: CiteStyle; citeNumbers?: Map<string, number> }) {
    refs.labels = next.labels
    refs.bib = new Map(next.bib.map((b) => [b.key, b]))
    if (next.citeStyle !== undefined) refs.citeStyle = next.citeStyle
    if (next.citeNumbers !== undefined) refs.citeNumbers = next.citeNumbers
    refs.listeners.forEach((f) => f())
  },
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const LIMIT = 4000
const maths = { macros: null as unknown, html: new Map<string, string>() }
/** 数式の HTML。同じ式は組み直さない。命令の定義が変わったら、すべて組み直す。 */
export function mathHtml(tex: string, display: boolean): string {
  // 空の式には、画面の言葉を出す。
  if (!tex) return renderMath(tex, display)
  if (maths.macros !== refs.macros || maths.html.size > LIMIT) (maths.html.clear(), (maths.macros = refs.macros))
  const key = `${display ? 'd' : 'i'}${tex}`
  let html = maths.html.get(key)
  if (html === undefined) maths.html.set(key, (html = renderMath(tex, display)))
  return html
}
function renderMath(tex: string, display: boolean): string {
  try {
    return withMacros.renderToString(tex, { displayMode: display, throwOnError: true, strict: false, trust: false })
  } catch (e) {
    const why = e instanceof Error ? e.message.replace(/^KaTeX parse error: /, '') : ''
    return `<code class="broken" title="${esc(why)}">${esc(tex || t('数式'))}</code>`
  }
}

/** `#| key: value` の設定行と本体に分ける。 */
export function splitOptions(text: string) {
  const options: Record<string, string> = {}
  const body = text
    .split('\n')
    .filter((line) => {
      const m = /^#\|\s*([\w-]+):\s*(.*?)\s*$/.exec(line)
      if (m) options[m[1]] = m[2].replace(/^["']|["']$/g, '')
      return !m
    })
    .join('\n')
  return { options, body }
}

export function pseudocodeHtml(text: string): { html: string; error: string | null } {
  const { options, body } = splitOptions(text)
  if (!body.trim()) return { html: '', error: null }
  try {
    const html = pseudocode.renderToString(body, {
      indentSize: options['html-indent-size'] ?? '1.2em',
      commentDelimiter: options['html-comment-delimiter'] ?? '//',
      lineNumber: options['html-line-number'] !== 'false',
      lineNumberPunc: options['html-line-number-punc'] ?? ':',
      noEnd: options['html-no-end'] === 'true',
      titlePrefix: inBook('アルゴリズム'),
    })
    // pseudocode.js は通し番号を付ける。章番号つきの番号は Quarto が決めるので、ここでは出さない。
    return { html: html.replace(/(アルゴリズム|Algorithm)\s*\d+/, '$1'), error: null }
  } catch (e) {
    return { html: '', error: e instanceof Error ? e.message : String(e) }
  }
}

export function citeText(raw: string): { text: string; unknown: boolean; ref: boolean; sup?: boolean } {
  const { items, textual } = parseCite(raw)
  let unknown = false
  const isRef = items.length > 0 && items.every((i) => refKind(i.key))
  const numeric = !isRef && items.length > 0 && (refs.citeStyle === 'numeric' || refs.citeStyle === 'superscript')
  const sup = numeric && refs.citeStyle === 'superscript' && !textual
  if (numeric) {
    const pure = !textual && items.every((i) => !i.prefix && !i.suffix && !refKind(i.key) && refs.bib.has(i.key) && refs.citeNumbers.has(i.key))
    if (pure) {
      const text = formatNumericList(items.map((i) => refs.citeNumbers.get(i.key)!))
      return { text: sup ? text : `[${text}]`, unknown: false, ref: false, sup }
    }
    const parts = items.map((i) => {
      const kind = refKind(i.key)
      if (kind) {
        const label = refs.labels.get(i.key)
        if (!label) unknown = true
        const name = label?.chapter ? label.chapter : label?.title ? inBook('{kind}「{title}」', { kind, title: label.title }) : `${kind} ${i.key.replace(/^[a-z]+-/, '')}`
        return [i.prefix, name, i.suffix && `, ${i.suffix}`].filter(Boolean).join(' ').replace(' ,', ',')
      }
      const entry = refs.bib.get(i.key)
      const num = refs.citeNumbers.get(i.key)
      if (!entry) unknown = true
      const tag = num != null ? String(num) : i.key
      if (textual && entry) {
        const who = shortCite(entry).replace(/\s+\d{4}$/, '')
        return `${who} [${tag}]`
      }
      return [i.prefix, tag, i.suffix && `, ${i.suffix}`].filter(Boolean).join(' ').replace(' ,', ',')
    })
    const text = parts.join(', ') || raw
    return { text: textual || sup ? text : `[${text}]`, unknown, ref: false, sup }
  }
  const parts = items.map((i) => {
    const kind = refKind(i.key)
    const label = refs.labels.get(i.key)
    const entry = refs.bib.get(i.key)
    if (!label && !entry) unknown = true
    const name = label?.chapter ? label.chapter : kind ? (label?.title ? inBook('{kind}「{title}」', { kind, title: label.title }) : `${kind} ${i.key.replace(/^[a-z]+-/, '')}`) : entry ? shortCite(entry) : i.key
    return [i.prefix, name, i.suffix && `, ${i.suffix}`].filter(Boolean).join(' ').replace(' ,', ',')
  })
  const text = parts.join('; ') || raw
  return { text: isRef || textual ? text : `[${text}]`, unknown, ref: isRef }
}

/** もう一方の周の章への案内の見出し。本に載るのと同じ「2周目 第15章『時間の理論』」の形。 */
export function guideText(raw: string): { text: string; to: string; known: boolean } | null {
  const { classes, values } = parseAttrs(raw)
  const cycle = classes.includes('tosecond') ? inBook('2周目') : classes.includes('tofirst') ? inBook('1周目') : null
  if (!cycle) return null
  const to = values.to ?? ''
  const label = refs.labels.get(to)
  return { text: `${cycle} ${label ? inBook('{chapter}『{title}』', { chapter: label.chapter ?? '', title: label.title }).trim() : to || t('（参照先が見つかりません）')}`, to, known: !!label }
}

export function rawInlineText(raw: string): { text: string; kind: string; title: string } {
  const index = /^\\index\{([\s\S]*)\}$/.exec(raw)
  if (index) return { text: t('索引'), kind: 'index', title: index[1] }
  if (/^\^\[/.test(raw)) return { text: t('注|脚注'), kind: 'footnote', title: raw.slice(2, -1) }
  const ref = /^\[\^(.+)\]$/.exec(raw)
  if (ref) return { text: ref[1], kind: 'footnote', title: t('脚注 {n}', { n: ref[1] }) }
  const gloss = glossOf(raw)
  if (gloss) return { text: gloss.base, kind: gloss.reading === null ? 'kenten' : 'ruby', title: gloss.reading ?? '' }
  const script = /^([~^])(.+)\1$/.exec(raw)
  if (script) return { text: script[2].replace(/\\(.)/g, '$1'), kind: script[1] === '~' ? 'sub' : 'sup', title: raw }
  return { text: raw, kind: 'other', title: '' }
}

// ───── 編集しない所での表示（ポップアップ、並べて読む、表） ─────

const rule = (name: string, f: (content: string, info: string) => string) => {
  md.renderer.rules[name] = (tokens, i) => f(tokens[i].content, tokens[i].info)
}
// 見せるだけの所では、本と同じように `--` を短い横線にする。
rule('text', (s) => esc(s).replace(/---/g, '—').replace(/--/g, '–'))
rule('math_inline', (tex) => mathHtml(tex, false))
rule('math_block', (tex) => `<div class="math-block">${mathHtml(tex, true)}</div>`)
rule('cite', (raw) => {
  const c = citeText(raw)
  const key = c.ref && !c.unknown ? parseCite(raw).items.find((i) => refs.labels.has(i.key))?.key : undefined
  return `<span class="cite${c.ref ? ' is-ref' : ''}${c.unknown ? ' is-unknown' : ''}${c.sup ? ' is-sup' : ''}"${key ? ` data-ref="${esc(key)}"` : ''}>${esc(c.text)}</span>`
})
rule('raw_inline', (raw) => {
  const r = rawInlineText(raw)
  if (r.kind === 'ruby') return `<ruby class="raw-ruby">${esc(r.text)}<rt>${esc(r.title)}</rt></ruby>`
  return `<span class="raw-inline raw-${r.kind}" title="${esc(r.title)}">${esc(r.text)}</span>`
})
rule('html_inline', (s) => `<code>${esc(s)}</code>`)
// 読むだけの所では、本に出ないコメントは見せない。結合セル付きの HTML 表は、そのまま表として描く。
rule('html_block', (s) => {
  if (isComment(s)) return ''
  const tbl = readTable(s)
  return tbl ? renderTableHtml(tbl) : `<pre class="raw">${esc(s)}</pre>`
})
rule('div_open', (_, info) => {
  const d = divLabel(info)
  return `<section class="div div-${d.kind}"><div class="div-label">${esc(guideText(info)?.text ?? d.name)}</div>`
})
rule('div_close', () => '</section>')
rule('fence', (text, info) => {
  if (/pseudocode/.test(info)) {
    const { html, error } = pseudocodeHtml(text)
    return error ? `<pre class="raw">${esc(text)}</pre>` : html
  }
  return `<pre class="code"><code>${esc(splitOptions(text).body)}</code></pre>`
})

export const qmdHtml = (qmd: string): string => md.render(forScreen(qmd))
export const qmdInlineHtml = (qmd: string): string => md.renderInline(qmd)

/** 表のセル内の Markdown を HTML にする。表の注の印 `<sup>a</sup>` はそのまま上付き文字として保つ。 */
function cellHtml(raw: string): string {
  const marks: string[] = []
  const safe = raw.replace(/<sup>([a-zA-Z0-9]+)<\/sup>/g, (_, m: string) => {
    const id = marks.length
    marks.push(m)
    return `\uE000${id}\uE001`
  })
  return qmdInlineHtml(safe).replace(/\uE000(\d+)\uE001/g, (_, id: string) => `<sup class="table-note-mark">${esc(marks[Number(id)] ?? '')}</sup>`)
}

/** パイプ表・結合セル付き HTML 表の両方を、論理座標 `data-row` / `data-col` 付きで画面用に描画する。 */
export function renderTableHtml(table: Table): string {
  const cols = table.head.length
  const renderRow = (cells: string[], r: number, tag: 'th' | 'td') => {
    const out: string[] = []
    for (let c = 0; c < cols; c++) {
      if (isCovered(table, r, c)) continue
      const sp = spanAt(table, r, c)
      const attrs = [`data-row="${r}"`, `data-col="${c}"`]
      if (sp.col > 1) attrs.push(`colspan="${sp.col}"`)
      if (sp.row > 1) attrs.push(`rowspan="${sp.row}"`)
      const align = table.aligns[c]
      if (align) attrs.push(`style="text-align:${align}"`)
      out.push(`<${tag} ${attrs.join(' ')}>${cellHtml(cells[c] ?? '')}</${tag}>`)
    }
    return `<tr>${out.join('')}</tr>`
  }
  const head = renderRow(table.head, 0, 'th')
  const body = table.rows.map((r, i) => renderRow(r, i + 1, 'td')).join('')
  const notes = table.notes?.length
    ? `<div class="table-notes">${table.notes.map((n) => `<p><sup class="table-note-mark">${esc(n.mark)}</sup> ${qmdInlineHtml(n.text)}</p>`).join('')}</div>`
    : ''
  return `<table><thead>${head}</thead><tbody>${body}</tbody></table>${notes}`
}

/** 段落1つを、読むための HTML にする。 */
export function nodeHtml(node: Node): string {
  if (node.type.name === 'figure') {
    const qmd = toQmd(node.type.schema.node('doc', null, [node]))
    const caption = figureParts(qmd)?.caption ?? node.textContent
    return `<figure data-src="${esc(node.attrs.src)}"><figcaption>${qmdInlineHtml(caption)}</figcaption></figure>`
  }
  if (node.type.name === 'heading') return `<h3>${qmdInlineHtml(toQmd(node.type.schema.node('doc', null, [node])).replace(/^#+ /, '').replace(/\s*\{[^{}]*\}$/, ''))}</h3>`
  if (node.type.name === 'frontmatter') return `<pre class="raw">${esc(node.attrs.text)}</pre>`
  return qmdHtml(toQmd(node.type.schema.node('doc', null, [node])))
}

export const frontTitle = (text: string) => /^title:\s*["']?(.*?)["']?\s*$/m.exec(text)?.[1] ?? ''
