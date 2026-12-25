import type { Node } from '@tiptap/pm/model'
import { isMap, isSeq, parse as parseYaml, parseDocument } from 'yaml'
import { resolvePath } from '../qmd/paths'

/** 表記のルール。textlint の prh と同じファイル（`prh.yml`）を読む。 */
export interface Term {
  expected: string
  pattern: RegExp
  /** なぜそう書くか。ルールの `prh`。 */
  note: string
  /** 一覧に出す、元の書き方。 */
  from: string
  /** 書いてあるファイルと、その中の何番目のルールか。 */
  file?: string
  at?: number
}

/** 本文の中の、ルールと違う書き方。位置は段落の中の、文字の番号。 */
export interface Slip {
  from: number
  to: number
  term: Term
  /** いまの書き方と、直した書き方。 */
  now: string
  fixed: string
}

export const TERMS_FILE = 'prh.yml'
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')

function toRegExp(pattern: string): RegExp | null {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(pattern)
  const flags = [...new Set(`${m?.[2] ?? ''}gmu`)].filter((f) => f !== 'y').join('')
  const source = m ? m[1] : escape(pattern)
  if (!source) return null
  try {
    return new RegExp(source, flags)
  } catch {
    try {
      // `u` を付けると読めない書き方もある。
      return new RegExp(source, flags.replace('u', ''))
    } catch {
      return null
    }
  }
}

/** 書き方を示さず `expected` だけのルールは、全角と半角、大文字と小文字の違いを直す。 */
function loose(expected: string): RegExp | null {
  if (!/[a-z0-9]/i.test(expected)) return null
  const each = [...expected].map((c) => (/[a-z0-9]/i.test(c) ? `[${[...new Set([c.toLowerCase(), c.toUpperCase()])].flatMap((x) => [x, String.fromCharCode(x.charCodeAt(0) + 0xfee0)]).join('')}]` : escape(c)))
  return new RegExp(each.join(''), 'gmu')
}

/** `prh.yml` を読む。書きかけのルールは飛ばす。`imports` は、ほかに読むファイル。 */
export function readTerms(yaml: string): { terms: Term[]; imports: string[] } {
  let raw: { rules?: unknown; imports?: unknown } | null
  try {
    raw = parseYaml(yaml) as typeof raw
  } catch {
    return { terms: [], imports: [] }
  }
  const terms: Term[] = []
  for (const [at, rule] of (Array.isArray(raw?.rules) ? raw.rules : []).entries()) {
    if (typeof rule === 'string') {
      const pattern = loose(rule)
      if (pattern) terms.push({ expected: rule, pattern, note: '', from: '', at })
      continue
    }
    if (typeof rule?.expected !== 'string') continue
    const { expected } = rule as { expected: string }
    const given = [rule.pattern ?? rule.patterns ?? []].flat().filter((p) => typeof p === 'string' && p) as string[]
    const note = typeof rule.prh === 'string' ? rule.prh : ''
    const patterns = given.length ? given.map((p) => ({ from: p, pattern: toRegExp(p) })) : [{ from: '', pattern: loose(expected) }]
    for (const { from, pattern } of patterns) {
      if (!pattern) continue
      const bounded = rule.options?.wordBoundary ? new RegExp(`\\b(?:${pattern.source})\\b`, pattern.flags) : pattern
      terms.push({ expected, pattern: bounded, note, from, at })
    }
  }
  const imports = [raw?.imports ?? []].flat().flatMap((x) => (typeof x === 'string' ? [x] : typeof (x as { path?: unknown })?.path === 'string' ? [(x as { path: string }).path] : []))
  return { terms, imports }
}

/** 本のルールを、textlint の設定が指すファイルから集める。設定がなければ、本のフォルダの `prh.yml`。 */
export async function loadTerms(read: (path: string) => Promise<string | null>): Promise<Term[]> {
  let first = [TERMS_FILE]
  for (const name of ['.textlintrc.json', '.textlintrc', '.textlintrc.yml', '.textlintrc.yaml']) {
    const text = await read(name).catch(() => null)
    if (text === null) continue
    try {
      const { rules } = parseYaml(text) as { rules?: { prh?: { rulePaths?: string[] } } }
      if (rules?.prh?.rulePaths?.length) first = rules.prh.rulePaths.map((p) => resolvePath(name, p) ?? p)
    } catch {
      // 書きかけの設定
    }
    break
  }
  const out: Term[] = []
  const seen = new Set<string>()
  const visit = async (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    const text = await read(path).catch(() => null)
    if (text === null) return
    const { terms, imports } = readTerms(text)
    out.push(...terms.map((x) => ({ ...x, file: path })))
    for (const more of imports) await visit(resolvePath(path, more) ?? more)
  }
  for (const path of first) await visit(path)
  return out
}

/** 数式や参照を1文字の印に替えた、段落の文字。文字の番号が、そのまま段落の中の位置になる。 */
const HOLE = '\ufffc'
function letters(node: Node): string {
  let text = ''
  node.forEach((child) => {
    // コードの中は、決まった綴りのまま。
    text += child.isText && !child.marks.some((m) => m.type.name === 'code') ? child.text! : HOLE.repeat(child.nodeSize)
  })
  return text
}

