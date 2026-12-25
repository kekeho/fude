import type { Node, Schema } from '@tiptap/pm/model'
import { refKind } from './attrs'
import { isWide } from './chars'
import { parseCite } from './markdown'
import { parse, parseInline, SEPARATOR, type Json, type Mark, type Parsed } from './parse'
import { ATOM, sentenceEnds } from './sentences'
import { t } from '../i18n'

/** 読んだときのノードと原文の対。書き戻すとき、変わっていないものは原文を使う。 */
export interface Source {
  blocks: Map<string, { node: Node; src: string }>
  /** 過去の版から戻したブロックの原文。取り消しても、戻し直しても、それぞれの原文のまま書き出せるように残しておく。 */
  revived: Map<string, { node: Node; src: string }[]>
  /** 隣り合うブロックの間の行。鍵は `前のID>次のID`。端は `^親` と `$親`。 */
  gaps: Map<string, string[]>
  crlf: boolean
  /** 新しい段落を一文ごとに改行するか。その文書で多いほうに合わせる。 */
  perLine: boolean
  /** 本文のないファイルの原文と、そのときの文書。 */
  blank: { doc: Node; text: string } | null
}

export const emptySource = (): Source => ({ blocks: new Map(), revived: new Map(), gaps: new Map(), crlf: false, perLine: false, blank: null })

const gapKey = (prev: string, next: string) => `${prev}>${next}`

/** 段落IDを入れ終えた木から、編集用の文書と原文の控えを作る。 */
export function build(schema: Schema, parsed: Parsed): { doc: Node; source: Source } {
  const { lines, range } = parsed
  const doc = schema.nodeFromJSON(parsed.doc)
  doc.check()
  const source: Source = { ...emptySource(), crlf: parsed.crlf }
  let multi = 0
  let single = 0

  const visit = (parent: Node, json: Json, owner: string, from: number, to: number) => {
    let prev = `^${owner}`
    let line = from
    parent.forEach((node, _, i) => {
      const child = json.content![i]
      const r = range.get(child)
      if (!r) return
      const id = node.attrs.bid as string
      const src = lines.slice(r[0], r[1]).join('\n')
      source.blocks.set(id, { node, src })
      source.gaps.set(gapKey(prev, id), lines.slice(line, r[0]))
      if (node.type.name === 'paragraph' && sentenceEnds(node.textContent).length > 1) {
        if (src.includes('\n')) multi++
        else single++
      }
      if (node.type.name === 'div') visit(node, child, id, r[0] + 1, r[1] - 1)
      prev = id
      line = r[1]
    })
    if (!parsed.blank) source.gaps.set(gapKey(prev, `$${owner}`), lines.slice(line, to))
  }
  visit(doc, parsed.doc, '', 0, lines.length)
  source.perLine = multi > single
  if (parsed.blank) source.blank = { doc, text: lines.join('\n') }
  return { doc, source }
}

// ───── 段落の中 ─────

const WRAP: Record<string, string> = { bold: '**', italic: '*', strike: '~~' }

const hasMark = (n: Json | undefined, type: string) => !!n?.marks?.some((m) => m.type === type)
const markKey = (marks: Mark[] = []) => marks.map((m) => `${m.type}:${m.attrs?.href ?? ''}:${m.attrs?.title ?? ''}`).sort().join('|')
const text = (value: string, marks: Mark[] = []): Json => ({ type: 'text', text: value, ...(marks.length && { marks }) })

const merge = (list: Json[]): Json[] => {
  const out: Json[] = []
  for (const n of list) {
    const last = out.at(-1)
    if (n.type === 'text' && last?.type === 'text' && markKey(n.marks) === markKey(last.marks)) last.text += n.text!
    else if (n.type !== 'text' || n.text) out.push({ ...n })
  }
  return out
}

