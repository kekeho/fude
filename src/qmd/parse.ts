import type { Env, Token } from 'markdown-it'
import { charAfter, charBefore, softbreakAs } from './chars'
import { matching, md } from './markdown'
import { ATOM } from './sentences'

export interface Mark {
  type: string
  attrs?: Record<string, unknown>
}
export interface Json {
  type: string
  attrs?: Record<string, unknown>
  content?: Json[]
  marks?: Mark[]
  text?: string
}

/** 読んだ直後の木。まだ段落IDは入っていない。 */
export interface Parsed {
  doc: Json
  lines: string[]
  crlf: boolean
  /** ブロックが原稿の何行目から何行目までか（終わりは含まない）。最上位と `:::` の直下だけ。 */
  range: Map<Json, [number, number]>
  /** 本文がないので、書き始めるための空の段落を足した。 */
  blank: boolean
}

const blank = (line: string | undefined) => line === undefined || /^[ \t]*$/.test(line)

// ───── 段落の中 ─────

/** 出力には何も残らない注釈。pandoc で、隣り合う書式を分けるのに使う。 */
export const SEPARATOR = '<!-- -->'

const MARKS: Record<string, string> = { strong: 'bold', em: 'italic', s: 'strike' }

const sameMarks = (a?: Mark[], b?: Mark[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? [])

/** 隣り合う同じ書式の文字列をつなぎ、行末の改行を出力と同じ読み方にする。 */
function tidy(nodes: Json[]): Json[] {
  const merged: Json[] = []
  for (const n of nodes) {
    const last = merged.at(-1)
    if (n.type === 'text' && last?.type === 'text' && sameMarks(n.marks, last.marks)) last.text += n.text!
    else if (n.type !== 'text' || n.text) merged.push({ ...n })
  }
  const flat = merged.map((n) => (n.type === 'text' ? n.text! : ATOM)).join('')
  let pos = 0
  for (const n of merged) {
    const length = n.type === 'text' ? n.text!.length : 1
    if (n.type === 'text' && n.text!.includes('\n')) {
      const start = pos
      n.text = n.text!.replace(/\n/g, (_, i: number) => softbreakAs(charBefore(flat, start + i), charAfter(flat, start + i + 1)))
    }
    pos += length
  }
  return merged.filter((n) => n.type !== 'text' || n.text)
}

function inlineNodes(tokens: Token[]): Json[] {
  const out: Json[] = []
  const marks: Mark[] = []
  // 斜体の中の斜体（`*a _b_ c*`）など、同じ書式が重なっていても、付けるのは1つ。
  const now = () => marks.filter((m, i) => marks.findIndex((x) => x.type === m.type) === i)
  const add = (node: Json) => out.push(marks.length ? { ...node, marks: now() } : node)
  for (const t of tokens) {
    const m = /^(strong|em|s|link)_(open|close)$/.exec(t.type)
    if (m) {
      const type = MARKS[m[1]] ?? 'link'
      if (m[2] === 'close') marks.splice(marks.findLastIndex((x) => x.type === type), 1)
      else if (type === 'link') marks.push({ type, attrs: { href: t.attrGet('href') ?? '', title: t.attrGet('title') } })
      else marks.push({ type })
      continue
    }
    switch (t.type) {
      case 'text':
      case 'text_special':
        if (t.content) add({ type: 'text', text: t.content })
        break
      case 'softbreak':
        add({ type: 'text', text: '\n' })
        break
      case 'hardbreak':
        add({ type: 'hardBreak' })
        break
      case 'code_inline':
        out.push({ type: 'text', text: t.content, marks: [...now(), { type: 'code' }] })
        break
      case 'math_inline':
        add({ type: 'mathInline', attrs: { tex: t.content } })
        break
      case 'cite':
        add({ type: 'cite', attrs: { raw: t.content } })
        break
      default:
        // 書式どうしがくっつくのを防ぐ区切り。書き出すときに、要る所へ付け直す。
        if (t.content !== SEPARATOR) add({ type: 'rawInline', attrs: { raw: t.content } })
    }
  }
  return tidy(out)
}

const env = (): Env => ({})

export function parseInline(src: string, refs: Env = env()): Json[] {
  const [token] = md.parseInline(src, refs)
  return inlineNodes(token?.children ?? [])
}

const block = (type: string, attrs: Record<string, unknown>, content?: Json[]): Json =>
  content?.length ? { type, attrs: { bid: null, ...attrs }, content } : { type, attrs: { bid: null, ...attrs } }

/** 画像だけの段落は図として扱う。 */
export function figureParts(src: string) {
  const s = src.trim()
  if (!s.startsWith('![')) return null
  const label = matching(s, 1)
  if (label < 0 || s[label + 1] !== '(') return null
  const dest = matching(s, label + 1)
  if (dest < 0) return null
  const attrs = s.slice(dest + 1).trim()
  if (attrs && !(attrs.startsWith('{') && matching(attrs, 0) === attrs.length - 1)) return null
  const href = s.slice(label + 2, dest).trim()
  if (/\s/.test(href)) return null
  return { caption: s.slice(2, label), src: href, attrs }
}

// ───── ブロック ─────

/** markdown-it は段落とみなすが、pandoc では別の意味になる書き方。原文のまま持つ。 */
const PANDOC_ONLY =
  /^(?:\+[-=:]+\+|\| |:{3,}|: |~ |\(@[\w-]*\) |#\. |\(?(?:[a-zA-Z]|[ivxIVX]+|\d+)\) |(?:[a-z]|[ivx]+)\. |[A-Z]\. {2}|\$\$|\s*-{3,}(?:\s+-{3,})+\s*$)|\n(?::|~) {1,3}\S|\n\s*-{3,}(?:\s+-{3,})*\s*(?:\n|$)|\n[ \t]*=+[ \t]*(?:\n|$)|\\begin\{|^\[\^[^\]]+\]:/

class Reader {
  readonly range = new Map<Json, [number, number]>()
  constructor(
    readonly lines: string[],
    readonly refs: Env,
  ) {}

  private raw(from: number, to: number): Json {
    const node = block('rawBlock', { text: this.lines.slice(from, to).join('\n') })
    this.range.set(node, [from, to])
    return node
  }

  /** 行の範囲をくまなく覆うブロックの列にする。どのトークンにも入らない行は原文ブロックになる。 */
  container(tokens: Token[], from: number, to: number): Json[] {
    const out: Json[] = []
    let line = from
    const fill = (until: number) => {
      while (line < until) {
        while (line < until && blank(this.lines[line])) line++
        if (line >= until) break
        const start = line
        while (line < until && !blank(this.lines[line])) line++
        out.push(this.raw(start, line))
      }
    }
    for (let i = 0; i < tokens.length; ) {
      const end = closing(tokens, i)
      const [start, stop] = tokens[i].map!
      let last = Math.min(stop, to)
      while (last > start && blank(this.lines[last - 1])) last--
      fill(start)
      const node = this.block(tokens.slice(i, end + 1), true) ?? this.raw(start, last)
      this.range.set(node, [start, last])
      out.push(node)
      line = Math.max(line, last)
      i = end + 1
    }
    fill(to)
    return out
  }

  /** 1つのブロック。扱えないものが混じっていたら null。 */
  private block(tokens: Token[], ranged: boolean): Json | null {
    const [t] = tokens
    const inner = tokens.slice(1, -1)
    switch (t.type) {
      case 'heading_open': {
        const m = /^([\s\S]*?)([ \t]*)(\{[^{}]*\})[ \t]*$/.exec(inner[0].content)
        // `章[漢字]{ruby="かんじ"}` の `{…}` は、題の最後の語に付いたもの。
        const own = m && (m[2] || !/(?:[\]`\\]|\]\([^()]*\))$/.test(m[1]))
        const attrs = own && /[#.=]|^\{-\}$/.test(m[3]) ? m[3] : ''
        const text = attrs ? m![1] : inner[0].content
        return block('heading', { level: Number(t.tag[1]), attrs }, parseInline(text, this.refs))
      }
      case 'paragraph_open': {
        const src = inner[0].content
        const fig = figureParts(src)
        if (fig) return block('figure', { src: fig.src, attrs: fig.attrs }, parseInline(fig.caption, this.refs))
        if (PANDOC_ONLY.test(src)) return null
        const content = inlineNodes(inner[0].children ?? [])
        // markdown-it は段落の頭の全角空白を削る。字下げとして書かれているので戻す。
        const lead = ranged ? /^[ \t]*(\u3000+)/.exec(this.lines[t.map![0]])?.[1] : undefined
        if (lead && !startsWith(content, lead)) content.unshift({ type: 'text', text: lead })
        return block('paragraph', {}, tidy(content))
      }
      case 'math_block':
        return block('mathBlock', { tex: t.content, attrs: t.info })
      case 'fence': {
        const info = t.info.trim()
        const text = t.content.replace(/\n$/, '')
        if (/^\{?\.?pseudocode\}?$/.test(info)) return block('pseudocode', { info, text })
        return block('codeBlock', { info }, text ? [{ type: 'text', text }] : undefined)
      }
      case 'hr':
        return block('horizontalRule', {})
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const items = this.each(inner, (item) => {
          const content = this.each(item.slice(1, -1), (child) => this.block(child, false))
          if (!content) return null
          if (content[0]?.type !== 'paragraph') content.unshift(block('paragraph', {}))
          return { type: 'listItem', content }
        })
        if (!items) return null
        const tight = !inner.some((x, i) => x.type === 'paragraph_open' && !x.hidden && inner[i + 1])
        return t.type === 'bullet_list_open'
          ? block('bulletList', { tight }, items)
          : block('orderedList', { tight, start: Number(t.attrGet('start') ?? 1) }, items)
      }
      case 'blockquote_open': {
        const content = this.each(inner, (child) => this.block(child, false))
        return content?.length ? block('blockquote', {}, content) : null
      }
      case 'div_open': {
        if (!ranged) {
          const content = this.each(inner, (child) => this.block(child, false))
          return content && block('div', { attrs: t.info, fence: t.markup }, content.length ? content : [block('paragraph', {})])
        }
        const content = this.container(inner, t.map![0] + 1, t.map![1] - 1)
        return block('div', { attrs: t.info, fence: t.markup }, content.length ? content : [block('paragraph', {})])
      }
      default:
        return null
    }
  }

  private each(tokens: Token[], f: (group: Token[]) => Json | null): Json[] | null {
    const out: Json[] = []
    for (let i = 0; i < tokens.length; ) {
      const end = closing(tokens, i)
      const node = f(tokens.slice(i, end + 1))
      if (!node) return null
      out.push(node)
      i = end + 1
    }
    return out
  }
}

const startsWith = (content: Json[], lead: string) => content[0]?.type === 'text' && content[0].text!.startsWith(lead)

function closing(tokens: Token[], i: number): number {
  if (tokens[i].nesting !== 1) return i
  let depth = 0
  for (let j = i; j < tokens.length; j++) if ((depth += tokens[j].nesting) === 0) return j
  return tokens.length - 1
}

export function parse(source: string): Parsed {
  // 改行の書き方が混ざった原稿は、行の終わりの `\r` を文字のまま持ち、触っていない行を変えない。
  const crlf = source.includes('\r\n') && !/(?<!\r)\n/.test(source)
  const text = crlf ? source.replace(/\r\n/g, '\n') : source
  const lines = text.split('\n')

  let start = 0
  if (/^---[ \t\r]*$/.test(lines[0])) {
    const end = lines.findIndex((l, i) => i > 0 && /^(?:---|\.\.\.)[ \t\r]*$/.test(l))
    if (end > 0) start = end + 1
  }
  // 行番号をずらさないよう、文書情報は空行に置き換えて読む。
  // markdown-it は `\r` だけでも改行とみなす。行の数がずれないよう、空白として読ませる。
  const body = '\n'.repeat(start) + lines.slice(start).join('\n').replaceAll('\r', ' ')
  const refs = env()
  const reader = new Reader(lines, refs)
  const content = reader.container(md.parse(body, refs), start, lines.length)
  if (start) {
    const front = block('frontmatter', { text: lines.slice(1, start - 1).join('\n') })
    reader.range.set(front, [0, start])
    content.unshift(front)
  }
  const empty = !content.some((n) => n.type !== 'frontmatter')
  if (empty) content.push(block('paragraph', {}))
  return { doc: { type: 'doc', content }, lines, crlf, range: reader.range, blank: empty }
}