const known = new WeakMap<Term[], WeakMap<Node, Slip[]>>()
/** 段落の中の、ルールと違う書き方。前から順に、重ならないように。 */
export function slipsIn(node: Node, terms: Term[]): Slip[] {
  if (!terms.length || !node.isTextblock || node.type.spec.code || !node.content.size) return []
  let cache = known.get(terms)
  if (!cache) known.set(terms, (cache = new WeakMap()))
  let slips = cache.get(node)
  if (slips) return slips
  slips = []
  const text = letters(node)
  for (const term of terms) {
    for (const m of text.matchAll(term.pattern)) {
      const fixed = m[0].replace(new RegExp(term.pattern.source, term.pattern.flags.replace('g', '')), term.expected)
      // `サーバ` のような部分一致のルールは、直した形の中にも当たる。もう直っている所は挙げない。
      const near = text.slice(Math.max(0, m.index - fixed.length), m.index + fixed.length)
      const done = fixed.includes(m[0]) && [...near.matchAll(new RegExp(escape(fixed), 'gu'))].some((x) => {
        const at = Math.max(0, m.index - fixed.length) + x.index
        return at <= m.index && at + fixed.length >= m.index + m[0].length
      })
      if (!m[0] || m[0] === fixed || m[0].includes(HOLE) || done) continue
      slips.push({ from: m.index, to: m.index + m[0].length, term, now: m[0], fixed })
    }
  }
  slips.sort((a, b) => a.from - b.from || b.to - a.to)
  slips = slips.filter((s, i, all) => !all.slice(0, i).some((x) => x.to > s.from))
  cache.set(node, slips)
  return slips
}

/** 文書の中の、ルールと違う書き方。位置は文書の中の位置。 */
export function slipsOf(doc: Node, terms: Term[]): (Slip & { block: string | null })[] {
  const out: (Slip & { block: string | null })[] = []
  if (!terms.length) return out
  doc.descendants((node, pos) => {
    if (!node.isBlock) return false
    if (!node.isTextblock) return true
    for (const s of slipsIn(node, terms)) out.push({ ...s, from: pos + 1 + s.from, to: pos + 1 + s.to, block: node.attrs.bid })
    return false
  })
  return out
}

/** 句読点のように、1文字を1文字に替えるだけのルール。打ったときに替えられる。 */
export function marksOf(terms: Term[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const t of terms) if ([...t.from].length === 1 && [...t.expected].length === 1 && !/[\p{L}\p{N}]/u.test(t.from + t.expected)) out.set(t.from, t.expected)
  return out
}

/** ルールを1つ書き足す。前からある行には触らない。 */
export function addTerm(yaml: string | null, expected: string, from: string): string {
  const quote = (s: string) => (/^[\p{L}\p{N}][\p{L}\p{N} ]*$/u.test(s) && !/^(true|false|null|yes|no|on|off|[\d.]+)$/i.test(s) ? s : `'${s.replace(/'/g, "''")}'`)
  const rule = `  - expected: ${quote(expected)}\n    pattern: ${quote(from)}\n`
  if (yaml === null || !yaml.trim()) return `version: 1\nrules:\n${rule}`
  const text = yaml.endsWith('\n') ? yaml : `${yaml}\n`
  const head = /^rules:[ \t]*(#.*)?$/m.exec(text)
  if (!head) return /^rules:/m.test(text) ? '' : `${text}rules:\n${rule}`
  // `rules` の並びの終わり。次の見出しか、ファイルの終わりの前。
  const start = head.index + head[0].length + 1
  const next = /^[^\s#-]/m.exec(text.slice(start))
  const end = next ? start + next.index : text.length
  // 字下げは、前のルールに合わせる。
  const indent = /^([ \t]*)- /m.exec(text.slice(start, end))?.[1] ?? '  '
  const body = text.slice(0, end).replace(/\n*$/, '\n')
  return body + rule.replace(/^ {2}/gm, indent) + (next ? `\n${text.slice(end)}` : '')
}

/** ルールを1つ消す。ほかのルールと注釈には触らない。消せない書き方なら null。 */
export function dropTerm(yaml: string, at: number): string | null {
  const doc = parseDocument(yaml)
  const rules = !doc.errors.length && isMap(doc.contents) ? doc.get('rules') : null
  if (!isSeq(rules) || rules.flow || !rules.items[at]) return null
  const line = (i: number) => yaml.lastIndexOf('\n', (rules.items[i] as { range: [number, number, number] }).range[0] - 1) + 1
  const last = at === rules.items.length - 1
  const stop = yaml.indexOf('\n', (rules.items[at] as { range: [number, number, number] }).range[1] - 1)
  const end = last ? (stop < 0 ? yaml.length : stop + 1) : line(at + 1)
  const after = yaml.slice(0, line(at)) + yaml.slice(end)
  const want = (parseYaml(yaml) as { rules: unknown[] }).rules.filter((_, i) => i !== at)
  return JSON.stringify((parseYaml(after) as { rules?: unknown } | null)?.rules ?? []) === JSON.stringify(want) ? after : null
}

/** 正規表現で書いたルールを、読める形にする。`/サーバ(?!ー)/` は「サーバ」。読めない形なら、そのまま。 */
export function readable(from: string): string[] {
  const body = /^\/(.*)\/[a-z]*$/s.exec(from)?.[1]
  if (body === undefined) return from ? [from] : []
  const words = body.replace(/\(\?<?[!=][^()]*\)/g, '').split('|')
  return words.every((w) => w && !/[\\()[\]{}*+?.^$]/.test(w)) ? words : [from]
}