/** 書式の端の空白を書式の外に出し（`**語 **` は太字にならない）、段落の両端の空白を落とす。 */
export function normalizeInline(list: Json[]): Json[] {
  // コードの書式は文字にしか付けられない。
  const src = merge(list.map((n) => (n.type !== 'text' && hasMark(n, 'code') ? { ...n, marks: n.marks!.filter((m) => m.type !== 'code') } : n)))
  const out: Json[] = []
  src.forEach((n, i) => {
    if (n.type !== 'text' || hasMark(n, 'code') || !n.marks?.some((m) => m.type in WRAP)) return void out.push(n)
    const [, lead, core, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(n.text!)!
    const shared = (side: Json | undefined) => n.marks!.filter((m) => !(m.type in WRAP) || hasMark(side, m.type))
    if (lead) out.push(text(lead, shared(src[i - 1])))
    if (core) out.push(text(core, n.marks))
    if (tail) out.push(text(tail, shared(src[i + 1])))
  })
  const merged = merge(out)
  const first = merged[0]
  if (first?.type === 'text' && !hasMark(first, 'code')) first.text = first.text!.replace(/^[ \t\n]+/, '')
  const last = merged.at(-1)
  if (last?.type === 'text' && !hasMark(last, 'code')) last.text = last.text!.replace(/[ \t\n]+$/, '')
  return merged.filter((n) => n.type !== 'text' || n.text)
}

/** 文の切れ目に改行を入れる。読み直したときに空白が増減しない所だけ。 */
function breakLines(list: Json[]): Json[] {
  const flat = list.map((n) => n.text ?? ATOM).join('')
  const cuts = new Map<number, number>()
  // 句点のすぐ後ろの索引の指定と脚注は、前の文に付ける。
  const trailing = new Set<number>()
  list.reduce((at, n) => {
    if (n.type === 'rawInline' && /^(?:\\index\{|\[\^|\^\[)/.test(n.attrs!.raw as string)) trailing.add(at)
    return at + (n.text?.length ?? 1)
  }, 0)
  for (const sentence of sentenceEnds(flat)) {
    let end = sentence
    while (trailing.has(end)) end++
    const spaces = /^ */.exec(flat.slice(end))![0].length
    const next = flat[end + spaces]
    if (next === undefined) continue
    const joined = isWide(flat[end - 1]) && isWide(next)
    if (spaces === 0 ? joined : spaces === 1 && !joined) cuts.set(end, spaces)
  }
  const out: Json[] = []
  let start = 0
  list.forEach((n, i) => {
    if (n.type !== 'text' || hasMark(n, 'code')) out.push(n)
    else {
      let from = 0
      for (let at = 0; at < n.text!.length; at++) {
        const spaces = cuts.get(start + at)
        if (spaces === undefined) continue
        out.push(text(n.text!.slice(from, at), n.marks))
        out.push(text('\n', at > 0 ? n.marks : n.marks?.filter((m) => hasMark(list[i - 1], m.type))))
        from = at + spaces
      }
      out.push(text(n.text!.slice(from), n.marks))
    }
    start += n.text?.length ?? 1
  })
  return merge(out)
}

function codeSpan(s: string) {
  const longest = Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  const pad = /^`|`$|^ .* $/.test(s) ? ' ' : ''
  return fence + pad + s + pad + fence
}

function closeMark(m: Mark) {
  if (m.type !== 'link') return WRAP[m.type]
  const href = String(m.attrs!.href)
  const dest = /[\s()<>]/.test(href) ? `<${href}>` : href
  return m.attrs!.title ? `](${dest} "${String(m.attrs!.title).replace(/"/g, '\\"')}")` : `](${dest})`
}

/** 相互参照は、直前や直後が仮名でも効く角括弧つきにする。 */
function safeCite(raw: string) {
  const { items, textual } = parseCite(raw)
  if (!textual || items.length !== 1) return raw
  const { key, suppress, suffix } = items[0]
  if (suppress) return `[${raw}]`
  return refKind(key) ? `[@${key}]` : `@{${key}}${suffix ? ` ${suffix}` : ''}`
}

/** 前の要素とつながって、別のものに読まれるか。`[@a][@b]` や `\LaTeX` の後ろの文字、並んだコードなど。 */
function sticks(before: Json | undefined, piece: string): boolean {
  if (!before) return false
  if (before.type === 'text' && !hasMark(before, 'code')) return piece.startsWith('@') && /[\p{L}\p{N}.-]$/u.test(before.text!)
  if (hasMark(before, 'code')) return piece.startsWith('`')
  const raw = String(before.attrs?.raw ?? '')
  if (before.type === 'cite') return /^[[({]/.test(piece)
  if (raw.startsWith('^[')) return /^[[(]/.test(piece)
  return raw.startsWith('\\') && (/^[[{]/.test(piece) || (/[A-Za-z]$/.test(raw) && /^[A-Za-z]/.test(piece)))
}

function render(list: Json[], escape: boolean, separate: boolean): string {
  // 「3~5個、7~9個」は、本では「5個、7」が下付きになる。`~` や `^` が2つ以上あれば、逃がす。
  // 「`」も、本では数の違うものどうしが組になって、コードになることがある。
  const letters = list.map((n) => (n.type === 'text' && !hasMark(n, 'code') ? n.text : ' ')).join('')
  const pairs = ['~', '^', '`', '*'].filter((c) => letters.split(c).length > 2).map((c) => `\\${c}`).join('')
  const least = new RegExp(`\\\\|<(?=!--)|@(?=\\*)${pairs && `|[${pairs}]`}`, 'g')
  const run = (m: Mark, from: number) => {
    let n = from
    while (hasMark(list[n], m.type)) n++
    return n
  }
  const same = (a: Mark, b: Mark) => markKey([a]) === markKey([b])
  const write = (n: Json): string => {
    if (n.type === 'mathInline') return `$${n.attrs!.tex}$`
    if (n.type === 'hardBreak') return '\\\n'
    if (n.type !== 'text') return escape && n.type === 'cite' ? safeCite(String(n.attrs!.raw)) : String(n.attrs!.raw)
    if (hasMark(n, 'code')) return codeSpan(n.text!)
    // `<!--` は、逃がさないと、どこか後ろの `-->` まで本から消える。
    return n.text!.replace(escape ? /[\\`*_[\]$@~^<{}&]/g : least, '\\$&')
  }
  let out = ''
  let active: Mark[] = []
  const closeTo =(keep: number) => {
    for (const m of active.slice(keep).reverse()) out += closeMark(m)
    active = active.slice(0, keep)
  }
  list.forEach((n, i) => {
    const want = (n.marks ?? []).filter((m) => m.type !== 'code')
    let keep = 0
    while (keep < active.length && want.some((m) => same(m, active[keep]))) keep++
    const closing = active.slice(keep).some((m) => m.type in WRAP)
    closeTo(keep)
    const fresh = want.filter((m) => !active.some((a) => same(a, m))).sort((a, b) => run(b, i) - run(a, i))
    if (separate && closing && fresh.some((m) => m.type in WRAP)) out += SEPARATOR
    // $x$2 は数式と読まれない。
    if (separate && list[i - 1]?.type === 'mathInline' && out.endsWith('$') && /^\d/.test(n.text ?? '')) out += SEPARATOR
    // 「!」の直後のリンクは、画像と読まれる。
    if (fresh[0]?.type === 'link' && /(?<!\\)!$/.test(out)) out = `${out.slice(0, -1)}\\!`
    for (const m of fresh) out += m.type === 'link' ? '[' : WRAP[m.type]
    active.push(...fresh)
    const piece = write(n)
    if (separate && !fresh.length && (closing ? piece.startsWith('@') : sticks(list[i - 1], piece))) out += SEPARATOR
    out += piece
  })
  closeTo(0)
  return out
}

/** 行頭が見出しや箇条書きの記号に読まれないようにする。 */
const guardLines = (s: string) =>
  s.replace(/^([ \t]*)(?:(\d+)(?=[.)])|([#>+\-|:=]|~(?=[ \t]|$)))/gm, (_, sp: string, num?: string, sign?: string) => (num ? `${sp}${num}\\` : `${sp}\\${sign}`))
    // `[注]: 本文` は、リンクの宛先の定義と読まれて、段落ごと本から消える。文献から始まるものは別。
    .replace(/^([ \t]*\[(?!@)[^\]\n]*\]):/gm, '$1\\:')
    // `(a)` だけの行は、番号の付いたリストになる。
    .replace(/^([ \t]*)(\(?)([A-Za-z]|[ivxIVX]+|\d+|@[\w-]*)\)(?=[ \t]*$)/gm, (_, sp: string, p: string, x: string) => (p ? `${sp}\\(${x})` : `${sp}${x}\\)`))

/** それでも別のものに読まれるときの逃がし方。`(a) …` や、題の終わりの `#` など、めったにないもの。片方が効いてもう片方が壊れることがあるので、別々にも試す。 */
const guardHead = (s: string) =>
  s
    // `a. …` や `p. 12 …` は、番号の付いたリストになる。
    .replace(/^([ \t]*)([a-z]|[ivx]+|[A-Z](?= {2}|\. {2}))\.(?=[ \t])/gm, '$1$2\\.')
    .replace(/^([ \t]*)(\(?)([A-Za-z]|[ivxIVX]+|\d+|@[\w-]*)\)(?= )/gm, (_, sp: string, p: string, x: string) => (p ? `${sp}\\(${x})` : `${sp}${x}\\)`))
    .replace(/^([ \t]*)([~`*$])/gm, '$1\\$2')
const guardTail = (s: string) => s.replace(/#(#*)$/, '\\#$1')
const GUARDS = [guardLines, (s: string) => guardTail(guardLines(s)), (s: string) => guardHead(guardLines(s)), (s: string) => guardTail(guardHead(guardLines(s)))]

/** 書き方の候補。素直なものから試す。 */
export const FORMS = [
  { lines: true, escape: false, separate: false },
  { lines: true, escape: true, separate: false },
  { lines: true, escape: false, separate: true },
  { lines: true, escape: true, separate: true },
  { lines: false, escape: true, separate: true },
]

/**
 * 段落の中身を書き出す。まず記号をそのまま書き、読み直して同じになればそれを使う。
 * 違ったら、記号を `\` で逃がしたり、くっつく書式の間に区切りを入れたりする。
 */
export function inlineToQmd(content: Json[], perLine = false, fits: (s: string) => boolean = () => true, forms = FORMS): string {
  const list = normalizeInline(content)
  const want = JSON.stringify(list.map(canonical))
  const broken = perLine ? breakLines(list) : list
  // 太字などの中に裸の * や、語の切れ目の _、終わりの @ があると、pandoc は書式と読まない。
  const starred = list.some((n) => n.marks?.some((m) => m.type in WRAP)) && list.some((n) => n.type === 'text' && !hasMark(n, 'code') && /[*~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|@$/u.test(n.text!))
  let result = ''
  /** どれも合わなかったときに使う、行頭の記号だけを守った書き方。 */
  let plain = ''
  /** 中身は合っているが、ブロックとしては別のものに読まれるもの。ほかになければ、これを使う。 */
  let close: string | null = null
  for (const guard of GUARDS)
    for (const { lines, escape, separate } of forms) {
      if (starred && !escape) continue
      result = guard(render(lines ? broken : list, escape, separate))
      if (guard === guardLines) plain = result
      if (JSON.stringify(normalizeInline(parseInline(result)).map(canonical)) !== want) continue
      if (fits(result)) return result
      close ??= result
    }
  return close ?? plain
}

/** ブロックとして読み直しても、同じ種類で同じ中身か。段落の頭の ``` や * が、別のものに化けていないかを見る。 */
function reads(qmd: string, type: string, content: Json[], attrs = ''): boolean {
  const [block, ...rest] = parse(qmd).doc.content!
  if (rest.length) return false
  // 画像だけの段落は、読み直すと図になる。
  if (type === 'paragraph' && block.type === 'figure') return true
  // 続いた空白や改行の数は、読み直すと変わることがある。それは同じとみなす。
  const plain = (list: Json[]) => JSON.stringify(normalizeInline(list).map(canonical)).replace(/(?:\\n|\s)+/g, ' ')
  return block.type === type && (block.attrs?.attrs ?? '') === attrs && plain(block.content ?? []) === plain(content)
}

// ───── 比較 ─────

/** `@thm-x`、`@{thm-x}`、`[@thm-x]` は出力が同じ。 */
const canonicalCite = (raw: string) => {
  const { items, textual } = parseCite(raw)
  if (textual && items.length === 1 && refKind(items[0].key) && !items[0].suppress) return `[@${items[0].key}]`
  return raw.replace(/@\{([^{}]+)\}/g, '@$1')
}

const INLINE = new Set(['paragraph', 'heading', 'figure'])

/**
 * 空の段落は Markdown では表せない。書き始めたばかりの空の式も、まだ何でもない。
 * 中身のあるブロックが一つでもあれば、書き出さず、比べもしない。箇条書きの項目の頭だけは要る。
 */
function written(parent: Json): Json[] {
  const all = parent.content ?? []
  const blank = (n: Json, i: number) =>
    n.type === 'mathBlock' ? !n.attrs!.attrs && !String(n.attrs!.tex).trim() : n.type === 'paragraph' && !(parent.type === 'listItem' && i === 0 && all[1]?.type !== 'paragraph') && !normalizeInline(n.content ?? []).length
  const kept = all.filter((n, i) => !blank(n, i))
  return kept.length ? kept : all.slice(0, 1)
}

/**
 * 項目の間を空けない箇条書きか。段落が続く項目などは、空けないと1つの段落につながる。中に空ける箇条書きがあれば、外も空ける。
 * 空けようのない1行だけのものは、空けない扱いにする。
 */
function isTight(list: Json): boolean {
  const items = (list.content ?? []).map(written)
  if (!items.every((x) => x[0].type === 'paragraph' && (x.length === 1 || (x.length === 2 && /List$/.test(x[1].type) && isTight(x[1]))))) return false
  // 空の項目や、1以外の番号から始まるものは、空けないと、すぐ上の行の続きに読まれる。
  const runsOn = (inner: Json) => (inner.type === 'orderedList' && Number(inner.attrs!.start ?? 1) !== 1) || !normalizeInline(written(inner.content![0])[0].content ?? []).length
  if (items.some((x) => x.length === 2 && runsOn(x[1]))) return false
  return (items.length === 1 && items[0].length === 1) || !!list.attrs!.tight
}

/** 段落IDや、出力に出ない違いを落とした形。 */
export function canonical(json: Json): unknown {
  const { bid: _bid, fence: _fence, ...attrs } = json.attrs ?? {}
  if (/List$/.test(json.type)) attrs.tight = isTight(json)
  if (json.type === 'cite') attrs.raw = canonicalCite(String(attrs.raw))
  const content = INLINE.has(json.type) ? normalizeInline(json.content ?? []) : written(json)
  return [json.type, attrs, json.text ?? '', markKey(json.marks), content.map(canonical)]
}

/** 書き出した原稿を読み直して、編集中の文書と同じになるか。 */
export function faithful(doc: Node, qmd: string): boolean {
  return JSON.stringify(canonical(parse(qmd).doc)) === JSON.stringify(canonical(doc.toJSON() as Json))
}

// ───── ブロック ─────

const indent = (s: string, prefix: string, first = prefix) =>
  s
    .split('\n')
    .map((l, i) => (l || i === 0 ? (i === 0 ? first : prefix) + l : prefix.trimEnd()))
    .join('\n')

const longestRun = (s: string, re: RegExp, least: number) => Math.max(least, ...[...s.matchAll(re)].map((m) => m[1].length))

const inline = (node: Node) => ((node.toJSON() as Json).content ?? []) as Json[]

function blockToQmd(node: Node, source: Source): string {
  const a = node.attrs
  switch (node.type.name) {
    case 'frontmatter':
      return `---\n${a.text}\n---`
    case 'heading': {
      // 終わりの # は、本では見出しの閉じ記号とみなされて消える。「C#」が「C」になる。
      const line = (s: string) => `${'#'.repeat(a.level)} ${s.replace(/\\?\n/g, ' ').replace(/(?<!\\)#(?=#*$)/g, '\\#')}${a.attrs ? ` ${a.attrs}` : ''}`.trimEnd()
      return line(inlineToQmd(inline(node), false, (s) => !s || reads(line(s), 'heading', inline(node), a.attrs ?? '')))
    }
    case 'paragraph': {
      const original = source.blocks.get(a.bid)
      const known = original && sentenceEnds(original.node.textContent).length > 1
      return inlineToQmd(inline(node), known ? original.src.includes('\n') : source.perLine, (s) => !s || reads(s, 'paragraph', inline(node)))
    }
    case 'figure': {
      // `![^…]` は、脚注の印と読まれて、図にならない。
      // 先頭に置いた本物の脚注や上付きは、そのままにする。
      const start = (s: string) => (normalizeInline(inline(node))[0]?.type === 'text' ? s.replace(/^\^/, '\\^') : s)
      // 説明の中の角括弧が釣り合っていないと、図として読まれない。
      return `![${start(inlineToQmd(inline(node), false, (s) => parse(`![${s}](x)`).doc.content![0].type === 'figure'))}](${a.src})${a.attrs}`
    }
    case 'mathBlock': {
      // 空の行があると、そこで式が切れる。
      const tex = String(a.tex).split('\n').filter((l) => l.trim()).join('\n')
      return `$$\n${tex ? `${tex}\n` : ''}$$${a.attrs ? ` ${a.attrs}` : ''}`
    }
    case 'pseudocode':
    case 'codeBlock': {
      const body = node.type.name === 'codeBlock' ? node.textContent : a.text
      const fence = '`'.repeat(longestRun(body, /^\s*(`+)/gm, 2) + 1)
      return `${fence}${a.info}\n${body ? `${body}\n` : ''}${fence}`
    }
    case 'horizontalRule':
      return '---'
    case 'rawBlock':
      return a.text
    case 'blockquote':
      return indent(stacked(node, source, false), '> ')
    case 'bulletList':
    case 'orderedList': {
      const items: string[] = []
      const tight = isTight(node.toJSON() as Json)
      node.forEach((item, _, i) => {
        const marker = node.type.name === 'bulletList' ? '- ' : `${a.start + i}. `
        items.push(indent(stacked(item, source, tight), ' '.repeat(marker.length), marker))
      })
      return items.join(tight ? '\n' : '\n\n')
    }
    case 'div': {
      const fence = a.fence || ':'.repeat(Math.max(3, longestRun(node.textContent, /^(:{3,})/gm, 2) + 1))
      return [`${fence} ${a.attrs}`, ...container(node, source, a.bid), ':'.repeat(fence.length)].join('\n')
    }
    default:
      throw new Error(t('保存できないブロックです: {name}', { name: node.type.name }))
  }
}

/** ブロック1つの Markdown。変わっていなければ原文のまま。 */
export function blockQmd(node: Node, source: Source): string {
  const id = node.attrs.bid as string
  const known = [source.blocks.get(id), ...(source.revived.get(id) ?? [])].find((k) => k?.node.eq(node))
  return known?.src ?? blockToQmd(node, source)
}

/** 書き出す子を順に渡す。 */
function eachWritten(parent: Node, f: (node: Node) => void) {
  const json = parent.toJSON() as Json
  const kept = new Set(written(json))
  parent.forEach((node, _, i) => kept.has(json.content![i]) && f(node))
}

/** 箇条書きや引用の中。ここは原文の控えがない。 */
function stacked(parent: Node, source: Source, tight: boolean): string {
  const parts: string[] = []
  eachWritten(parent, (child) => void parts.push(blockToQmd(child, { ...source, perLine: false })))
  return parts.join(tight ? '\n' : '\n\n')
}

/** 最上位と `:::` の中。変わっていないブロックと、その間の行は原文のまま出す。 */
function container(parent: Node, source: Source, owner: string): string[] {
  const out: string[] = []
  let prev = `^${owner}`
  eachWritten(parent, (node) => {
    const id = node.attrs.bid as string
    out.push(...(source.gaps.get(gapKey(prev, id)) ?? (prev === `^${owner}` ? [] : [''])))
    out.push(blockQmd(node, source))
    prev = id
  })
  out.push(...(source.gaps.get(gapKey(prev, `$${owner}`)) ?? (owner === '' ? [''] : [])))
  return out
}

/** 囲みの中身だけを Markdown にする。変わっていなければ原文のまま。 */
export const innerQmd = (div: Node, source: Source) => container(div, source, div.attrs.bid).join('\n').trim()

export function serialize(doc: Node, source: Source): string {
  let out = source.blank?.doc.eq(doc) ? source.blank.text : container(doc, source, '').join('\n')
  // 区切り線で始まる原稿にもう1本線があると、あいだの文が文書の設定と読まれて消える。同じ区切り線の、別の書き方にする。
  if (doc.firstChild?.type.name !== 'frontmatter') out = out.replace(/^---(?=[ \t\r]*\n(?:[\s\S]*\n)?(?:---|\.\.\.)[ \t\r]*(?:\n|$))/, '***')
  return source.crlf ? out.replace(/\n/g, '\r\n') : out
}

/** 選んだ範囲などを Markdown にする。原文の控えは使わない。 */
export const toQmd = (parent: Node) => stacked(parent, emptySource(), false)
