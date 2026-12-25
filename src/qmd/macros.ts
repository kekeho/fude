import { parse as parseYaml } from 'yaml'

/** KaTeX のマクロ展開器に渡す関数の形。 */
interface MacroToken {
  text: string
  constructor: new (text: string) => MacroToken
}
interface MacroContext {
  macros: { set(name: string, value: unknown): void }
  consumeSpaces(): void
  future(): MacroToken
  consumeArgs(numArgs: number, delimiters?: string[][]): MacroToken[][]
}
export type MacroFn = (context: MacroContext) => string | { tokens: MacroToken[]; numArgs: number }
export type MacroValue = string | MacroFn
export type Macros = Record<string, MacroValue>

/** 読み込めなかったマクロ定義。 */
export interface UnreadMacro {
  /** 定義のファイル。 */
  file?: string
  /** 1始まりの行番号。 */
  line: number
  /** 命令の名前（取れれば `\foo` の形）。 */
  name: string
  /** 定義のある行。 */
  source: string
}

/** 本の設定に名前の出てくる `.tex`。記号の命令が書いてある。 */
export function texFiles(quarto: string | null): string[] {
  const out = new Set<string>()
  const walk = (x: unknown) => {
    if (typeof x === 'string') void (/^[^\s\\{}]+\.tex$/.test(x) && out.add(x))
    else if (x && typeof x === 'object') Object.values(x).forEach(walk)
  }
  try {
    walk(parseYaml(quarto ?? ''))
  } catch {
    // 書きかけの設定ファイル
  }
  return [...out]
}

/** `{` から、対になる `}` の次まで。 */
function group(text: string, from: number): { body: string; end: number } | null {
  let at = from
  while (/\s/.test(text[at] ?? '')) at++
  if (text[at] !== '{') return null
  let depth = 0
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}' && !--depth) return { body: text.slice(at + 1, i), end: i + 1 }
  }
  return null
}

/** `[` から、対になる `]` の次まで。波括弧の中の `]` は無視する。 */
function bracket(text: string, from: number): { body: string; end: number } | null {
  let at = from
  while (/\s/.test(text[at] ?? '')) at++
  if (text[at] !== '[') return null
  let depth = 0
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}' && depth > 0) depth--
    else if (text[i] === ']' && depth === 0) return { body: text.slice(at + 1, i), end: i + 1 }
  }
  return null
}

/** 全体が1組の `{…}` で囲まれていれば外す（TeX の区切り引数の規則）。 */
function unwrap(s: string): string {
  const inner = s.startsWith('{') ? group(s, 0) : null
  return inner && inner.end === s.length ? inner.body : s
}

/** 省略できる第1引数を持つ命令を、KaTeX で展開できる関数にする。 */
function optionalMacro(name: string, defaultVal: string, body: string): MacroFn {
  const safe = name.slice(1).replace(/[^A-Za-z@]/g, (c) => `x${c.charCodeAt(0).toString(16)}x`)
  const helper = `\\fude@opt@${safe}`
  const fallback = unwrap(defaultVal)
  return (ctx) => {
    ctx.macros.set(helper, body)
    ctx.consumeSpaces()
    if (ctx.future().text === '[') {
      const [opt] = ctx.consumeArgs(1, [['['], [']']])
      const Token = ctx.future().constructor
      return {
        tokens: [new Token('}'), ...opt, new Token('{'), new Token(helper)],
        numArgs: 0,
      }
    }
    return `${helper}{${fallback}}`
  }
}

const DEF_HEAD = /(?<!\\)\\(newcommand|renewcommand|providecommand|DeclareMathOperator|DeclareRobustCommand|NewDocumentCommand|RenewDocumentCommand|ProvideDocumentCommand|DeclareDocumentCommand|gdef|edef|xdef|def)(?![A-Za-z@])(\*?)/g
const NAME_AT = /^\s*(?:\{\s*(\\[A-Za-z@]+|\\.)\s*\}|(\\[A-Za-z@]+|\\.))/
const ARGS_AT = /^\s*\[\s*(\d+)\s*\]/

/** `\newcommand` などの定義を読み、KaTeX に渡す表と、読めなかった定義の一覧を返す。 */
export function parseMacros(tex: string): { macros: Macros; unread: UnreadMacro[] } {
  const lines = tex.split('\n')
  const text = tex.replace(/(?<!\\)%.*$/gm, '')
  const macros: Macros = {}
  const unread: UnreadMacro[] = []
  const lineOf = (at: number) => text.slice(0, at).split('\n').length
  const addUnread = (at: number, name: string) => {
    const line = lineOf(at)
    unread.push({ line, name, source: (lines[line - 1] ?? '').trim() })
  }
  let lastEnd = 0
  for (const m of text.matchAll(DEF_HEAD)) {
    const start = m.index
    if (start < lastEnd) continue
    const cmd = m[1]
    const star = m[2]
    let pos = start + m[0].length
    const nm = NAME_AT.exec(text.slice(pos))
    const name = nm ? (nm[1] ?? nm[2]) : ''
    if (cmd !== 'newcommand' && cmd !== 'renewcommand' && cmd !== 'providecommand' && cmd !== 'DeclareMathOperator') {
      addUnread(start, name || `\\${cmd}`)
      continue
    }
    if (!nm) {
      addUnread(start, `\\${cmd}${star}`)
      continue
    }
    pos += nm[0].length
    if (cmd === 'DeclareMathOperator') {
      const body = group(text, pos)
      if (!body) {
        addUnread(start, name)
        continue
      }
      macros[name] = `\\operatorname${star}{${body.body}}`
      lastEnd = body.end
      continue
    }
    let argc = 0
    let opt: { body: string; end: number } | null = null
    const am = ARGS_AT.exec(text.slice(pos))
    if (am) {
      argc = Number(am[1])
      pos += am[0].length
      if (argc > 9) {
        addUnread(start, name)
        continue
      }
      let next = pos
      while (/\s/.test(text[next] ?? '')) next++
      if (text[next] === '[') {
        opt = bracket(text, next)
        if (!opt || argc < 1) {
          addUnread(start, name)
          continue
        }
        pos = opt.end
      }
    }
    const body = group(text, pos)
    if (!body) {
      addUnread(start, name)
      continue
    }
    macros[name] = opt ? optionalMacro(name, opt.body, body.body) : body.body
    lastEnd = body.end
  }
  return { macros, unread }
}

/** `\newcommand` などの定義を、KaTeX に渡す形にする。 */
export function readMacros(tex: string): Macros {
  return parseMacros(tex).macros
}
